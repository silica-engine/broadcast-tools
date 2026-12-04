// ==UserScript==
// @name         nxt Approve Hotkey
// @namespace    nxt.tools
// @version      2.7
// @updateURL    https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Approve_Hotkey.user.js
// @downloadURL  https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Approve_Hotkey.user.js
// @description  Press Ctrl+Option+A (Ctrl+Alt+A on Windows) to open the storyboard and drag the card with the asset's location tag from FOR QC APPROVAL to APPROVED. Ctrl+Option+Shift+N approves, then opens the next QC item and captions it (needs nxt Caption Hotkey; UPDATES items are published first with nxt Publish Hotkey – you click Publish All)
// @match        *://nxt.winnetwork.local/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ---- Settings ----
  const CONFIG = {
    key: 'KeyA',
    alt: true, ctrl: true, shift: false, meta: false,   // Ctrl+Option+A (alt = Option on Mac)
    qcKey: 'KeyN',          // Ctrl+Option+Shift+N: approve, then nxt Caption Hotkey opens the next QC item and captions it
    publishTag: 'UPDATES',  // Ctrl+Option+Shift+N publishes these first (nxt Publish Hotkey fills it in, you click Publish All)
    usedInLabel: 'Used In',
    storyboardIcon: 'nxt-board',
    fromColumn: 'FOR QC APPROVAL',
    toColumn: 'APPROVED',
    locations: ['NNSW', 'TAM', 'NEW', 'CEC', 'TAR', 'PMQ', 'LGC', 'CHT'],
    skipTags: ['SOT'],      // cards with these tags are never moved (and don't count as a second match)
    rememberMs: 60000,      // a noted asset is only used on the storyboard for this long (then press from the asset again)
    timeoutMs: 4000,
    boardTimeoutMs: 15000,  // storyboard can take a while to render its columns
    stableFrames: 3,        // frames the "Used In" list must stay unchanged before it's read
    usedInAttempts: 5,      // tries at opening the "Used In" submenu
    attemptMs: 800,         // how long each try waits for the submenu to appear
    debug: false,
  };

  // Flow (from an asset/editor page): note the asset's title + location tag → ⋮ menu → Used In
  //       → storyboard → wait for columns → find the card with the same location tag in FOR QC APPROVAL
  //       → drag it to APPROVED → check it landed
  // Pressed on a storyboard: skips straight to the drag.

  // Messages: toasts only when you need to act or something went wrong.
  // Progress and "done" use a small status pill (bottom-right): a pulsing dot while the script
  // has control, then a brief ✓ when control is back with you.

  const now = () => performance.now();
  let start = 0;
  const log = (...a) => CONFIG.debug && console.log(`[nxt-approve +${Math.round(now() - start)}ms]`, ...a);
  // Esc cancels a run: every wait/sleep/click checks this and throws CANCELLED, caught in approve()
  const CANCELLED = new Error('Cancelled with Esc');
  let cancelled = false, lastEsc = -1;
  const checkCancel = () => { if (cancelled) throw CANCELLED; };
  // A short wait that still runs when the tab is in the background or the window isn't focused:
  // requestAnimationFrame stops in a hidden tab, so wake on the next page change or after 50 ms instead
  const tick = () => new Promise((r) => {
    let t = 0;
    const mo = new MutationObserver(() => { mo.disconnect(); clearTimeout(t); r(); });
    mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    t = setTimeout(() => { mo.disconnect(); r(); }, 50);
  });
  const rawFrame = tick;
  const rawSleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => rawFrame().then(checkCancel);
  const sleep = (ms) => rawSleep(ms).then(checkCancel);
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => el && el.isConnected && el.getClientRects().length > 0;
  const isTyping = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

  async function waitFor(fn, timeout = CONFIG.timeoutMs) {
    const end = now() + timeout;
    while (now() < end) {
      checkCancel();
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

  // ---- The asset we're approving ----
  // Remembered across the jump to the storyboard so the right card is picked there.
  const SS_KEY = 'nxt-approve-target';
  // The asset's own header (toolbar). On a dashboard the storyboard cards also carry tag chips,
  // so those are ignored – they belong to other items.
  const assetToolbar = () => [...document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"]')].find(visible) || null;
  const toolbarTitle = () => norm(assetToolbar()?.querySelector('[class*="toolbar__Title"] textarea')?.value);
  const assetTitle = () => toolbarTitle() || norm(document.title.split(' · ')[0]).replace(/^\*\s*/, '');
  // Tags from the asset's own toolbar only – no toolbar means no tags (never fall back to the whole page)
  const promotedTags = () => {
    const tb = assetToolbar();
    if (!tb) return null;
    return [...tb.querySelectorAll('[class*="promoted-tags__Name"]')]
      .filter((e) => visible(e) && !e.closest('[data-nxt-board-item-container]'))
      .map((e) => norm(e.textContent).toUpperCase());
  };
  // Location: the asset's own location tag – tags only, as titles are often named wrong.
  // Returns { error } if there's no toolbar or more than one location tag, rather than guessing.
  const currentTarget = () => {
    const tags = promotedTags();
    if (!tags) return { error: 'Couldn\'t find the asset\'s header – nothing moved' };
    const locs = [...new Set(tags.filter((t) => CONFIG.locations.includes(t)))];
    if (locs.length > 1) return { error: `⚠ This asset has more than one location tag (${locs.join(', ')}) – nothing moved` };
    return { title: assetTitle(), location: locs[0] || null };
  };
  const forget = () => { try { sessionStorage.removeItem(SS_KEY); } catch (_) {} };
  const remember = (t) => { try { sessionStorage.setItem(SS_KEY, JSON.stringify({ ...t, at: Date.now() })); } catch (_) {} };
  // Only a recent note is trusted, and it's used once – an old one could point at a different asset
  const recall = () => {
    let t = null;
    try { t = JSON.parse(sessionStorage.getItem(SS_KEY)); } catch (_) {}
    forget();
    return t && t.at && Date.now() - t.at < CONFIG.rememberMs ? t : null;
  };

  // ---- Storyboard columns ----
  const columns = () => [...document.querySelectorAll('[class*="pipeline__StyledPipeline"][draggable]')];
  // The header holds the name twice (editable textarea + read-only copy) plus the card count,
  // so read the textarea rather than the header's whole text
  function columnName(col) {
    const h = col.querySelector('[class*="pipeline__StyledPipelineHeader"]');
    if (!h) return '';
    const ta = h.querySelector('textarea');
    if (ta && norm(ta.value)) return norm(ta.value);
    const ro = h.querySelector('[class*="title__ReadonlyText"]');
    if (ro) return norm(ro.textContent);
    return norm(h.textContent).replace(/\s*\d+$/, '');
  }
  // Exactly one column with this name – two storyboards on screen means we can't tell which is meant
  const findColumn = (name) => {
    const m = columns().filter((c) => columnName(c).toUpperCase() === name);
    return m.length === 1 ? m[0] : null;
  };
  const columnCount = (name) => columns().filter((c) => columnName(c).toUpperCase() === name).length;
  const cardsIn = (col) => [...col.querySelectorAll('[data-nxt-board-item-container]')];
  // Only the card's own title and tag chips are used. Its thumbnail can show a clip from another
  // location (e.g. the NNSW card shows "RVO - CHT …"), so the card's full text can't be trusted.
  const cardTags = (card) => [...card.querySelectorAll('[class*="promoted-tags__Name"]')]
    .map((e) => norm(e.textContent).toUpperCase());
  const cardTitle = (card) => {
    const ta = card.querySelector('[class*="title__StyledTextArea"]');
    return norm(ta ? ta.value : card.querySelector('[class*="title__ReadonlyText"]')?.textContent);
  };
  const hasTag = (card, tag) => cardTags(card).includes(tag);

  // Picked by tags only: the one card in FOR QC APPROVAL carrying the asset's location tag (STUDIO, INTRO, …).
  // SOT cards are left alone and don't count. Titles are ignored – they're often named wrong.
  // No location tag, or more than one card fits → nothing is dragged and you're warned.
  const matching = (col, loc) => cardsIn(col).filter((c) => !CONFIG.skipTags.some((t) => hasTag(c, t)) && hasTag(c, loc));

  function pickCard(target) {
    for (const name of [CONFIG.fromColumn, CONFIG.toColumn]) {
      const n = columnCount(name);
      if (n > 1) return { error: `⚠ ${n} "${name}" columns on screen – open just the one storyboard, nothing moved` };
      if (!n) return { error: `No "${name}" column on this storyboard` };
    }
    const from = findColumn(CONFIG.fromColumn), to = findColumn(CONFIG.toColumn);
    if (!target?.location) return { error: `⚠ This asset has no location tag (${CONFIG.locations.join(', ')}) – nothing moved` };
    // Between the two columns there should only ever be one card per location
    const already = matching(to, target.location);
    if (already.length) {
      return { error: `⚠ "${CONFIG.toColumn}" already has a card tagged ${target.location} – nothing moved:\n` +
        already.map((c) => '• ' + cardTitle(c).slice(0, 70)).join('\n') };
    }
    const cards = matching(from, target.location);
    if (!cards.length) return { error: `⚠ No card tagged ${target.location} in "${CONFIG.fromColumn}" – nothing moved` };
    if (cards.length > 1) {
      return { error: `⚠ ${cards.length} cards tagged ${target.location} in "${CONFIG.fromColumn}" – nothing moved, drag the right one yourself:\n` +
        cards.map((c) => '• ' + cardTitle(c).slice(0, 70)).join('\n') };
    }
    return { card: cards[0] };
  }

  // ---- Synthetic events ----
  // While running, swallow real mouse movement – hovering a menu steals focus from "Used In"
  ['pointermove', 'pointerover', 'pointerout', 'pointerenter', 'pointerleave',
   'mousemove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave']
    .forEach((t) => window.addEventListener(t, (e) => {
      if (busy && e.isTrusted) e.stopImmediatePropagation();
    }, true));

  function mouse(el, types, button = 0) {
    checkCancel();
    const r = el.getBoundingClientRect();
    const pos = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const type of types) {
      const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      const bubbles = !/enter|leave/.test(type);
      el.dispatchEvent(new Ctor(type, { bubbles, cancelable: true, view: window, button, buttons: 0, pointerType: 'mouse', ...pos }));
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
    t.dispatchEvent(keyEvent('keydown', key));
    t.dispatchEvent(keyEvent('keyup', key));
  }

  function closeMenus() {
    (document.activeElement || document.body).dispatchEvent(keyEvent('keydown', 'Escape'));
  }

  // nxt's storyboard uses native HTML5 drag events (Pragmatic drag-and-drop), so a scripted
  // dragstart → dragenter/dragover → drop → dragend with a shared DataTransfer does the job.
  async function dragTo(src, col) {
    // The storyboard scrolls sideways inside its panel, so bring the target column into view first
    col.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    await frame(); await frame(); await sleep(150);
    const sr = src.getBoundingClientRect();
    const cr = col.getBoundingClientRect();
    const sx = sr.left + sr.width / 2, sy = sr.top + sr.height / 2;
    // Aim for empty space low in the column, below its cards
    let tx = cr.left + cr.width / 2;
    let ty = Math.min(cr.bottom - 40, Math.max(...cardsIn(col).map((c) => c.getBoundingClientRect().bottom), cr.top + 60) + 80);
    let tgt = document.elementFromPoint(tx, ty);
    if (!tgt || !col.contains(tgt)) {
      // Point is covered or off-screen – drop straight onto the column's content area instead
      log('Drop point not inside column, falling back to column content', tgt);
      tgt = col.querySelector('[class*="pipeline__PipelineContent"]') || col;
      const r = tgt.getBoundingClientRect();
      tx = r.left + r.width / 2; ty = r.top + Math.min(r.height - 10, 60);
    }

    const dt = new DataTransfer();
    const ev = (type, el, x, y) => el.dispatchEvent(new DragEvent(type,
      { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, dataTransfer: dt }));

    src.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: sx, clientY: sy, button: 0, pointerType: 'mouse' }));
    checkCancel();   // last chance – once the drag starts it runs to the end so nothing is left half-dragged
    ev('dragstart', src, sx, sy);
    await rawFrame(); await rawFrame();
    ev('drag', src, sx, sy);
    ev('dragenter', tgt, tx, ty);
    for (let i = 0; i < 4; i++) { ev('dragover', tgt, tx, ty); ev('drag', src, tx, ty); await rawSleep(60); }
    ev('drop', tgt, tx, ty);
    ev('dragend', src, tx, ty);
    return true;
  }

  // ---- Getting to the storyboard (same approach as nxt Storyboard Hotkey) ----
  // The ⋮ button sits just after the promoted tag chips in the asset header
  function findMoreButton() {
    const tb = assetToolbar();
    if (!tb) return null;
    const chips = [...tb.querySelectorAll('[class*="promoted-tags"]')].filter(visible);
    const kebabs = [...tb.querySelectorAll('button')].filter((b) => visible(b) &&
      /more_vert/.test(b.querySelector('use')?.getAttribute('href') || b.querySelector('use')?.getAttribute('xlink:href') || ''));
    if (!kebabs.length) return null;
    if (!chips.length) return kebabs[0];
    const c = chips[0].getBoundingClientRect();
    const dist = (b) => { const r = b.getBoundingClientRect(); return Math.hypot(r.left - c.right, (r.top + r.height / 2) - (c.top + c.height / 2)); };
    return kebabs.sort((a, b) => dist(a) - dist(b))[0];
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

  // Submenu entries: menu items with an icon that aren't in the main menu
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

  async function openUsedIn(usedIn, w) {
    const methods = [
      ['ArrowRight', (el) => press(el, 'ArrowRight')],
      ['hover', async (el) => { hover(el); await frame(); }],
      ['ArrowRight', (el) => press(el, 'ArrowRight')],
      ['click', async (el) => { hover(el); click(el); await frame(); }],
    ];
    for (let i = 0; i < CONFIG.usedInAttempts; i++) {
      if (!usedIn.isConnected) usedIn = findUsedIn([document.body]);
      if (!usedIn) return null;
      const [name, run] = methods[i % methods.length];
      log(`Opening Used In – attempt ${i + 1} (${name})`);
      await run(usedIn);
      if (await waitFor(() => submenuStarted(w.added, usedIn), CONFIG.attemptMs)) return usedIn;
    }
    return null;
  }

  const iconName = (el) => el.querySelector('[data-icon]')?.getAttribute('data-icon') || null;

  // Returns true once the storyboard is open, or false (with a toast)
  async function goToStoryboard() {
    const more = findMoreButton();
    if (!more) { toast('No ⋮ menu found – open the asset first'); return false; }

    const w1 = watchAdded();
    click(more);
    let usedIn = await waitFor(() => findUsedIn(w1.added));
    w1.stop();
    if (!usedIn) { closeMenus(); toast('No "Used In" in the ⋮ menu'); return false; }

    const w2 = watchAdded();
    usedIn = await openUsedIn(usedIn, w2);
    if (!usedIn) { w2.stop(); closeMenus(); toast('"Used In" list didn\'t open – try again'); return false; }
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
    if (!entries) { closeMenus(); toast('"Used In" list didn\'t open'); return false; }

    const boards = entries.filter((x) => iconName(x) === CONFIG.storyboardIcon);
    if (!boards.length) { closeMenus(); toast('No storyboard found'); return false; }
    if (boards.length > 1) {
      closeMenus();
      toast(`⚠ ${boards.length} storyboards use this item. Open one manually and press the hotkey there:\n` +
        boards.map((b) => '• ' + norm(b.textContent)).join('\n'), true);
      return false;
    }

    log('Opening:', norm(boards[0].textContent));
    const before = location.href;
    await press(boards[0], 'Enter');
    if (!await waitFor(() => location.href !== before, 2500)) { closeMenus(); toast('Storyboard didn\'t open – try again'); return false; }
    if (!await waitFor(() => findColumn(CONFIG.fromColumn) && findColumn(CONFIG.toColumn), CONFIG.boardTimeoutMs)) {
      toast(`Storyboard has no "${CONFIG.fromColumn}" / "${CONFIG.toColumn}" columns`, true);
      return false;
    }
    await sleep(300);   // let the cards settle
    return true;
  }

  // Returns true only once the card has landed in APPROVED
  async function approve() {
    if (busy) return false;
    start = now();
    busy = true;
    cancelled = false;
    status.busy('Approving');
    try {
      let target;
      if (columnCount(CONFIG.fromColumn)) {
        // Storyboard already showing. If the asset is open alongside it (dashboard), read it fresh;
        // otherwise only a note made in the last minute (e.g. a press that timed out on the way here) is used.
        if (assetToolbar()) target = currentTarget();
        else {
          target = recall();
          if (!target) return toast('Open the asset and press the hotkey there – nothing moved', true);
          status.busy(`Approving ${target.location || ''}`.trim());
        }
        log('On storyboard; target:', target);
        if (target.error) return toast(target.error, true);
      } else {
        target = currentTarget();
        if (target.error) return toast(target.error, true);
        if (!target.location) return toast(`⚠ This asset has no location tag (${CONFIG.locations.join(', ')}) – nothing moved`, true);
        remember(target);
        log('Target:', target);
        if (!await goToStoryboard()) return;
      }

      forget();
      const picked = pickCard(target);
      if (picked.error) return toast(picked.error, true);
      const card = picked.card;
      const src = card.matches('[draggable="true"]') ? card : card.querySelector('[draggable="true"]');
      const to = findColumn(CONFIG.toColumn);
      const cardName = cardTitle(card);   // read before the drag – the card re-renders afterwards
      const label = cardName.slice(0, 60);
      log('Dragging:', label);

      if (!src) return toast('Card isn\'t draggable – drag it manually', true);
      if (!await dragTo(src, to)) return toast('Couldn\'t find a spot to drop in APPROVED – drag it manually', true);

      // Check it landed: exactly one matching card in APPROVED (the one we moved) and none left in QC
      const landed = await waitFor(() => {
        const f = findColumn(CONFIG.fromColumn), t = findColumn(CONFIG.toColumn);
        if (!f || !t) return false;
        const inTo = matching(t, target.location);
        return inTo.length === 1 && cardTitle(inTo[0]) === cardName && !matching(f, target.location).length;
      }, 3000);
      if (landed) { status.done('Approved'); return target.title || true; }
      toast('Drag didn\'t take – check the storyboard and drag it manually', true);
    } catch (err) {
      forget();
      if (err === CANCELLED) { status.done('Cancelled'); return false; }
      console.error('[nxt-approve]', err);
      closeMenus();
      toast('Something went wrong – check the storyboard yourself');
    } finally {
      busy = false;
      status.release();
    }
    return false;
  }

  // Ctrl+Option+Shift+N: approve, then hand over to nxt Caption Hotkey for the next item.
  // Stops after the approval if anything went wrong (the toast says what).
  // UPDATES: ask nxt Publish Hotkey to publish (it waits for your Publish All click), and wait for its answer
  function publishFirst() {
    return new Promise((resolve) => {
      const done = () => {
        document.removeEventListener('nxt-qc-publish-done', done);
        const ok = document.documentElement.dataset.nxtQcPublishResult === 'ok';
        delete document.documentElement.dataset.nxtQcPublishResult;
        resolve(ok);
      };
      document.addEventListener('nxt-qc-publish-done', done);
      document.dispatchEvent(new Event('nxt-qc-publish'));
    });
  }

  let qcRunning = false;
  async function approveAndNext() {
    if (qcRunning || busy) return;
    if (document.documentElement.dataset.nxtCaption !== 'ready') {
      return toast('nxt Caption Hotkey isn\'t installed or is out of date – nothing approved');
    }
    qcRunning = true;
    try { await approveAndNextRun(); } finally { qcRunning = false; }
  }

  async function approveAndNextRun() {
    const t0 = now();
    const tags = promotedTags() || [];
    if (tags.includes(CONFIG.publishTag) && !columnCount(CONFIG.fromColumn)) {
      if (document.documentElement.dataset.nxtPublish !== 'ready') {
        return toast('This update needs publishing first, but nxt Publish Hotkey isn\'t installed or is out of date – nothing approved');
      }
      if (!await publishFirst()) return;   // Publish Hotkey has already said why
      if (lastEsc > t0) return status.done('Published – stopped there (Esc)');
    }
    const title = await approve();
    if (!title) return;
    if (lastEsc > t0) return status.done('Approved – stopped there (Esc)');
    document.documentElement.dataset.nxtQcApproved = typeof title === 'string' ? title : '';
    await rawSleep(600);   // let the approved ✓ show and the list catch up
    if (lastEsc > t0) return status.done('Approved – stopped there (Esc)');
    document.dispatchEvent(new Event('nxt-qc-next'));
  }

  // Esc while working → cancel. Remembered briefly too, so Ctrl+Option+Shift+N doesn't hand over after an Esc.
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.key !== 'Escape') return;
    lastEsc = now();
    if (busy && !cancelled) { cancelled = true; log('Cancelled with Esc'); status.busy('Cancelling'); }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    if (e.code === CONFIG.qcKey && e.altKey === CONFIG.alt && e.ctrlKey === CONFIG.ctrl &&
        e.shiftKey && e.metaKey === CONFIG.meta && !isTyping(document.activeElement)) {
      e.preventDefault();
      e.stopPropagation();
      return approveAndNext();
    }
    if (e.code !== CONFIG.key || e.altKey !== CONFIG.alt || e.ctrlKey !== CONFIG.ctrl ||
        e.shiftKey !== CONFIG.shift || e.metaKey !== CONFIG.meta) return;
    if (isTyping(document.activeElement)) return;
    e.preventDefault();
    e.stopPropagation();
    approve();
  }, true);

  // ---- Status pill ----
  // busy(text): pulsing dot – the script is working, hands off
  // done(text): brief green ✓ – control is back with you
  // release():  called when a run ends; hides the pill if done() wasn't reached (a toast explains why)
  const status = (() => {
    let el = null, hideTimer = null, finished = false;
    const ensure = () => {
      if (el && el.isConnected) return el;
      if (!document.getElementById('nxt-approve-status-css')) {
        const css = document.createElement('style');
        css.id = 'nxt-approve-status-css';
        css.textContent = `@keyframes nxtapprove-pulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
          .nxt-approve-status { position: fixed; right: 20px; bottom: 20px; z-index: 2147483646;
            display: flex; align-items: center; gap: 9px; padding: 8px 16px; border-radius: 999px;
            font: 600 15px system-ui; color: #ddd; background: rgba(20,20,20,.85); pointer-events: none;
            transition: opacity .4s; box-shadow: 0 2px 8px rgba(0,0,0,.35); }
          .nxt-approve-status i { width: 11px; height: 11px; border-radius: 50%; background: #60a5fa;
            animation: nxtapprove-pulse 1s ease-in-out infinite; }
          .nxt-approve-status.done i { animation: none; background: none; width: auto; height: auto;
            font-style: normal; color: #4ade80; font-weight: 800; font-size: 18px; line-height: 1; }
          .nxt-approve-status.done i::before { content: '✓'; }`;
        document.head.appendChild(css);
      }
      el = document.createElement('div');
      el.className = 'nxt-approve-status';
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
    document.querySelectorAll('.nxt-approve-toast').forEach((t) => t.remove());
    const d = document.createElement('div');
    d.className = 'nxt-approve-toast';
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
    setTimeout(() => { if (!d.dataset.hover) d.remove(); }, warn ? 5000 : 1800);
  }
})();
