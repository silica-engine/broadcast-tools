// ==UserScript==
// @name         nxt Storyboard Hotkey
// @namespace    nxt.tools
// @version      5.4
// @updateURL    https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Storyboard_Hotkey.user.js
// @downloadURL  https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Storyboard_Hotkey.user.js
// @description  Select an item (in the browser, or click into the open item's panel) and press Ctrl+Option+S (Ctrl+Alt+S on Windows) to open the storyboard it's used in
// @match        *://nxt.winnetwork.local/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ---- Settings ----
  const CONFIG = {
    key: 'KeyS',
    alt: true, ctrl: true, shift: false, meta: false,  // alt = Option on Mac
    usedInLabel: 'Used In',
    storyboardIcon: 'nxt-board',
    timeoutMs: 4000,
    stableFrames: 3,   // frames the "Used In" list must stay unchanged before it's read
    usedInAttempts: 5, // tries at opening the "Used In" submenu
    attemptMs: 800,    // how long each try waits for the submenu to appear
    debug: false,
  };

  // Flow: work out which panel you're in
  //   • browser (left)          → work out the selected tile → right-click it
  //   • open item panel (right) → its own ⋮ menu
  //   → focus "Used In" + ArrowRight → focus storyboard + Enter → check URL changed
  // If it can't tell which panel or item you mean, it stops rather than guessing.

  // Messages: toasts only when you need to act or something went wrong.
  // Progress and "done" use a small status pill (bottom-right): a pulsing dot while the script
  // has control, then a brief ✓ when control is back with you.

  const now = () => performance.now();
  let start = 0;
  const log = (...a) => CONFIG.debug && console.log(`[nxt-hotkey +${Math.round(now() - start)}ms]`, ...a);
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => el && el.isConnected && el.getClientRects().length > 0;
  const isTyping = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

  async function waitFor(fn, timeout = CONFIG.timeoutMs) {
    const end = now() + timeout;
    while (now() < end) {
      const v = fn();
      if (v) return v;
      await frame();
    }
    return null;
  }

  // Collects nodes added to the page, so only newly opened menus are searched
  function watchAdded() {
    const added = [];
    const mo = new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) added.push(n);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return { added, stop: () => mo.disconnect() };
  }

  let busy = false;

  // ---- Which panel you're working in ----
  // The dashboard is split into panes: sidebar, browser (tiles/list) and the open item.
  // The last pane you clicked or tabbed into wins; failing that, the one holding keyboard focus.
  const PANE = 'section[class*="components__Pane"]';
  const paneOf = (el) => (el && el.closest ? el.closest(PANE) : null);
  const isBrowserPane = (p) => !!p && !!p.querySelector('[class*="components__StyledBrowser"]');
  const paneToolbar = (p) => p ? [...p.querySelectorAll('[class*="toolbar__StyledAssetToolbar"]')].filter(visible) : [];
  let lastPane = null;
  const notePane = (e) => {
    if (!e.isTrusted || busy) return;
    if (e.target.closest && e.target.closest('.nxt-hotkey-toast')) return;
    const p = paneOf(e.target);
    if (p) lastPane = p;
  };
  document.addEventListener('pointerdown', notePane, true);
  document.addEventListener('focusin', notePane, true);
  const currentPane = () => (lastPane && lastPane.isConnected ? lastPane : null) || paneOf(document.activeElement);

  // ---- Working out which tile is selected ----
  // nxt tiles carry a stable data-asset-tile="<id>", but their classes are generated hashes
  // (e.g. "fTTAbH"), so there's no "selected" word to look for. Instead the script LEARNS the
  // selection class: when you click a tile, whatever class it (or its wrapper) gains and keeps
  // is the highlight. That's remembered across reloads. Then at hotkey time it simply looks for
  // the tile that currently has the highlight.
  const TILE = '[data-asset-tile]';
  const ROW = '[data-row-container]';          // list view rows – these mark selection with data-selected="true"
  const ITEM = TILE + ', ' + ROW;
  const itemOf = (el) => (el && el.closest ? el.closest(ITEM) : null);
  const markedSelected = () => [...new Set(
    [...document.querySelectorAll('[data-selected="true"]')].filter(visible).map((e) => itemOf(e) || e))];
  const MAX_DEPTH = 3;   // highlight may sit on the tile or a wrapper up to 3 levels out
  const tileOf = (el) => (el && el.closest ? el.closest(TILE) : null);
  const tileId = (t) => t.getAttribute('data-asset-tile');
  const byId = (id) => [...document.querySelectorAll(`[data-asset-tile="${CSS.escape(id)}"]`)].find(visible) || null;
  const levelOf = (tile, depth) => { let e = tile; for (let i = 0; i < depth && e; i++) e = e.parentElement; return e; };
  const hasAll = (el, tokens) => !!el && tokens.every((t) => el.classList.contains(t));
  const ignorable = (el) => !!el.closest('[role="menu"], [role="menuitem"], .nxt-hotkey-toast, .nxt-hotkey-status') || isTyping(el);

  // An element that is a tile, or a wrapper around exactly one tile → { tile, depth }
  function tileFor(el) {
    if (el.matches(TILE)) return { tile: el, depth: 0 };
    if (el.closest(TILE)) return null;                       // something inside a tile
    const tiles = el.querySelectorAll(TILE);
    if (tiles.length !== 1) return null;
    let depth = 0;
    for (let e = tiles[0]; e && e !== el; e = e.parentElement) depth++;
    return depth <= MAX_DEPTH ? { tile: tiles[0], depth } : null;
  }

  // ---- Learned highlight ----
  const LS_KEY = 'nxt-hotkey-highlight';
  let learned = null;   // { depth, tokens: [...] }
  try { learned = JSON.parse(localStorage.getItem(LS_KEY)); } catch (_) {}
  function learn(tile, depth, tokens) {
    // Only keep it if it's still there shortly after (filters out "pressed"/"dragging" blips)
    setTimeout(() => {
      if (!hasAll(levelOf(tile, depth), tokens)) return;
      const same = learned && learned.depth === depth && learned.tokens.join(' ') === tokens.join(' ');
      learned = { depth, tokens };
      if (!same) { try { localStorage.setItem(LS_KEY, JSON.stringify(learned)); } catch (_) {} }
      log('Learned highlight:', learned);
    }, 300);
  }
  function highlightedTiles() {
    if (!learned) return [];
    return [...document.querySelectorAll(TILE)].filter((t) => visible(t) && hasAll(levelOf(t, learned.depth), learned.tokens));
  }

  // ---- Signals (most recent wins) ----
  //   click    – a real left-click on a tile
  //   selected – a tile that just gained the highlight (click OR arrow keys)
  //   focus    – an element focused right after an arrow/Tab key
  const track = { click: null, selected: null, focus: null };
  let lastNavKeyAt = -Infinity;
  const stamp = (el) => {
    const item = itemOf(el) || el;
    return { id: item.matches(TILE) ? tileId(item) : null, el: item, text: norm(item.textContent).slice(0, 200), t: now() };
  };

  document.addEventListener('mousedown', (e) => {
    if (e.button === 0 && e.isTrusted && !busy && itemOf(e.target)) track.click = stamp(e.target);
  }, true);

  const NAV_KEYS = /^(Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|Tab)$/;
  document.addEventListener('keydown', (e) => {
    if (e.isTrusted && !busy && NAV_KEYS.test(e.key) && !isTyping(document.activeElement)) lastNavKeyAt = now();
  }, true);

  document.addEventListener('focusin', (e) => {
    if (busy || now() - lastNavKeyAt > 400) return;   // only keyboard-driven focus moves
    const el = e.target;
    if (el === document.body || ignorable(el) || !itemOf(el)) return;
    track.focus = stamp(el);
  }, true);

  const countWith = (token) => document.getElementsByClassName(token).length;

  new MutationObserver((muts) => {
    if (busy) return;
    const changes = [];
    let marked = null;
    for (const m of muts) {
      const el = m.target;
      if (el.nodeType !== 1 || ignorable(el)) continue;
      if (m.attributeName === 'data-selected') {
        if (el.getAttribute('data-selected') === 'true' && m.oldValue !== 'true' && visible(el)) marked = el;
        continue;
      }
      const tf = tileFor(el);
      if (!tf) continue;
      const before = new Set((m.oldValue || '').split(/\s+/).filter(Boolean));
      const added = [...el.classList].filter((c) => !before.has(c));
      const removed = [...before].filter((c) => !el.classList.contains(c));
      if (added.length || removed.length) changes.push({ ...tf, added, removed });
    }
    // 0. nxt marked something selected outright (list view rows)
    if (marked) { track.selected = stamp(marked); return; }
    if (!changes.length) return;

    // 1. Just clicked a tile → whatever it gained is (probably) the highlight
    const c = track.click;
    if (c && c.id && now() - c.t < 600) {
      const mine = changes.filter((x) => tileId(x.tile) === c.id && x.added.length);
      if (mine.length) {
        const x = mine.sort((a, b) => a.depth - b.depth)[0];
        learn(x.tile, x.depth, x.added);
        track.selected = stamp(x.tile);
        return;
      }
    }

    // 2. Highlight already known → note any tile that gains it
    if (learned) {
      const hit = changes.find((x) => x.depth === learned.depth && learned.tokens.every((t) => x.added.includes(t)));
      if (hit) { track.selected = stamp(hit.tile); return; }
    }

    // 3. Arrow key, nothing learned yet: one tile gains what another loses. The highlight is the
    //    rarer of the two classes (most tiles carry the "normal" one).
    if (now() - lastNavKeyAt < 400) {
      for (const x of changes) {
        const y = changes.find((o) => o !== x && o.depth === x.depth && x.added.length &&
                                      x.added.every((t) => o.removed.includes(t)));
        if (y && countWith(x.added[0]) <= countWith(y.added[0] || '')) {
          learn(x.tile, x.depth, x.added);
          track.selected = stamp(x.tile);
          return;
        }
      }
    }
  }).observe(document.body, { attributes: true, subtree: true, attributeOldValue: true, attributeFilter: ['class', 'data-selected'] });

  // Re-find a tile by ID if the grid re-rendered it
  // (list rows get recycled while scrolling, so check the text still matches)
  function resolve(entry) {
    if (entry.id) return byId(entry.id);
    if (visible(entry.el) && norm(entry.el.textContent).slice(0, 200) === entry.text) return entry.el;
    return [...document.querySelectorAll(ROW)].find((r) => visible(r) && norm(r.textContent).slice(0, 200) === entry.text) || null;
  }

  function getTarget(pane) {
    const inPane = (el) => !!el && pane.contains(el);
    // Best case: nxt marks exactly one item data-selected="true" (list view)
    const marked = markedSelected().filter(inPane);
    if (marked.length === 1) { log('Target from data-selected:', norm(marked[0].textContent).slice(0, 60)); return { el: marked[0] }; }
    if (marked.length > 1) {
      // Multi-select: use whichever of them was selected most recently
      const recent = track.selected && resolve(track.selected);
      if (recent && marked.includes(recent)) { log('Target from latest of', marked.length, 'selected'); return { el: recent }; }
    }

    // Tile grid: exactly one tile carries the learned highlight
    const lit = highlightedTiles().filter(inPane);
    if (lit.length === 1) { log('Target from highlight:', tileId(lit[0])); return { el: lit[0] }; }
    log(`${lit.length} highlighted tiles – falling back to recent activity`);

    const entries = Object.entries(track).filter(([, v]) => v).sort((a, b) => b[1].t - a[1].t);
    for (const [src, entry] of entries) {
      const el = resolve(entry);
      if (!el || !inPane(el)) continue;
      if (lit.length > 1 && !lit.includes(el) && entry.id) continue;   // multi-select: stay within the highlighted ones
      // Safety net: arrow keys used after this signal → can't be sure it's still the right item
      if (lastNavKeyAt > entry.t + 50) {
        log('Arrow keys used after best signal (' + src + ') – refusing to guess');
        return { stale: true };
      }
      log('Target from ' + src + ':', entry.id || el);
      return { el };
    }
    return null;   // no hover guessing – click the item instead
  }

  // The ⋮ button in the open item's toolbar
  const kebabIn = (tb) => [...tb.querySelectorAll('button')].filter((b) => visible(b) &&
    /more_vert/.test(b.querySelector('use')?.getAttribute('href') || b.querySelector('use')?.getAttribute('xlink:href') || ''));

  // → { menuFrom: el, how: 'right-click' | 'click' } or { error }
  function pickSource() {
    const pane = currentPane();
    if (!pane) return { error: 'Click an item first' };
    if (isBrowserPane(pane)) {
      const found = getTarget(pane);
      if (!found) return { error: 'Click an item first' };
      if (found.stale) return { error: 'Couldn\'t tell which item is selected – click it, then try again' };
      return { menuFrom: found.el, how: 'right-click' };
    }
    const tbs = paneToolbar(pane);
    if (tbs.length !== 1) return { error: tbs.length ? 'More than one item open in this panel – nothing opened' : 'No item open in this panel – click an item first' };
    const kebabs = kebabIn(tbs[0]);
    if (kebabs.length !== 1) return { error: 'Couldn\'t find the item\'s ⋮ menu – nothing opened' };
    log('Target: open item panel –', norm(tbs[0].querySelector('[class*="toolbar__Title"] textarea')?.value));
    return { menuFrom: kebabs[0], how: 'click' };
  }

  // While running, swallow real mouse movement — hovering the menu steals focus from "Used In"
  ['pointermove', 'pointerover', 'pointerout', 'pointerenter', 'pointerleave',
   'mousemove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave']
    .forEach((t) => window.addEventListener(t, (e) => {
      if (busy && e.isTrusted) e.stopImmediatePropagation();
    }, true));

  function rightClick(el) {
    const r = el.getBoundingClientRect();
    const pos = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    const fire = (type) => {
      const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, view: window, button: 2, buttons: 2, ...pos }));
    };
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'contextmenu'].forEach(fire);
  }

  // Synthetic mouse events (not swallowed while busy, since they aren't trusted)
  function mouse(el, types, button = 0) {
    const r = el.getBoundingClientRect();
    const pos = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const type of types) {
      const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      const bubbles = !/enter|leave/.test(type);
      el.dispatchEvent(new Ctor(type, { bubbles, cancelable: true, view: window, button, buttons: 0, ...pos }));
    }
  }
  const hover = (el) => mouse(el, ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']);
  const click = (el) => mouse(el, ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']);

  const KEYCODES = { ArrowRight: 39, Enter: 13, Escape: 27 };
  function keyEvent(type, key) {
    const e = new KeyboardEvent(type, { key, code: key, bubbles: true, cancelable: true, view: window });
    Object.defineProperty(e, 'keyCode', { get: () => KEYCODES[key] });
    Object.defineProperty(e, 'which', { get: () => KEYCODES[key] });
    return e;
  }

  // Focus, let nxt register it, then send the key to whatever ended up focused
  async function press(el, key) {
    el.focus({ preventScroll: true });
    await frame(); await frame(); await frame();
    const t = document.activeElement && document.activeElement !== document.body ? document.activeElement : el;
    log(`Pressing ${key} on`, t);
    t.dispatchEvent(keyEvent('keydown', key));
    t.dispatchEvent(keyEvent('keyup', key));
  }

  function closeMenus() {
    (document.activeElement || document.body).dispatchEvent(keyEvent('keydown', 'Escape'));
  }

  function findUsedIn(roots) {
    for (const root of roots) {
      if (!root.isConnected) continue;
      const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = tw.nextNode(); n; n = tw.nextNode()) {
        if (norm(n.nodeValue) === CONFIG.usedInLabel && visible(n.parentElement)) {
          return n.parentElement.closest('[role="menuitem"]') || n.parentElement;
        }
      }
    }
    return null;
  }

  // Submenu entries: menu items with an icon that aren't in the main context menu
  function findEntries(roots, usedIn) {
    const mainMenu = usedIn.closest('[role="menu"]');
    const items = new Set();
    for (const root of roots) {
      if (!root.isConnected) continue;
      const icons = root.matches('[data-icon]') ? [root] : [];
      icons.push(...root.querySelectorAll('[data-icon]'));
      for (const icon of icons) {
        const item = icon.closest('[role="menuitem"]');
        if (!item || item === usedIn || item.closest('[role="menu"]') === mainMenu) continue;
        if (!visible(item) || /loading/i.test(norm(item.textContent))) continue;
        items.add(item);
      }
    }
    return [...items];
  }

  // Has the submenu started opening? (a new menu, any entries, or a "Loading" row)
  function submenuStarted(roots, usedIn) {
    if (usedIn.getAttribute('aria-expanded') === 'true') return true;
    const mainMenu = usedIn.closest('[role="menu"]');
    for (const n of roots) {
      if (!n.isConnected || n.contains(usedIn)) continue;
      const menu = n.matches('[role="menu"]') ? n : n.querySelector('[role="menu"]');
      if (menu && menu !== mainMenu && visible(menu)) return true;
    }
    return findEntries(roots, usedIn).length > 0;
  }

  // Try to open "Used In", rotating methods until the submenu shows up
  async function openUsedIn(usedIn, w) {
    const methods = [
      ['ArrowRight', (el) => press(el, 'ArrowRight')],
      ['hover', async (el) => { hover(el); await frame(); }],
      ['ArrowRight', (el) => press(el, 'ArrowRight')],
      ['click', async (el) => { hover(el); click(el); await frame(); }],
    ];
    for (let i = 0; i < CONFIG.usedInAttempts; i++) {
      if (!usedIn.isConnected) usedIn = findUsedIn([document.body]);   // menu re-rendered
      if (!usedIn) return null;
      const [name, run] = methods[i % methods.length];
      log(`Opening Used In – attempt ${i + 1} (${name})`);
      await run(usedIn);
      if (await waitFor(() => submenuStarted(w.added, usedIn), CONFIG.attemptMs)) return usedIn;
    }
    return null;
  }

  const iconName = (el) => el.querySelector('[data-icon]')?.getAttribute('data-icon') || null;

  async function openStoryboard() {
    if (busy) return;
    start = now();
    const src = pickSource();   // decide before busy, so nothing we do affects it
    busy = true;
    try {
      if (src.error) return toast(src.error, true);
      status.busy('Opening storyboard');

      const w1 = watchAdded();
      if (src.how === 'click') click(src.menuFrom); else rightClick(src.menuFrom);
      let usedIn = await waitFor(() => findUsedIn(w1.added));
      w1.stop();
      if (!usedIn) { closeMenus(); return toast('No "Used In" menu found'); }
      log('Context menu open');

      const w2 = watchAdded();
      usedIn = await openUsedIn(usedIn, w2);
      if (!usedIn) { w2.stop(); closeMenus(); return toast('"Used In" list didn\'t open – try again'); }
      let last = '', stable = 0;
      const entries = await waitFor(() => {
        const e = findEntries(w2.added, usedIn);
        if (!e.length) return null;
        const k = e.map((x) => iconName(x) + ':' + norm(x.textContent)).join('|');
        stable = k === last ? stable + 1 : 0;
        last = k;
        return stable >= CONFIG.stableFrames ? e : null;
      });
      w2.stop();
      if (!entries) { closeMenus(); return toast('"Used In" list didn\'t open'); }
      log('Used In list:', entries.map((x) => `[${iconName(x)}] ${norm(x.textContent)}`));

      const boards = entries.filter((x) => iconName(x) === CONFIG.storyboardIcon);
      if (!boards.length) { closeMenus(); return toast('No storyboard found'); }
      if (boards.length > 1) {
        closeMenus();
        const names = boards.map((b) => '• ' + norm(b.textContent)).join('\n');
        return toast(`⚠ ${boards.length} storyboards use this item. Open one manually:\n${names}`, true);
      }

      log('Opening:', norm(boards[0].textContent));
      const before = location.href;
      await press(boards[0], 'Enter');

      const moved = await waitFor(() => location.href !== before, 2500);
      log(moved ? 'URL changed' : 'URL did not change');
      if (moved) status.done();
      else { closeMenus(); toast('Storyboard didn\'t open – try again'); }
    } catch (err) {
      console.error('[nxt-hotkey]', err);
      closeMenus();
      toast('Something went wrong – open the storyboard yourself');
    } finally {
      busy = false;
      status.release();
    }
  }

  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    if (e.code !== CONFIG.key || e.altKey !== CONFIG.alt || e.ctrlKey !== CONFIG.ctrl ||
        e.shiftKey !== CONFIG.shift || e.metaKey !== CONFIG.meta) return;
    // Works while typing too (e.g. clicked into a script): Ctrl+Option+S never types a character
    e.preventDefault();
    e.stopPropagation();
    openStoryboard();
  }, true);

  // ---- Status pill ----
  // busy(text): pulsing dot – the script is working, hands off
  // done(text): brief green ✓ – control is back with you
  // release():  called when a run ends; hides the pill if done() wasn't reached (a toast explains why)
  const status = (() => {
    let el = null, hideTimer = null, finished = false;
    const ensure = () => {
      if (el && el.isConnected) return el;
      if (!document.getElementById('nxt-hotkey-status-css')) {
        const css = document.createElement('style');
        css.id = 'nxt-hotkey-status-css';
        css.textContent = `@keyframes nxthotkey-pulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
          .nxt-hotkey-status { position: fixed; right: 20px; bottom: 20px; z-index: 2147483646;
            display: flex; align-items: center; gap: 9px; padding: 8px 16px; border-radius: 999px;
            font: 600 15px system-ui; color: #ddd; background: rgba(20,20,20,.85); pointer-events: none;
            transition: opacity .4s; box-shadow: 0 2px 8px rgba(0,0,0,.35); }
          .nxt-hotkey-status i { width: 11px; height: 11px; border-radius: 50%; background: #60a5fa;
            animation: nxthotkey-pulse 1s ease-in-out infinite; }
          .nxt-hotkey-status.done i { animation: none; background: none; width: auto; height: auto;
            font-style: normal; color: #4ade80; font-weight: 800; font-size: 18px; line-height: 1; }
          .nxt-hotkey-status.done i::before { content: '✓'; }`;
        document.head.appendChild(css);
      }
      el = document.createElement('div');
      el.className = 'nxt-hotkey-status';
      el.append(document.createElement('i'), document.createElement('span'));
      document.body.appendChild(el);
      return el;
    };
    const show = (text, done) => {
      clearTimeout(hideTimer);
      const e = ensure();
      e.classList.toggle('done', done);
      e.lastChild.textContent = text || '';
      e.lastChild.style.display = text ? '' : 'none';
      e.style.opacity = '1';
    };
    const hide = () => { if (el) { el.style.opacity = '0'; hideTimer = setTimeout(() => el && el.remove(), 400); } };
    return {
      busy(text) { finished = false; show(text, false); },
      done(text, ms = 1500) { finished = true; show(text, true); hideTimer = setTimeout(hide, ms); },
      release() { if (!finished) hide(); finished = false; },
    };
  })();

  // Every toast is a warning now – success shows on the status pill instead
  // Errors get a Copy button (copies the message plus the script's name and version)
  function copyText(text) {
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = text;
      Object.assign(ta.style, { position: 'fixed', top: '-1000px', opacity: '0' });
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { /* ignore */ }
      ta.remove();
      return ok;
    };
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(() => true, fallback);
    }
    return Promise.resolve(fallback());
  }
  function addCopyButton(d, msg) {
    let who = '';
    try { who = `[${GM_info.script.name} ${GM_info.script.version}] `; } catch (e) { /* ignore */ }
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Copy';
    Object.assign(b.style, {
      marginLeft: '12px', padding: '2px 8px', font: 'bold 12px system-ui', color: '#fff',
      background: 'rgba(255,255,255,.18)', border: '1px solid rgba(255,255,255,.6)', borderRadius: '4px',
      cursor: 'pointer', verticalAlign: 'middle',
    });
    b.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const ok = await copyText(who + msg);
      b.textContent = ok ? 'Copied' : 'Copy failed';
    });
    d.appendChild(b);
    // Stay up while the pointer is over it, so there's time to click Copy
    d.addEventListener('mouseenter', () => { d.dataset.hover = '1'; });
    d.addEventListener('mouseleave', () => { delete d.dataset.hover; setTimeout(() => { if (!d.dataset.hover) d.remove(); }, 2000); });
  }

  function toast(msg, warn = true) {
    status.release();
    document.querySelectorAll('.nxt-hotkey-toast').forEach((t) => t.remove());
    const d = document.createElement('div');
    d.className = 'nxt-hotkey-toast';
    d.textContent = msg;
    if (warn) addCopyButton(d, msg);
    Object.assign(d.style, {
      position: 'fixed', bottom: '20px', left: '50%', transform: 'translateX(-50%)',
      background: warn ? '#b45309' : '#222', color: '#fff', padding: '10px 16px',
      borderRadius: '6px', font: '14px system-ui', whiteSpace: 'pre-line',
      zIndex: 2147483647, opacity: '0.97', boxShadow: '0 4px 16px rgba(0,0,0,.4)',
      cursor: 'pointer',
    });
    d.addEventListener('click', () => d.remove());
    document.body.appendChild(d);
    setTimeout(() => { if (!d.dataset.hover) d.remove(); }, warn ? 20000 : 1800);   // errors stay 20 s (click to dismiss)
  }
})();
