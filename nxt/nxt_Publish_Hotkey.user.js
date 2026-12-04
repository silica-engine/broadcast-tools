// ==UserScript==
// @name         nxt Publish Hotkey
// @namespace    nxt.tools
// @version      2.9
// @updateURL    https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Publish_Hotkey.user.js
// @downloadURL  https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Publish_Hotkey.user.js
// @description  In the media editor, press Ctrl+Option+P (Ctrl+Alt+P on Windows) to open ARKHUB publishing and fill in the UNWINB publish name (Publish All is always left to you). Also used by nxt Approve Hotkey's Ctrl+Option+Shift+N for updates: it fills in each publish and carries on once you click Publish All
// @match        *://nxt.winnetwork.local/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ---- Settings ----
  const CONFIG = {
    key: 'KeyP',
    alt: true, ctrl: true, shift: false, meta: false,  // alt = Option on Mac
    publishToLabel: 'Publish To',
    destination: 'ARKHUB - Updates / News Content',
    publishAllLabel: 'Publish All',

    // Name: UNWINB + region letter + bulletin code + YYMMDD, e.g. UNWINBW2000A261124
    prefix: 'UNWINB',
    // Region tag → letter (the media title is only used if the tags don't say)
    // LGC (Lismore / Gold Coast) publishes as L, then again as G – see secondPublish
    regions: { CEC: 'E', NEW: 'W', TAM: 'T', CHT: 'C', LGC: 'L', LIS: 'L' },
    // Gold Coast has no media of its own: LIS is published a second time with this letter
    secondPublish: { L: 'G' },
    // Bulletin – first rule that matches wins. A rule matches if the media has ALL its `tags`,
    // or (when tags don't decide it) if the title matches ALL its `title` patterns.
    // `letter` on a rule fixes the region letter (network-wide promos: one version, no region, no second publish).
    // `seconds` is how long that update must be – the script stops and asks if it's off by more than 1 frame.
    bulletins: [
      { title: [/\b1650\b/], code: '1650A', letter: 'N', seconds: 30 },          // 1650 promo – network-wide, one version
      { title: [/\b1720\b/], code: '1720A', seconds: 15 },
      { title: [/\b2100\b/, /\b60\s*SECS?\b/i], code: '2100A', seconds: 60 },   // 60-second 2100 updates (not running at the moment)
      { title: [/\b2100\b/], code: '2100B', seconds: 50 },                      // 50-second 2100 updates
      { tags: ['WEATHER'], title: [/\bWEATHER\b/i], code: '2000A', seconds: 30 },
    ],
    fps: 50,                 // everything is 50p
    durationToleranceFrames: 1,

    timeoutMs: 4000,
    pageTimeoutMs: 15000,
    usedInAttempts: 5,
    attemptMs: 800,
    stepDelayMs: 300,
    debug: false,
  };

  // Flow (media editor): work out the name → check the duration (±1 frame) → ⋮ → Publish To → ARKHUB → wait for the publish page
  //       → put the name in the name field → STOP.
  // The script never presses Publish All – that's always a person's click.
  // LGC: once you've clicked Publish All, the next press on the same media asks: 1 = Gold Coast (G), 2 = Lismore (L) again.
  //
  // QC (nxt Approve Hotkey, Ctrl+Option+Shift+N on an UPDATES item): same name + duration checks, fills in the
  // publish page, then waits for YOU to click Publish All (the script still never clicks it). Once it's gone
  // through: a second's pause, back to the media. LIS/LGC does L, then G the same way. Esc stops it.

  // Messages: toasts only when you need to act or something went wrong.
  // Progress and "done" use a small status pill (bottom-right): a pulsing dot while the script
  // has control, then a brief ✓ when control is back with you.

  const now = () => performance.now();
  let start = 0;
  const log = (...a) => CONFIG.debug && console.log(`[nxt-publish +${Math.round(now() - start)}ms]`, ...a);
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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

  let busy = false;

  // ---- Working out the name ----
  // The browser tab title can lag behind when moving between items, so read nxt's own title box
  // in the asset toolbar first and only fall back to the tab title.
  // nxt's own title box only – the tab title can belong to the previous item, so it's never used for the name
  const pageTitle = () => {
    const box = [...document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"] [class*="toolbar__Title"] textarea')].find(visible);
    return box ? norm(box.value).replace(/^\*\s*/, '') : '';
  };
  const onPublishPage = () => !!document.querySelector('[class*="publish-editor__StyledForm"]') ||
    pageTitle().endsWith(' - ' + CONFIG.destination) ||
    norm(document.title.split(' · ')[0]).endsWith(' - ' + CONFIG.destination);
  const mediaTitle = () => pageTitle().replace(' - ' + CONFIG.destination, '');

  const yymmdd = (d = new Date()) =>
    String(d.getFullYear()).slice(2) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');

  // Tag chips in the media header (not shown on the publish page, so read them before leaving)
  // Only the media's own toolbar – on a dashboard, other panels show tag chips for other items
  const mediaTags = () => {
    const tb = [...document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"]')].find(visible);
    if (!tb) return null;
    return [...tb.querySelectorAll('[class*="promoted-tags__Name"]')]
      .filter(visible).map((e) => norm(e.textContent).toUpperCase());
  };

  // Returns a letter, null (no region found), or { error } if the tags name more than one region
  const regionLetter = (tags, title) => {
    const found = Object.keys(CONFIG.regions).filter((c) => tags.includes(c));
    const letters = [...new Set(found.map((c) => CONFIG.regions[c]))];
    if (letters.length > 1) return { error: `⚠ This media has more than one region tag (${found.join(', ')}) – nothing filled in` };
    if (letters.length) return letters[0];
    // No region tag: only trust the title if it starts with a region code
    for (const [code, letter] of Object.entries(CONFIG.regions)) if (new RegExp(`^${code}\\b`).test(title)) return letter;
    return null;
  };
  const bulletinRule = (tags, title) =>
    CONFIG.bulletins.find((b) => b.tags && b.tags.every((t) => tags.includes(t))) ||
    CONFIG.bulletins.find((b) => b.title && b.title.every((re) => re.test(title))) || null;

  // Number picker in a toast; resolves with the chosen value, or null on Escape / timeout
  function pick(question, options) {
    status.release();
    return new Promise((resolve) => {
      const lines = options.map((o, i) => `${i + 1} = ${o.label}`).join('\n');
      toast(`${question}\n${lines}\n(Esc to cancel)`, true, 30000);
      const done = (v) => { window.removeEventListener('keydown', onKey, true); clearTimeout(t); closeToast(); resolve(v); };
      const onKey = (e) => {
        if (!e.isTrusted) return;
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Escape') return done(null);
        const n = parseInt(e.key, 10);
        if (n >= 1 && n <= options.length) done(options[n - 1].value);
      };
      window.addEventListener('keydown', onKey, true);
      const t = setTimeout(() => done(null), 30000);
    });
  }

  // Remembers a LIS publish so the next press on the same media does the Gold Coast one
  const SS_NEXT = 'nxt-publish-next';
  const SS_PENDING = 'nxt-publish-pending';
  const ssGet = (k) => { try { return JSON.parse(sessionStorage.getItem(k)); } catch (_) { return null; } };
  const ssSet = (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };

  async function workOutName(title) {
    const tags = mediaTags();
    if (!tags) return { error: 'Couldn\'t find the media\'s header – nothing filled in' };
    log('Tags:', tags);
    const rule = bulletinRule(tags, title);
    const next = ssGet(SS_NEXT);
    let letter;
    if (rule && rule.letter) {
      letter = rule.letter;   // network-wide: region doesn't matter
      log('Fixed letter from rule', rule.code, '→', letter);
    } else if (next && next.title === title) {
      // Lined up after the L publish – confirm rather than assume (e.g. if L needs redoing)
      const first = Object.keys(CONFIG.secondPublish).find((k) => CONFIG.secondPublish[k] === next.letter);
      letter = await pick('Lismore is done – which version now?',
        [{ label: `Gold Coast (${next.letter})`, value: next.letter }, { label: `Lismore (${first}) again`, value: first }]);
      if (!letter) return null;
      log('Second publish for', title, '→', letter);
    } else {
      letter = regionLetter(tags, title);
      if (letter && letter.error) return letter;
      if (!letter) {
        letter = await pick('No region in the title – which one?',
          [...Object.entries(CONFIG.regions).map(([c, l]) => ({ label: `${c} (${l})`, value: l })),
           ...Object.entries(CONFIG.secondPublish).map(([, g]) => ({ label: `GC (${g})`, value: g }))]);
        if (!letter) return null;
      }
    }
    let code = rule ? rule.code : null;
    if (!code) {
      const codes = [...new Set(CONFIG.bulletins.map((b) => b.code))];
      code = await pick('Which bulletin?', codes.map((c) => ({ label: c, value: c })));
      if (!code) return null;
    }
    return { title, letter, code, name: CONFIG.prefix + letter + code + yymmdd() };
  }

  // ---- Duration check ----
  // The duration box at the bottom-right of the player (HH:MM:SS.FF). On a dashboard there can be
  // several players, so take the one that sits with this media's own toolbar.
  function findDurationField() {
    const tb = [...document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"]')].find(visible);
    const sel = 'input[class*="player__StyledDurationField"], [class*="player__Wrapper"] input[data-show-frames]';
    // The controls hold two such fields: the playhead timecode (left) and the duration (right) – take the last
    const last = (root) => [...root.querySelectorAll(sel)].filter(visible).pop() || null;
    for (let el = tb && tb.parentElement; el; el = el.parentElement) {
      const ctl = [...el.querySelectorAll('[class*="player__StyledControls"]')].find(visible);
      const f = ctl ? last(ctl) : last(el);
      if (f) return f;
    }
    const ctl = [...document.querySelectorAll('[class*="player__StyledControls"]')].find(visible);
    return ctl ? last(ctl) : last(document);
  }
  const toFrames = (tc) => {
    // HH:MM:SS.FF, or shortened (MM:SS.FF / SS.FF, e.g. "29.49" = 29 s 49 frames)
    const m = /^(?:(?:(\d+):)?(\d{1,2}):)?(\d{1,2})[.:;](\d{2})$/.exec(norm(tc));
    return m ? ((+(m[1] || 0) * 60 + +(m[2] || 0)) * 60 + +m[3]) * CONFIG.fps + +m[4] : null;
  };
  const toTimecode = (f) => {
    const p = (n) => String(n).padStart(2, '0');
    const s = Math.floor(f / CONFIG.fps);
    return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}.${p(f % CONFIG.fps)}`;
  };

  // Returns true to carry on, false if you cancelled
  async function checkDuration(code) {
    const rule = CONFIG.bulletins.find((b) => b.code === code && b.seconds);
    if (!rule) return true;
    const want = rule.seconds * CONFIG.fps;
    const field = findDurationField();
    const have = field ? toFrames(field.value) : null;
    log('Duration:', field && field.value, '→', have, 'frames, want', want);
    let problem;
    if (have == null) {
      problem = `⚠ Couldn't read how long this ${code} update is.\nIt should be ${toTimecode(want)} – please check it yourself.`;
    } else {
      const off = have - want;
      if (Math.abs(off) <= CONFIG.durationToleranceFrames) return true;
      const n = Math.abs(off);
      problem = `⚠ This ${code} update is the wrong length.\n` +
        `It's ${toTimecode(have)} but should be ${toTimecode(want)} – ` +
        `${n} frame${n === 1 ? '' : 's'} too ${off > 0 ? 'long' : 'short'}.`;
    }
    const go = await pick(problem, [{ label: 'Continue anyway', value: true }, { label: 'Cancel', value: false }]);
    return !!go;
  }

  // ---- Synthetic events ----
  ['pointermove', 'pointerover', 'pointerout', 'pointerenter', 'pointerleave',
   'mousemove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave']
    .forEach((t) => window.addEventListener(t, (e) => {
      if (busy && !waitingForYou && e.isTrusted) e.stopImmediatePropagation();
    }, true));

  function mouse(el, types, button = 0) {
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

  // React ignores direct .value assignment
  function setValue(input, value) {
    const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    input.focus();
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // ---- Menus ----
  // The ⋮ in the media's own toolbar
  const findMoreButton = () => [...document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"] button')]
    .find((b) => visible(b) && /more_vert/.test(b.querySelector('use')?.getAttribute('href') ||
      b.querySelector('use')?.getAttribute('xlink:href') || '')) || null;

  const findMenuItem = (label) => [...document.querySelectorAll('[role="menuitem"]')]
    .find((m) => visible(m) && norm(m.textContent).replace(/\s*▶$/, '') === label) || null;

  // Open a submenu, rotating methods until the wanted entry shows up
  async function openSubmenu(parent, wanted) {
    const methods = [
      (el) => press(el, 'ArrowRight'),
      async (el) => { hover(el); await frame(); },
      async (el) => { hover(el); click(el); await frame(); },
    ];
    for (let i = 0; i < CONFIG.usedInAttempts; i++) {
      if (!parent.isConnected) parent = findMenuItem(CONFIG.publishToLabel);
      if (!parent) return null;
      await methods[i % methods.length](parent);
      const item = await waitFor(() => findMenuItem(wanted), CONFIG.attemptMs);
      if (item) return item;
    }
    return null;
  }

  // ---- Publish page ----
  // The name field is the first plain text box in the publish form (it starts out holding the media title)
  function findNameField() {
    const form = [...document.querySelectorAll('[class*="publish-editor__StyledForm"]')].find(visible);
    if (!form) return null;
    // Skip the dropdowns' own search boxes (react-select inputs are type="text" too)
    return [...form.querySelectorAll('input[type="text"]')]
      .find((i) => visible(i) && i.getAttribute('role') !== 'combobox' && !i.closest('[class*="select__"]')) || null;
  }

  // Watches for YOUR click on Publish All (trusted clicks only), to clear the pending name
  // and, for LIS, line up the Gold Coast version for the next press.
  document.addEventListener('click', (e) => {
    if (!e.isTrusted || !onPublishPage()) return;
    const btn = e.target.closest && e.target.closest('button');
    if (!btn || norm(btn.textContent) !== CONFIG.publishAllLabel) return;
    const pending = ssGet(SS_PENDING);
    if (!pending || pending.url !== location.href) return;
    ssSet(SS_PENDING, null);
    const second = CONFIG.secondPublish[pending.letter];
    if (second) {
      ssSet(SS_NEXT, { title: pending.title, letter: second });
      toast(`Published ${pending.name}\nGo back and press the hotkey again for the ${second} version`, false, 6000);
    } else if (ssGet(SS_NEXT)?.title === pending.title) {
      ssSet(SS_NEXT, null);
    }
    log('You published', pending.name);
  }, true);

  // From the media: ⋮ → Publish To → ARKHUB → fill in the name. Returns the name field, or null (with a toast).
  async function openPublishPage(target, title) {
    status.busy('Opening publish page');
    log('Target:', target);
    const more = findMoreButton();
    if (!more) return toast('No ⋮ menu found – open the media first', true);
    click(more);
    const publishTo = await waitFor(() => findMenuItem(CONFIG.publishToLabel));
    if (!publishTo) { closeMenus(); return toast(`No "${CONFIG.publishToLabel}" in the ⋮ menu`, true); }
    const dest = await openSubmenu(publishTo, CONFIG.destination);
    if (!dest) { closeMenus(); return toast(`"${CONFIG.destination}" not found under ${CONFIG.publishToLabel}`, true); }

    const before = location.href;
    hover(dest);
    await sleep(CONFIG.stepDelayMs);
    click(dest);
    if (!await waitFor(() => location.href !== before, 3000)) { closeMenus(); return toast('Publish page didn\'t open – try again', true); }

    const field = await waitFor(findNameField, CONFIG.pageTimeoutMs);
    if (!field) return toast(`Couldn't find the name field – type ${target.name} yourself`, true);
    await sleep(CONFIG.stepDelayMs);
    if (norm(field.value) && norm(field.value) !== title && !/^UNWINB/.test(field.value)) {
      return toast(`This publish form is for "${norm(field.value)}", but the name was worked out for "${title}" – press the hotkey again from the media`, true);
    }
    setValue(field, target.name);
    await sleep(CONFIG.stepDelayMs);
    if (field.value !== target.name) return toast(`Name didn't stick – type ${target.name} yourself`, true);
    field.blur();
    return field;
  }

  async function openPublish() {
    const title = mediaTitle();
    if (!title) return toast('Couldn\'t read the media title – open the media first', true);
    const target = await workOutName(title);
    if (!target) return;   // you pressed Esc – nothing to say
    if (target.error) return toast(target.error, true);
    if (!await checkDuration(target.code)) return;
    const field = await openPublishPage(target, title);
    if (!field) return;

    ssSet(SS_PENDING, { ...target, url: location.href });
    status.done(`${target.name} · check it, then ${CONFIG.publishAllLabel}`, 5000);
  }

  async function run() {
    if (busy) return;
    start = now();
    busy = true;
    try {
      if (onPublishPage()) {
        toast(`Click ${CONFIG.publishAllLabel} yourself – the script doesn't publish`, true);
      } else {
        await openPublish();
      }
    } catch (err) {
      console.error('[nxt-publish]', err);
      closeMenus();
      toast('Something went wrong – fill in the name yourself', true);
    } finally {
      busy = false;
      status.release();
    }
  }

  // ---- QC: publish for nxt Approve Hotkey – you click Publish All ----
  let waitingForYou = false;   // while waiting for your click, your mouse works normally
  const findPublishAll = () => [...document.querySelectorAll('[class*="publish-editor__StyledForm"] button, button')]
    .find((b) => visible(b) && norm(b.textContent) === CONFIG.publishAllLabel) || null;

  // Waits for your click on Publish All. Resolves true on that click, false on Esc (or after 10 minutes).
  function waitForYourPublish(name) {
    status.busy(`Check ${name}, then click ${CONFIG.publishAllLabel} (Esc to stop)`);
    waitingForYou = true;
    return new Promise((resolve) => {
      const finish = (v) => {
        waitingForYou = false;
        document.removeEventListener('click', onClick, true);
        window.removeEventListener('keydown', onKey, true);
        clearTimeout(t);
        resolve(v);
      };
      const onClick = (e) => {
        const btn = e.isTrusted && e.target.closest && e.target.closest('button');
        if (btn && norm(btn.textContent) === CONFIG.publishAllLabel) finish(true);
      };
      const onKey = (e) => { if (e.isTrusted && e.key === 'Escape') finish(false); };
      document.addEventListener('click', onClick, true);
      window.addEventListener('keydown', onKey, true);
      const t = setTimeout(() => finish(false), 10 * 60 * 1000);
    });
  }

  // After Publish All, nxt greys the button out and shows Abort (while it runs), then Unpublish All
  // and a "Published" badge. Needs the greyed button plus one of those – anything else = not confirmed.
  const hasButton = (re) => [...document.querySelectorAll('button')].some((b) => visible(b) && re.test(norm(b.textContent)));
  const hasPublishedBadge = () => {
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) if (norm(n.nodeValue) === 'Published' && visible(n.parentElement)) return true;
    return false;
  };
  async function publishWentThrough(btn) {
    return !!await waitFor(() => {
      const b = btn.isConnected ? btn : findPublishAll();
      const greyed = !b || b.disabled || b.getAttribute('aria-disabled') === 'true';
      return greyed && (hasButton(/^Abort$/i) || hasButton(/^Unpublish All$/i) || hasPublishedBadge());
    }, 10000);
  }

  // Back from the publish page to the media (the editor's own Go Back button)
  async function backToMedia(title) {
    const back = [...document.querySelectorAll('button[title="Go Back"]')].find(visible);
    if (back) click(back); else history.back();
    return !!await waitFor(() => !onPublishPage() && mediaTitle() === title && findMoreButton(), CONFIG.pageTimeoutMs);
  }

  // Returns true once every version is published and we're back on the media
  async function qcPublish() {
    const title = mediaTitle();
    if (!title || onPublishPage()) { toast('Open the update\'s media first – nothing published', true); return false; }
    ssSet(SS_NEXT, null);   // QC does both Lismore versions itself
    const target = await workOutName(title);
    if (!target) return false;
    if (target.error) { toast(target.error, true); return false; }
    if (!await checkDuration(target.code)) return false;
    const letters = [target.letter, ...(CONFIG.secondPublish[target.letter] ? [CONFIG.secondPublish[target.letter]] : [])];
    for (let i = 0; i < letters.length; i++) {
      const t = { ...target, letter: letters[i], name: CONFIG.prefix + letters[i] + target.code + yymmdd() };
      if (i && !await backToMedia(title)) { toast(`Couldn't get back to the media for ${t.name} – nothing more published`, true); return false; }
      if (!await openPublishPage(t, title)) return false;
      const btn = findPublishAll();
      if (!btn) { toast(`Couldn't find ${CONFIG.publishAllLabel} – publish ${t.name} yourself`, true); return false; }
      if (!await waitForYourPublish(t.name + (letters.length > 1 ? ` (${i + 1} of ${letters.length})` : ''))) {
        status.done('Stopped – nothing approved', 3000);
        return false;
      }
      status.busy('Publishing ' + t.name);
      if (!await publishWentThrough(findPublishAll() || btn)) {
        toast(`⚠ Couldn't confirm ${t.name} was published – check it, then approve with Ctrl+Option+A`, true, 8000);
        return false;
      }
      log('Published', t.name);
      status.done('Published ' + t.name, 1500);
      await sleep(1000);   // stay on the publish page a moment so you can see it went through
    }
    if (!await backToMedia(title)) { toast('Published, but couldn\'t get back to the media – approve it with Ctrl+Option+A', true); return false; }
    status.done('Published ' + letters.map((l) => CONFIG.prefix + l + target.code).join(' + '), 2500);
    return true;
  }

  // nxt Approve Hotkey asks with this event and waits for 'nxt-qc-publish-done' (result on <html>)
  document.addEventListener('nxt-qc-publish', async () => {
    let ok = false;
    if (!busy) {
      start = now();
      busy = true;
      try { ok = await qcPublish(); } catch (err) {
        console.error('[nxt-publish]', err);
        closeMenus();
        toast('Something went wrong publishing – nothing approved', true);
      } finally { busy = false; status.release(); }
    }
    document.documentElement.dataset.nxtQcPublishResult = ok ? 'ok' : 'fail';
    document.dispatchEvent(new Event('nxt-qc-publish-done'));
  });
  document.documentElement.dataset.nxtPublish = 'ready';

  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    if (e.code !== CONFIG.key || e.altKey !== CONFIG.alt || e.ctrlKey !== CONFIG.ctrl ||
        e.shiftKey !== CONFIG.shift || e.metaKey !== CONFIG.meta) return;
    if (isTyping(document.activeElement)) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  }, true);

  // ---- Status pill ----
  // busy(text): pulsing dot – the script is working, hands off
  // done(text): brief green ✓ – control is back with you
  // release():  called when a run ends; hides the pill if done() wasn't reached (a toast explains why)
  const status = (() => {
    let el = null, hideTimer = null, finished = false;
    const ensure = () => {
      if (el && el.isConnected) return el;
      if (!document.getElementById('nxt-publish-status-css')) {
        const css = document.createElement('style');
        css.id = 'nxt-publish-status-css';
        css.textContent = `@keyframes nxtpublish-pulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
          .nxt-publish-status { position: fixed; right: 20px; bottom: 20px; z-index: 2147483646;
            display: flex; align-items: center; gap: 9px; padding: 8px 16px; border-radius: 999px;
            font: 600 15px system-ui; color: #ddd; background: rgba(20,20,20,.85); pointer-events: none;
            transition: opacity .4s; box-shadow: 0 2px 8px rgba(0,0,0,.35); }
          .nxt-publish-status i { width: 11px; height: 11px; border-radius: 50%; background: #60a5fa;
            animation: nxtpublish-pulse 1s ease-in-out infinite; }
          .nxt-publish-status.done i { animation: none; background: none; width: auto; height: auto;
            font-style: normal; color: #4ade80; font-weight: 800; font-size: 18px; line-height: 1; }
          .nxt-publish-status.done i::before { content: '✓'; }`;
        document.head.appendChild(css);
      }
      el = document.createElement('div');
      el.className = 'nxt-publish-status';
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

  function closeToast() { document.querySelectorAll('.nxt-publish-toast').forEach((t) => t.remove()); }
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

  function toast(msg, warn = false, ms = 0) {
    status.release();
    closeToast();
    const d = document.createElement('div');
    d.className = 'nxt-publish-toast';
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
    setTimeout(() => { if (!d.dataset.hover) d.remove(); }, ms || (warn ? 5000 : 1800));
  }
})();
