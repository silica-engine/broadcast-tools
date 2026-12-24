// ==UserScript==
// @name         nxt QC
// @namespace    nxt.tools
// @version      1.41
// @updateURL    https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_QC.user.js
// @downloadURL  https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_QC.user.js
// @description  Caption, approve and publish in nxt. Ctrl+Option+C captions (Shift: no media refresh), F re-runs corrections, N opens and captions the next QC item, A approves (publishing UPDATES first; you click Publish All), D approves and moves on, T opens the item's script. Ctrl+Alt on Windows
// @match        *://nxt.winnetwork.local/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      raw.githubusercontent.com
// @run-at       document-idle
// ==/UserScript==

// ---- Tag names from an item's header, shared by every part below ----
// On a wide screen the header shows tag chips with their names. On a narrow one it shows only coloured dots,
// and the names appear in a popup on hover – reveal() hovers the dots once and remembers what the popup said.
// The player's own "Toggle subtitles" (CC) button only switches the preview's subtitles on and off.
// It shares the CC icon with Create Subtitles, so no part of this script may ever click it or send it keys.
const NEVER_TOUCH = 'button[title^="Toggle subtitles" i], [data-icon="md-closed_caption"]:not([title^="Create Subtitles"] *)';
// nxt's player reacts to plain letter keys (C toggles its subtitles). Our Ctrl+Option hotkeys are swallowed at the
// window, before nxt can see them – keydown, keypress and keyup – so a hotkey never doubles as a player key.
(() => {
  const ours = new Set(['KeyC', 'KeyF', 'KeyN', 'KeyA', 'KeyD', 'KeyT']);
  const swallow = (e) => {
    if (e.isTrusted && e.ctrlKey && e.altKey && !e.metaKey && ours.has(e.code)) e.stopImmediatePropagation();
  };
  // keyup/keypress only: keydown must still reach the script's own handlers below
  document.defaultView.addEventListener('keyup', swallow, true);
  document.defaultView.addEventListener('keypress', swallow, true);
  document.defaultView.addEventListener('keydown', (e) => {
    if (!(e.isTrusted && e.ctrlKey && e.altKey && !e.metaKey && ours.has(e.code))) return;
    const a = document.activeElement;
    if (a && a.closest && a.closest('[class*="player__"]')) a.blur();   // a focused player would act on the letter
  }, true);
})();

const nxtTags = (() => {
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  let cache = new WeakMap();   // header element → { names, at }
  // Also by the item's title: going to the publish page and back re-renders the header as a new element
  const byTitle = new Map();     // title → { names, at }
  const titleOf = (root) => norm(root.querySelector('[class*="toolbar__Title"] textarea, textarea')?.value).replace(/^\*\s*/, '');
  const fromChips = (root) => [...root.querySelectorAll('[class*="promoted-tags__Name"]')]
    .filter((e) => !e.closest('[data-nxt-board-item-container]'))
    .map((e) => norm(e.textContent).toUpperCase()).filter(Boolean);
  const fromAttrs = (root) => [...root.querySelectorAll('[class*="promoted-tags"] [title], [class*="promoted-tags"] [aria-label], [class*="promoted-tags"] [data-tooltip]')]
    .filter((e) => !e.closest('[data-nxt-board-item-container]'))
    .map((e) => norm(e.getAttribute('title') || e.getAttribute('aria-label') || e.getAttribute('data-tooltip')).toUpperCase())
    .filter((t) => t && t !== 'SELECT TAGS');
  // When the window is narrow nxt can leave the tags out of the header entirely (no chips, dots or button).
  // The header's React component still holds the item's tags, so read them from there (read-only).
  const tagList = (v) => (Array.isArray(v) && v.length && v.every((x) => typeof x === 'string') ? v : null);
  function fromReact(root) {
    try {
      const start = [root, ...root.querySelectorAll('*')].slice(0, 40);
      for (const node of start) {
        const el = node.wrappedJSObject || node;
        const fk = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
        for (let f = fk && el[fk], i = 0; f && i < 30; f = f.return, i++) {
          const pr = f.memoizedProps;
          if (!pr || typeof pr !== 'object') continue;
          const hit = tagList(pr.tags) || tagList(pr.asset?.tags) || tagList(pr.value?.tags) || tagList(pr.record?.tags);
          if (hit) return hit.map((t) => norm(t).toUpperCase()).filter(Boolean);
        }
      }
    } catch (e) { /* ignore */ }
    return [];
  }
  function read(root) {
    if (!root) return [];
    const names = fromChips(root);
    if (names.length) return names;
    const attrs = fromAttrs(root);
    if (attrs.length) return attrs;
    const inner = fromReact(root);
    if (inner.length) return inner;
    const c = cache.get(root) || byTitle.get(titleOf(root));
    return c && Date.now() - c.at < 10 * 60000 ? c.names : [];
  }
  const fire = (el, types) => {
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const t of types) el.dispatchEvent(t.startsWith('pointer') ? new PointerEvent(t, { ...o, pointerType: 'mouse' }) : new MouseEvent(t, o));
  };
  async function reveal(root) {
    if (!root || read(root).length) return read(root);
    // Hover the dots box itself (the hover-card trigger, data-state="closed"): React only sends the
    // enter to elements the pointer moves into, so hovering an outer container doesn't open it
    // Last resort: the Select Tags button itself, for when nxt has no room to draw the dots at all
    const findDots = () => ['[class*="promoted-tags__Box"]', '[class*="promoted-tags"][data-state]', '[class*="promoted-tags__Color"]', '[class*="promoted-tags"]', '[class*="toolbar__TagsContainer"]', 'button[title="Select Tags"]']
      .map((sel) => [...root.querySelectorAll(sel)].find((e) => e.getClientRects().length)).find(Boolean);
    let dots = findDots();
    // Just after a page change the dots can take a moment to render
    for (let t = 0; !dots && t < 40; t++) { await new Promise((r) => setTimeout(r, 50)); if (read(root).length) return read(root); dots = findDots(); }
    if (!dots) {
      const bar = root.closest('[data-nxt-toolbar]') || root.parentElement;
      const wider = bar && bar !== root ? fromReact(bar) : [];
      if (wider.length) return wider;
      console.warn('[nxt-qc] No tags shown in the header, and none found behind it', root);
      return [];
    }
    const added = [];
    const mo = new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) added.push(n); });
    mo.observe(document.body, { childList: true, subtree: true });
    fire(dots, ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']);
    const nudge = setInterval(() => fire(dots, ['pointermove', 'mousemove']), 150);
    let names = [];
    for (let t = 0; t < 60 && !names.length; t++) {   // the hover card opens after a short delay
      await new Promise((r) => setTimeout(r, 50));
      const seen = new Set();
      // New nodes, plus any hover card that was already open (it isn't added again)
      const pops = [...document.querySelectorAll('[data-radix-popper-content-wrapper], [data-radix-hover-card-content], [role="dialog"][data-state="open"]')];
      for (const n of [...added, ...pops]) {
        if (!n.isConnected || root.contains(n)) continue;
        for (const leaf of [n, ...n.querySelectorAll('*')]) {
          if (leaf.children.length) continue;
          const txt = norm(leaf.textContent).toUpperCase();
          if (txt && txt.length <= 40 && txt !== 'SELECT TAGS') seen.add(txt);
        }
      }
      names = [...seen];
    }
    clearInterval(nudge);
    mo.disconnect();
    fire(dots, ['pointerout', 'pointerleave', 'mouseout', 'mouseleave']);
    if (names.length) {
      cache.set(root, { names, at: Date.now() });
      const t = titleOf(root);
      if (t) byTitle.set(t, { names, at: Date.now() });
    }
    return names;
  }
  // Items can share a title but not their tags (the regional versions of one update), so whenever another
  // item is opened from a list, by hand or by the script, nothing remembered from the last one may be used
  const forget = () => { cache = new WeakMap(); byTitle.clear(); };
  document.addEventListener('dblclick', (e) => {
    if (e.target.closest?.('[data-row-container], [data-asset-tile]')) forget();
  }, true);
  return { read, reveal };
})();

// A region-only rule applies when the item carries that region's tag, or its title names it (e.g. "… - NTT 60 SEC …")
const inRegion = (region, tags, title) => tags.includes(region) || new RegExp(`\\b${region}\\b`).test(title);

(function () {
  'use strict';

  // ---- Corrections ----
  // Wrong → right. Whole words only, any case. Phrases work too and can span a line break.
  // Tip: when you fix a word by hand in a subtitle, the script offers a ready-to-paste line for this list.
  // ---- Corrections ----
  // The list lives in corrections.json in the GitHub repo, so it can be edited without a script update.
  // Loaded fresh on every page load, saved for offline use, and used from the saved copy if GitHub can't be reached.
  //   "corrections": { "wrong": "right" }   whole words only, any case; phrases can span a line break
  //   "patterns": [{ "match": "regex", "flags": "i", "replace": "right" }]   for anything fancier
  //   "scoped": [{ "title": "regex", "corrections": {…}, "patterns": […] }]   only when the media title matches (any case)
  // Tip: when you fix a word by hand in a subtitle, the script offers a ready-to-paste line for the file.
  const CORRECTIONS_URL = 'https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/corrections.json';
  const CORRECTIONS_CACHE = 'corrections.json';
  let CORRECTIONS = {};
  let PATTERNS = [];

  // ---- Settings ----
  const CONFIG = {
    key: 'KeyC',
    alt: true, ctrl: true, meta: false,  // alt = Option on Mac
    // Refresh media (Edit Media → Exit to Media) before creating subtitles?
    // Adding Shift to the hotkey does the opposite of this for that press.
    refreshMedia: true,
    transcribeTab: 'TRANSCRIBE',
    editLabel: 'Edit Media',
    exitLabels: ['Update Media', 'Exit to Media'],  // edit view's way out – first one found wins, in this order
    editViewTimeoutMs: 20000,  // the edit view (timeline) can take a while to load
    // After the refresh, wait for re-transcription to finish before pressing CC
    transcribeStartMs: 1500,     // it starts straight away or not at all – if nothing by then, carry on
    transcribeMaxMs: 300000,     // give up after 5 minutes
    transcribeQuietMs: 1500,     // must look finished for this long (it runs in a few passes)
    ccTitle: 'Create Subtitles',        // CC button tooltip starts with this
    createLabels: ['Create Subtitles', 'Overwrite Subtitles'],  // confirm button – "Overwrite" when subtitles already exist
    // Subtitle style, chosen in the Create Subtitles dialog by media title (first match wins; no match = leave as is)
    // Optional speakers: { 2: 'Style' } sets that speaker's row under Speaker Styles (skipped if nxt found fewer speakers)
    // Optional otherSpeakers: 'Style' sets every speaker after #1 that has no entry in speakers
    styleRules: [
      { title: /\bRVO\b/i, style: 'Journalist Speaking' },
      { title: /\bPLUG\s*[12]\b/i, style: 'Journalist Speaking' },   // keeps captions clear of the lower third
      { title: /\bOPE(NER)?\b/i, style: 'Journalist Speaking' },   // openers (OPE / OPENER)
      // VSV: every interview speaker (2, 3, …) in a different colour
      { title: /\bVSV\b/i, style: 'Journalist Speaking', otherSpeakers: 'News Story Talent 1' },
    ],
    timeoutMs: 8000,
    stepDelayMs: 300,  // pause before and after each click so nxt can catch up – raise if it still trips
    fixKey: 'KeyF',        // Ctrl+Option+F: run the corrections again on the subtitles that are open
    subtitlesWaitMs: 15000,  // after Create Subtitles, how long to wait for the lines to appear
    suggestFixes: false,   // offer a corrections.json line when you fix a word by hand (turned off)
    highlightFixes: true,  // outline auto-corrected lines in amber until you click into them
    reportMs: 8000,        // how long a warning with several lines stays up
    autoPlay: true,        // press Play once captions are created (Ctrl+Option+F doesn't)
    // Safeguards: ask before captioning when someone else is in the item, or it already has subtitles
    warnOtherUser: true,
    warnExisting: true,
    presenceWaitMs: 1500,  // QC: how long to wait after opening for nxt to show who else is in the item
    skipMinutes: 15,       // QC: an item skipped with "Skip to next" stays skipped this long (or until you reload)
    // QC flow: Ctrl+Option+N opens the top item in the open list (e.g. the QC bookmark) and captions it.
    // Ctrl+Option+D approves, then hands over to this.
    qcKey: 'KeyN',
    qcClipMixin: 'V1dqLoYxqtr85B',   // the clip block nxt puts at the top of a TX Script
    qcMultiTag: /\bPLAYOFFS?\b/i,   // items with this tag hold several clips – only the first is captioned
    updateTag: /\bUPDATES?\b/i,      // QC treats an opened media item as an update only with this tag
    // Updates (media rows): cut to the bulletin's length first by typing it over the duration box.
    // Same lengths as the QC script – keep the two in step. First match wins; `region` = only items with that tag.
    updateLengths: [
      { region: 'NTT', title: [/\b21[03]0\b|\b60\s*SECS?\b/i], seconds: 60 },   // Darwin: only the 60-second 2130A for now
      { title: [/\b1650\b/], seconds: 30 },
      { title: [/\b1720\b/], seconds: 15 },
      { title: [/\b2100\b/, /\b60\s*SECS?\b/i], seconds: 60 },
      { title: [/\b2100\b/], seconds: 50 },
      { title: [/\bWEATHER\b/i], seconds: 30 },
      { title: [/\bNEXT\s*PROMO\b/i], seconds: 15 },   // the 1720 when the title doesn't say 1720
    ],
    fps: 50,
    durationToleranceFrames: 1,   // nxt often lands a frame off (30 s shows as 29.49) – that's fine
    openTimeoutMs: 15000,            // how long to wait for the script, then its clip editor, to open
    debug: false,
  };

  // Flow: TRANSCRIBE tab → [optional: Edit Media → (edit view opens) → Exit to Media → TRANSCRIBE tab
  //       → wait for re-transcription to finish] → CC button → [set style by title, e.g. RVO → Journalist Speaking]
  //       → "Create Subtitles" / "Overwrite Subtitles" in the dialog
  //       (nxt switches to the SUBTITLES tab by itself – clicking it again would collapse the panel)
  //
  //   → wait for the subtitle lines → apply CORRECTIONS
  //
  //   Ctrl+Option+C        → refreshMedia setting as above (on: refresh first)
  //   Ctrl+Option+Shift+C  → the other way round (no refresh)
  //   Ctrl+Option+F        → apply CORRECTIONS only
  //   Ctrl+Option+N        → QC: open the top row in the list → check the script has its one clip block
  //                     (playoff-tagged items: several clips, the first is used;
  //                      media rows (updates): no script – cut to the bulletin's length, then captioned)
  //                     → "View in full editor" on that clip → wait for the clip editor
  //                     → caption as Ctrl+Option+C, i.e. with the media refresh (safeguards included)
  //   Ctrl+Option+C again while it waits for re-transcription → skip the wait, press CC now
  //   Ctrl+Option+A        → approve (UPDATES items are published first – you click Publish All)
  //   Ctrl+Option+D        → as A, then open and caption the next QC item
  //   Esc at any point → stop straight away: no more clicks, waits or retries

  // Messages: toasts only when you need to act or something went wrong.
  // Progress and "done" use a small status pill (bottom-right): a pulsing dot while the script
  // has control, then a brief ✓ when control is back with you.

  const now = () => performance.now();
  let start = 0;
  const log = (...a) => CONFIG.debug && console.log(`[nxt-caption +${Math.round(now() - start)}ms]`, ...a);
  // Esc cancels a run: every wait/sleep/click checks this and throws CANCELLED, caught at the top of each run
  const CANCELLED = new Error('Cancelled with Esc');
  let cancelled = false;
  const checkCancel = () => { if (cancelled) throw CANCELLED; };
  // A short wait that still runs when the tab is in the background or the window isn't focused:
  // requestAnimationFrame stops in a hidden tab, so wake on the next page change or after 50 ms instead
  const tick = () => new Promise((r) => {
    let t = 0;
    const mo = new MutationObserver(() => { mo.disconnect(); clearTimeout(t); r(); });
    mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    t = setTimeout(() => { mo.disconnect(); r(); }, 50);
  });
  const frame = () => tick().then(checkCancel);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms)).then(checkCancel);
  const settle = () => sleep(CONFIG.stepDelayMs);
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => el && el.isConnected && el.getClientRects().length > 0;
  const isTyping = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

  // Pause while you're on another nxt tab. The item the run is working on is "anchored" (its header) each
  // time a wait succeeds; the script's own clicks drop the anchor, as they may move to a new page. If the
  // anchored header is still there but hidden, you've switched tabs: every wait holds (its timeout doesn't
  // run down) and nothing is clicked until you switch back.
  let anchor = null, pausedNote = false;
  const visibleToolbar = () => [...document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"]')].find(visible) || null;
  const awayFromItem = () => !!(busy && anchor && anchor.isConnected && !visible(anchor));
  const holdIfAway = () => waitFor(() => true, 24 * 3600000);   // returns at once unless you're on another tab
  async function waitFor(fn, timeout = CONFIG.timeoutMs) {
    let end = now() + timeout;
    while (now() < end) {
      checkCancel();
      if (awayFromItem()) {
        if (!pausedNote) {
          pausedNote = true;
          const t = norm(anchor.querySelector('[class*="toolbar__Title"] textarea')?.value);
          status.busy(`Paused – switch back to ${t ? '"' + t.slice(0, 40) + '"' : 'the item'} to carry on (Esc stops)`);
        }
        const t0 = now();
        await new Promise((r) => setTimeout(r, 200));
        end += now() - t0;
        continue;
      }
      if (pausedNote) { pausedNote = false; status.busy('Carrying on'); }
      const v = fn();
      if (v) { anchor = visibleToolbar() || anchor; return v; }
      await frame();
    }
    return null;
  }

  let busy = false;
  let notes = [];   // extra lines for the final message

  // ---- Finding things ----
  // nxt class names are generated hashes with a readable prefix (e.g. "panels__StyledTab-sc-…"),
  // so match on the prefix and on visible text/tooltips rather than the full class.
  function findTab(name) {
    const tab = [...document.querySelectorAll('[class*="panels__StyledTab"]')]
      .find((t) => visible(t) && norm(t.textContent).toUpperCase() === name);
    return tab ? tab.querySelector('div') || tab : null;
  }

  // Any visible button with exactly this text ("Edit Media" sits in a split button,
  // "Exit to Media" in the edit view's toolbar)
  const findButton = (label) =>
    [...document.querySelectorAll('button')]
      .find((b) => visible(b) && norm(b.textContent) === label) || null;

  const findExitButton = () => {
    for (const label of CONFIG.exitLabels) {
      const b = findButton(label);
      if (b) return b;
    }
    return null;
  };

  const findCCButton = () =>
    [...document.querySelectorAll(`button[title^="${CONFIG.ccTitle}"]`)].find(visible) || null;

  const findDialogButtonAny = (labels) => {
    for (const l of labels) { const b = findDialogButton(l); if (b) return b; }
    return null;
  };

  const findDialogButton = (label) =>
    [...document.querySelectorAll('[class*="dialog__DialogActions"] button')]
      .find((b) => visible(b) && norm(b.textContent) === label) || null;

  // ---- Synthetic mouse events ----
  function mouse(el, types, button = 0) {
    checkCancel();
    if (el && el.closest && el.closest(NEVER_TOUCH)) { console.warn('[nxt-qc] Refused to touch the player\'s subtitle toggle', el); return; }
    const r = el.getBoundingClientRect();
    const pos = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const type of types) {
      const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      // No `view`: with @grant the script's window is Tampermonkey's wrapper, which events refuse
      el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, button, buttons: 0, ...pos }));
    }
  }
  const click = (el) => { anchor = null; mouse(el, ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']); };

  // Wait for an element, click it, give nxt a moment. Returns false (with a toast) if it never shows.
  async function step(label, find, timeout = CONFIG.timeoutMs) {
    await holdIfAway();
    const el = await waitFor(find, timeout);
    if (!el) { toast(`Couldn't find ${label}`, true); return false; }
    await settle();   // element can appear before it's ready to respond
    if (!el.isConnected) {
      const again = find();   // re-rendered during the pause
      if (!again) { toast(`Lost ${label} – try again`, true); return false; }
      log('Clicking', label, again);
      click(again);
    } else {
      log('Clicking', label, el);
      click(el);
    }
    await settle();
    return true;
  }

  // Tabs toggle: clicking the one that's already open collapses the panel.
  // If the CC button is showing, TRANSCRIBE is already open – leave it alone.
  async function openTranscribe() {
    await holdIfAway();
    if (findCCButton()) { log('TRANSCRIBE already open'); return true; }
    return step('the TRANSCRIBE tab', () => findTab(CONFIG.transcribeTab));
  }

  // ---- Re-transcription ----
  // While nxt re-transcribes, the panel shows a loading spinner (kept up through every pass),
  // and sometimes a "Transcribing Audio" / "Transcription: Processing" label and a % figure.
  // The CC button stays enabled the whole time, so it can't be used as the signal.
  // Only look inside the panel that holds the TRANSCRIBE tab and the CC button – on a dashboard,
  // spinners in other panels (storyboard thumbnails etc.) would otherwise hold things up.
  function transcribeScope() {
    const cc = findCCButton(), tab = findTab(CONFIG.transcribeTab);
    if (!cc) return document.body;
    if (!tab) return cc.parentElement?.parentElement?.parentElement || document.body;
    let a = cc;
    while (a && !a.contains(tab)) a = a.parentElement;
    return a || document.body;
  }

  const transcribing = () => {
    const scope = transcribeScope();
    const spinner = [...scope.querySelectorAll('[class*="spinner__LoadingSpinner"]')]
      .some((el) => visible(el) && !el.closest('[class*="player__"]') && !el.closest('[data-nxt-board-item-container]'));
    if (spinner) return true;
    const tw = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      if (/^Transcrib(ing|ption:)/.test(norm(n.nodeValue)) && visible(n.parentElement)) return true;
    }
    return false;
  };

  const progress = () => {
    const tw = document.createTreeWalker(transcribeScope(), NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      const v = norm(n.nodeValue);
      if (/^\d+(\.\d+)?%$/.test(v) && visible(n.parentElement)) return v;
    }
    return '';
  };

  // Pressing the hotkey again while it waits skips the wait and goes straight to CC
  let waiting = false, skipWait = false;

  async function waitForTranscription() {
    waiting = true; skipWait = false;
    try {
      status.busy('Checking for re-transcription');
      if (!await waitFor(() => skipWait || transcribing(), CONFIG.transcribeStartMs) || skipWait) {
        log(skipWait ? 'Wait skipped' : 'Re-transcription never started – carrying on');
        return true;
      }
      return await waitUntilTranscribed();
    } finally {
      waiting = false;
    }
  }

  async function waitUntilTranscribed() {
    log('Re-transcribing…');
    const end = now() + CONFIG.transcribeMaxMs;
    let quietSince = 0;
    while (now() < end) {
      if (skipWait) { log('Wait skipped'); return true; }
      if (transcribing()) {
        quietSince = 0;
        const pct = progress();
        status.busy('Re-transcribing' + (pct ? ` ${pct}` : ''));
      } else if (!quietSince) {
        quietSince = now();
      } else if (now() - quietSince >= CONFIG.transcribeQuietMs) {
        log('Re-transcription finished');
        return true;
      }
      await sleep(250);
    }
    toast('Re-transcription is taking too long – press CC yourself when it\'s done', true);
    return false;
  }

  async function refreshMedia() {
    await holdIfAway();
    // Edit Media opens a separate edit view (timeline, new URL). Leaving it with
    // "Exit to Media" returns to the media view, which refreshes the transcript.
    if (!await step('"Edit Media"', () => findButton(CONFIG.editLabel))) return false;
    if (!await step('"Exit to Media"', findExitButton, CONFIG.editViewTimeoutMs)) return false;
    if (!await waitFor(() => findButton(CONFIG.editLabel) && findTab(CONFIG.transcribeTab), CONFIG.editViewTimeoutMs)) {
      toast('Still in edit mode – click "Exit to Media", then try again', true);
      return false;
    }
    log('Back from edit view');
    // Back in the media view – the TRANSCRIBE tab may have reset
    if (!await openTranscribe()) return false;
    return waitForTranscription();
  }

  // Space only plays when the player has keyboard focus; editing lines leaves focus nowhere
  function focusPlayer() {
    const p = [...document.querySelectorAll('[class*="player__StyledRoot"]')].find(visible);
    if (p) { p.focus({ preventScroll: true }); log('Player focused'); }
  }

  // The player's Play button reads "Pause (Space)" while playing, so only click it when it says Play
  async function playMedia() {
    await holdIfAway();
    const p = [...document.querySelectorAll('[class*="player__StyledRoot"]')].find(visible);
    const btn = p && [...p.querySelectorAll('button[title^="Play ("]')].find(visible);
    if (!btn) { log('No Play button (already playing?)'); return; }
    await settle();
    click(btn);
    focusPlayer();   // keep Space working to pause
    log('Playing');
  }

  // ---- Subtitle style (Create Subtitles dialog) ----
  // Title from the media toolbar – the browser tab title can lag behind on a dashboard
  // nxt's own title box only – the tab title can belong to the previous item
  const mediaTitle = () => {
    const ta = [...document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"] [class*="toolbar__Title"] textarea')].find(visible);
    return ta ? norm(ta.value).replace(/^\*\s*/, '') : '';
  };
  const dialogRoot = () => {
    const b = findDialogButtonAny(CONFIG.createLabels);
    return b ? (b.closest('[role="dialog"]') || b.closest('[class*="dialog__"]')?.parentElement) : null;
  };
  // Track Style: the react-select under the "Track Style" label (not the target track, not a speaker row)
  function findStyleSelect(root, styleNames) {
    const ctl = [...root.querySelectorAll('[class*="form__StyledFormControl"]')]
      .find((f) => norm(f.querySelector('label')?.textContent) === 'Track Style');
    const byLabel = ctl && ctl.querySelector('[class*="select__StyledControl"]');
    if (byLabel) return byLabel;
    const controls = [...root.querySelectorAll('[class*="select__StyledControl"]')]
      .filter((c) => visible(c) && !c.closest('details'));
    return controls.find((c) => /System Default/i.test(c.textContent)) ||
      controls.find((c) => styleNames.some((n) => norm(c.textContent).includes(n))) ||
      controls.find((c) => !/English/i.test(c.textContent)) || null;
  }

  // Pick an option in a react-select (opens on mousedown on the control, picks on click)
  async function chooseOption(sel, name) {
    await holdIfAway();
    if (norm(sel.textContent) === name) return true;
    mouse(sel.querySelector('[class*="select__StyledValueContainer"]') || sel, ['pointerdown', 'mousedown']);
    const findOpt = () => [...document.querySelectorAll('[role="option"], [id*="-option-"]')]
      .find((o) => visible(o) && norm(o.textContent) === name);
    let option = await waitFor(findOpt, 800);
    if (!option) {
      // With the window unfocused the dropdown never gets focus, so mousedown doesn't open it.
      // Tell it it's focused and press ↓, which opens it without needing real focus.
      const input = sel.querySelector('input');
      if (input) {
        input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        input.dispatchEvent(new FocusEvent('focus'));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, bubbles: true, cancelable: true }));
      }
      option = await waitFor(findOpt);
    }
    if (!option) { closeMenu(); return false; }
    await settle();
    mouse(option, ['pointerover', 'mouseover', 'pointermove', 'mousemove']);
    click(option);
    const ok = await waitFor(() => norm(sel.textContent) === name, 2000);
    await settle();
    return !!ok;
  }
  const closeMenu = () => (document.activeElement || document.body)
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));

  // Speaker Styles is a collapsible section; each row is a dropdown followed by its "Speaker N" label
  async function speakerSelect(root, n) {
    const det = [...root.querySelectorAll('details')].find((d) => /Speaker Styles/i.test(d.querySelector('summary')?.textContent || ''));
    if (!det) return null;
    if (!det.open) { det.open = true; await frame(); await settle(); }
    // The label is a bare text node next to the dropdown, so search text nodes rather than elements
    let label = null;
    const tw = document.createTreeWalker(det, NodeFilter.SHOW_TEXT);
    for (let t = tw.nextNode(); t; t = tw.nextNode()) if (norm(t.nodeValue) === `Speaker ${n}`) { label = t; break; }
    if (!label) return null;
    for (let row = label.parentElement; row && row !== det; row = row.parentElement) {
      const sel = row.querySelector('[class*="select__StyledControl"]');
      if (sel) return sel;
    }
    return null;
  }

  // Returns false (with a toast) if something couldn't be set – you then finish the dialog yourself
  async function applyStyle() {
    const title = mediaTitle();
    if (!title) { toast('Couldn\'t read the media title – set the style yourself, then confirm', true); return false; }
    const rule = CONFIG.styleRules.find((r) => r.title.test(title));
    if (!rule) { log('No style rule for', title); return true; }
    const root = dialogRoot();
    const sel = root && findStyleSelect(root, CONFIG.styleRules.map((r) => r.style));
    if (!sel) { toast(`Couldn't find the style dropdown – set "${rule.style}" yourself, then confirm`, true); return false; }

    log('Track style:', rule.style);
    if (!await chooseOption(sel, rule.style)) {
      toast(`Couldn't set the track style to "${rule.style}" – set it yourself, then confirm`, true);
      return false;
    }

    const setSpeaker = async (sp, n, style) => {
      log(`Speaker ${n} style:`, style);
      if (await chooseOption(sp, style)) return true;
      toast(`Couldn't set Speaker ${n} to "${style}" – set it yourself, then confirm`, true);
      return false;
    };

    const fixed = rule.speakers || {};
    for (const [n, style] of Object.entries(fixed)) {
      const sp = await speakerSelect(root, n);
      if (!sp) { log(`No Speaker ${n} row – skipped`); notes.push(`Only one speaker found – Speaker ${n} style not set`); continue; }
      if (!await setSpeaker(sp, n, style)) return false;
    }

    // Every speaker after #1 not listed above, until nxt runs out of Speaker rows
    if (rule.otherSpeakers) {
      let n = 2;
      for (; n < 100; n++) {
        if (fixed[n]) continue;
        const sp = await speakerSelect(root, n);
        if (!sp) break;
        if (!await setSpeaker(sp, n, rule.otherSpeakers)) return false;
      }
      if (n === 2) { log('Only one speaker – nothing to colour'); notes.push('Only one speaker found – speaker colour not set'); }
    }
    return true;
  }

  // ---- Safeguards ----
  // Someone else in the item: nxt shows their avatar just left of the title (your own never shows there)
  function otherUsers() {
    let n = 0;
    for (const tb of document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"]')) {
      if (!visible(tb)) continue;
      const row = tb.closest('[data-nxt-toolbar]') || tb.parentElement;
      n += [...row.querySelectorAll('[class*="toolbar__StyledPresence"] [data-avatar]')].filter(visible).length;
    }
    return n;
  }

  // Close the open item(s) – the clip editor, then the TX Script behind it if that shows next.
  // Looks for nxt's close (X) button on the item's toolbar row. Returns how many it closed.
  const CLOSE_SEL = 'button[title^="Close" i], button[aria-label^="Close" i], [role="button"][title^="Close" i], ' +
    '[role="button"][aria-label^="Close" i], [data-icon*="close" i], [data-icon="lu-x"], [data-icon="md-clear"]';
  function findCloseButton() {
    for (const tb of document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"]')) {
      if (!visible(tb)) continue;
      let row = tb.closest('[data-nxt-toolbar]') || tb.parentElement;
      for (let up = 0; row && up < 3; up++, row = row.parentElement) {
        const hit = [...row.querySelectorAll(CLOSE_SEL)].find(visible);
        if (hit) return hit.closest('button, [role="button"]') || hit;
      }
    }
    return null;
  }
  let qcTitle = '';   // the QC row's title (the TX Script) – the only item closed after the clip
  async function closeOpenItems() {
    let closed = 0;
    for (let i = 0; i < 2; i++) {
      if (i && !headerTitles().includes(qcTitle)) break;
      const before = headerTitles().join('|');
      const btn = findCloseButton();
      if (!btn) break;
      log('Closing', before);
      click(btn);
      if (!await waitFor(() => headerTitles().join('|') !== before, 2000)) break;
      closed++;
      await sleep(150);   // just long enough for the next header to settle
      if (!headerTitles().length) break;
    }
    return closed;
  }

  // A clear yes/no box. Cancel is the default: Esc or Enter cancels, only the orange button continues.
  // extraLabel adds a middle button that resolves 'extra'.
  function confirmBox(title, body, okLabel, extraLabel) {
    status.release();
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      Object.assign(wrap.style, { position: 'fixed', inset: '0', background: 'rgba(0,0,0,.55)', zIndex: 2147483647,
        display: 'flex', alignItems: 'center', justifyContent: 'center', font: '15px system-ui',
        pointerEvents: 'auto' });   // nxt's open dialog turns pointer events off on the page
      // Keep clicks and focus here from reaching nxt, which would read them as "clicked outside" and close its dialog
      ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'focusin', 'focusout']
        .forEach((t) => wrap.addEventListener(t, (e) => e.stopPropagation()));
      const box = document.createElement('div');
      Object.assign(box.style, { background: '#1f1f1f', color: '#eee', borderRadius: '10px', padding: '22px 24px',
        maxWidth: '440px', boxShadow: '0 10px 40px rgba(0,0,0,.6)', borderTop: '5px solid #f59e0b' });
      const h = document.createElement('div');
      h.textContent = '⚠ ' + title;
      Object.assign(h.style, { fontWeight: '700', fontSize: '18px', marginBottom: '10px' });
      const p = document.createElement('div');
      p.textContent = body;
      Object.assign(p.style, { whiteSpace: 'pre-line', lineHeight: '1.45', marginBottom: '18px', color: '#ccc' });
      const btns = document.createElement('div');
      Object.assign(btns.style, { display: 'flex', gap: '10px', justifyContent: 'flex-end' });
      const mk = (label, bg) => {
        const b = document.createElement('button');
        b.textContent = label;
        Object.assign(b.style, { padding: '9px 16px', borderRadius: '6px', border: '0', font: '600 15px system-ui',
          cursor: 'pointer', background: bg, color: '#fff' });
        return b;
      };
      const cancel = mk('Cancel – leave it', '#444');
      const ok = mk(okLabel, '#b45309');
      const extra = extraLabel ? mk(extraLabel, '#2563eb') : null;
      btns.append(...[cancel, extra, ok].filter(Boolean));
      box.append(h, p, btns);
      wrap.appendChild(box);
      const finish = (v) => { document.removeEventListener('keydown', onKey, true); wrap.remove(); resolve(v); };
      const onKey = (e) => {
        if (e.key === 'Escape' || (e.key === 'Enter' && document.activeElement !== ok && document.activeElement !== extra)) {
          e.preventDefault(); e.stopPropagation(); finish(false);
        }
      };
      cancel.addEventListener('click', () => finish(false));
      ok.addEventListener('click', () => finish(true));
      if (extra) extra.addEventListener('click', () => finish('extra'));
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(wrap);
      cancel.focus();
    });
  }

  const cancelDialog = async () => {
    const b = findDialogButton('Cancel');
    if (b) click(b); else closeMenu();
    await settle();
  };

  // ---- Corrections ----
  const grid = () => document.querySelector('[role="grid"][aria-label="Subtitles"]');
  const lines = () => { const g = grid(); return g ? [...g.querySelectorAll('textarea[placeholder="Content"]')] : []; };
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Whole-word, case-insensitive; spaces in a phrase match any whitespace (incl. a line break)
  let RULES = [];
  let SCOPED = [];   // [{ title: RegExp, rules }] – used only on items whose title matches
  let ACTIVE = [];   // RULES plus the scoped rules for the item being corrected
  function makeRules(corrections, patterns) {
    const rules = [];
    for (const [wrong, right] of Object.entries(corrections || {})) {
      if (typeof right !== 'string' || !norm(wrong)) continue;
      rules.push({
        wrong, right,
        re: new RegExp(`(?<![\\p{L}\\p{N}])${norm(wrong).split(' ').map(escapeRe).join('\\s+')}(?![\\p{L}\\p{N}])`, 'giu'),
      });
    }
    for (const p of patterns || []) {
      try {
        const flags = [...new Set(((p.flags || 'i') + 'gu').split(''))].join('');
        rules.push({ wrong: p.match, right: p.replace, re: new RegExp(p.match, flags), pattern: true });
      } catch (e) { log('Bad pattern in corrections.json:', p && p.match, e.message); }
    }
    return rules;
  }
  function buildRules(data) {
    CORRECTIONS = (data && typeof data.corrections === 'object' && data.corrections) || {};
    PATTERNS = Array.isArray(data && data.patterns) ? data.patterns : [];
    RULES = makeRules(CORRECTIONS, PATTERNS);
    SCOPED = [];
    for (const g of (Array.isArray(data && data.scoped) ? data.scoped : [])) {
      try {
        SCOPED.push({ title: new RegExp(g.title, 'iu'), rules: makeRules(g.corrections, Array.isArray(g.patterns) ? g.patterns : []) });
      } catch (e) { log('Bad scoped title in corrections.json:', g && g.title, e.message); }
    }
    ACTIVE = RULES;
    return RULES.length + SCOPED.reduce((n, g) => n + g.rules.length, 0);
  }
  // Scoped rules go first, so they win over a general rule for the same words
  function activeRules() {
    const title = mediaTitle();
    const extra = SCOPED.filter((g) => title && g.title.test(title)).flatMap((g) => g.rules);
    if (extra.length) log('Scoped corrections for', title, extra.map((r) => r.wrong));
    return [...extra, ...RULES];
  }

  // Use the saved copy straight away, then fetch the latest (cache-busted, as GitHub caches raw files for ~5 min)
  function loadCorrections() {
    let cached = null;
    try { cached = JSON.parse(GM_getValue(CORRECTIONS_CACHE, 'null')); } catch (e) { /* ignore */ }
    if (cached) buildRules(cached);
    GM_xmlhttpRequest({
      method: 'GET',
      url: CORRECTIONS_URL + '?t=' + Date.now(),
      timeout: 15000,
      onload: (r) => {
        try {
          if (r.status !== 200) throw new Error('HTTP ' + r.status);
          const data = JSON.parse(r.responseText);
          const n = buildRules(data);
          GM_setValue(CORRECTIONS_CACHE, JSON.stringify(data));
          log('Loaded', n, 'corrections from GitHub');
        } catch (e) { failed(e.message); }
      },
      onerror: () => failed('network error'),
      ontimeout: () => failed('timed out'),
    });
    function failed(why) {
      log('Couldn\'t load corrections.json (' + why + ')' + (cached ? ', using saved copy' : ''));
      if (!cached) toast('Couldn\'t load the corrections list – captions won\'t be auto-corrected', true);
    }
  }

  // Keep the original line breaks when a phrase spans lines and the word count matches
  function replaceKeepingBreaks(match, right) {
    const seps = match.match(/\s+/g) || [];
    const words = right.split(' ');
    if (seps.length && words.length === seps.length + 1) return words.map((w, i) => w + (seps[i] || '')).join('');
    return right;
  }

  // React ignores direct .value assignment
  function setText(ta, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    ta.focus({ preventScroll: true });
    setter.call(ta, value);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.dispatchEvent(new Event('change', { bubbles: true }));
    ta.blur();
  }

  // Amber outline on a corrected line, cleared once you click into it
  function markFixed(ta, changes) {
    if (!CONFIG.highlightFixes) return;
    ta.style.outline = '2px solid #f59e0b';
    ta.style.outlineOffset = '-2px';
    ta.title = 'Auto-corrected: ' + changes.join(', ');
    ta.addEventListener('focus', () => { ta.style.outline = ''; ta.style.outlineOffset = ''; ta.title = ''; }, { once: true });
  }

  function fixLine(ta, counts) {
    let text = ta.value;
    const changes = [];
    for (const r of ACTIVE) {
      text = text.replace(r.re, (m) => {
        if (m === r.right) return m;
        const key = `${norm(m)} → ${r.right}`;
        counts.set(key, (counts.get(key) || 0) + 1);
        changes.push(key);
        return r.pattern ? m.replace(new RegExp(r.re.source, r.re.flags.replace('g', '')), r.right) : replaceKeepingBreaks(m, r.right);
      });
    }
    if (text !== ta.value) {
      log('Fixing:', JSON.stringify(ta.value), '→', JSON.stringify(text));
      setText(ta, text);
      markFixed(ta, changes);
      return true;
    }
    return false;
  }

  // A phrase can be split over two captions ("McDonnell" | "Jones Stadium"). Join the pair with a
  // break, fix only matches that cross it, then split back – the right words go to each caption.
  const SPLIT = '\u2029';   // paragraph separator: counts as whitespace, never typed in a caption
  function fixAcross(a, b, counts) {
    if (!a.isConnected || !b.isConnected) return 0;
    let text = a.value + SPLIT + b.value;
    const changes = [];
    for (const r of ACTIVE) {
      if (r.pattern || !/\s/.test(norm(r.wrong))) continue;
      text = text.replace(r.re, (m, offset) => {
        const cut = text.indexOf(SPLIT);
        if (cut < offset || cut >= offset + m.length || m === r.right) return m;
        const out = replaceKeepingBreaks(m, r.right);
        if (!out.includes(SPLIT)) return m;   // words don't line up – can't tell which caption gets what
        const key = `${norm(m)} → ${r.right}`;
        counts.set(key, (counts.get(key) || 0) + 1);
        changes.push(key);
        return out;
      });
    }
    const parts = text.split(SPLIT);
    if (parts.length !== 2) return 0;
    let n = 0;
    if (parts[0] !== a.value) { setText(a, parts[0]); markFixed(a, changes); n++; }
    if (parts[1] !== b.value) { setText(b, parts[1]); markFixed(b, changes); n++; }
    return n;
  }

  // The list scrolls; walk it top to bottom in case long clips only render the rows on screen
  function scrollerOf(el) {
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      if (e.scrollHeight > e.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e;
    }
    return null;
  }

  async function applyCorrections() {
    ACTIVE = activeRules();
    if (!ACTIVE.length) return null;
    const first = lines()[0];
    if (!first) return null;
    const sc = scrollerOf(first);
    const startTop = sc ? sc.scrollTop : 0;
    const done = new WeakSet();
    const counts = new Map();
    let changed = 0, prev = null;
    const pass = () => {
      for (const ta of lines()) {
        if (done.has(ta)) { prev = ta; continue; }
        done.add(ta);
        if (fixLine(ta, counts)) changed++;
        if (prev) changed += fixAcross(prev, ta, counts);
        prev = ta;
      }
    };
    if (sc) sc.scrollTop = 0;
    await sleep(100);
    pass();
    while (sc && sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2) {
      sc.scrollTop += Math.max(100, sc.clientHeight * 0.8);
      await sleep(150);
      pass();
    }
    if (sc) sc.scrollTop = startTop;
    return { changed, counts };
  }

  // Short note on the ✓; the details are on each amber-outlined line (hover it)
  const fixedLabel = (res) => res && res.changed ? `${res.changed} fixed` : '';
  // What was corrected, one "wrong → right" per line (×n when it happened more than once)
  const fixList = (res) => (res && res.counts ? [...res.counts] : []).map(([k, n]) => (n > 1 ? `${k}  ×${n}` : k));
  // Show the corrections made in a toast, after any warnings
  function reportFixes(res, warnings = []) {
    const fixes = fixList(res);
    if (warnings.length) toast([...warnings, ...(fixes.length ? ['', 'Auto-corrected:', ...fixes] : [])].join('\n'), true, null, CONFIG.reportMs);
    else if (fixes.length) toast('Auto-corrected:\n' + fixes.join('\n'), false, null, CONFIG.reportMs);
  }

  // Lines appear a moment after Create Subtitles – wait until their count stops changing
  async function waitForSubtitles() {
    let last = -1, since = 0;
    return waitFor(() => {
      const n = lines().length;
      if (n !== last) { last = n; since = now(); return false; }
      return n > 0 && now() - since > 600;
    }, CONFIG.subtitlesWaitMs);
  }

  async function runCorrections() {
    if (busy) return;
    start = now();
    busy = true;
    cancelled = false;
    anchor = visibleToolbar();
    try {
      if (!lines().length) return toast('Open the SUBTITLES tab first', true);
      status.busy('Correcting');
      const res = await applyCorrections();
      focusPlayer();
      reportFixes(res);
      status.done(fixedLabel(res));
    } catch (err) {
      if (err === CANCELLED) { status.done('Cancelled'); return; }
      console.error('[nxt-caption]', err);
      toast('Something went wrong – check the subtitles yourself', true);
    } finally {
      busy = false;
      status.release();
    }
  }

  // ---- Suggesting new corrections ----
  // When you change a few words in a subtitle by hand, offer the corrections.json line for it.
  // (Only edits you make – the script's own focus/blur are untrusted and ignored.)
  const baseline = new WeakMap();
  const words = (s) => norm(s).split(' ').filter(Boolean);
  const bare = (w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

  function diffWords(before, after) {
    const a = words(before), b = words(after);
    let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
    let j = 0; while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
    const wrong = a.slice(i, a.length - j).map(bare).filter(Boolean).join(' ');
    const right = b.slice(i, b.length - j).map(bare).filter(Boolean).join(' ');
    if (!wrong || !right || wrong === right) return null;
    if (wrong.split(' ').length > 3 || right.split(' ').length > 3) return null;   // a rewrite, not a fix
    return { wrong, right };
  }

  const isLine = (el) => el && el.matches && el.matches('textarea[placeholder="Content"]') && grid()?.contains(el);

  document.addEventListener('focusin', (e) => {
    if (CONFIG.suggestFixes && e.isTrusted && !busy && isLine(e.target)) baseline.set(e.target, e.target.value);
  }, true);

  document.addEventListener('focusout', (e) => {
    const ta = e.target;
    if (!isLine(ta) || !baseline.has(ta)) return;
    const before = baseline.get(ta);
    baseline.delete(ta);
    const d = diffWords(before, ta.value);
    if (!d) return;
    const known = Object.keys(CORRECTIONS).some((k) => k.toLowerCase() === d.wrong.toLowerCase());
    if (known) return;
    const line = `    ${JSON.stringify(d.wrong)}: ${JSON.stringify(d.right)},`;
    console.log('[nxt-caption] Suggested correction – add to corrections.json:\n' + line);
    toast(`Add to corrections.json?  ${d.wrong} → ${d.right}\nClick to copy the line`, false, () => {
      navigator.clipboard.writeText(line).then(() => status.done('Copied'),
        () => toast('Couldn\'t copy – the line is in the console', true));
    }, 8000);
  }, true);

  // Someone else in the item? Asks before anything is changed. nxt fills in the presence avatars a moment
  // after an item opens, so waitMs gives them time to appear. Returns 'go', 'skip' (Skip to next: closed
  // and skipped) or 'stop' (closed in QC / left alone by hand). allowed: they already said "Caption anyway".
  let allowedKey = null, checkedKey = null;
  async function othersCheck(qc, waitMs = 0) {
    if (!CONFIG.warnOtherUser) return 'go';
    const someone = otherUsers() || (waitMs && await waitFor(otherUsers, waitMs));
    if (!someone) return 'go';
    const here = qc ? lastOpenedKey : location.href;
    if (allowedKey && allowedKey === here) return 'go';
    const answer = await confirmBox('Someone else is in this item',
      'Another person has this item open right now and may be working on the captions.\n\n' +
      'Check with them before captioning, or you could overwrite their work.',
      'Caption anyway', qc ? 'Skip to next' : null);
    if (answer === true) { allowedKey = here; return 'go'; }
    if (answer === 'extra') {
      // Skip: close it, keep it out of the QC picks for a while, and let qcNext open the next one
      if (lastOpenedKey) skipped.set(lastOpenedKey, now() + CONFIG.skipMinutes * 60000);
      await closeOpenItems();
      return 'skip';
    }
    if (qc) {
      const closed = await closeOpenItems();
      if (!closed) toast('Stopped – someone else is in this item. Couldn\'t find the close button, so close it yourself', true);
      else status.done('Stopped – someone else is in it, so it was closed');
    } else status.done('Cancelled – nothing changed');
    return 'stop';
  }

  // qc: started by the QC flow – on a bail-out because someone else is in it, close the item so we don't show as present
  async function createCaptions(refresh, qc = false) {
    if (busy) return;
    start = now();
    busy = true;
    cancelled = false;
    anchor = visibleToolbar();
    try {
      notes = [];
      if (!findTab(CONFIG.transcribeTab)) return toast('Open a clip in the full editor first', true);
      if (!qc) allowedKey = null;
      // In the media itself – the TX Script isn't checked. An update was already checked (with the wait) on opening.
      const who = await othersCheck(qc, qc && checkedKey !== lastOpenedKey ? CONFIG.presenceWaitMs : 0);
      if (who !== 'go') return who === 'skip' ? 'skip' : undefined;
      // An update opened by hand: cut it to the bulletin length first, as the QC flow does
      if (!qc) for (const tb of document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"]')) {
        if (visible(tb)) await nxtTags.reveal(tb.closest('[data-nxt-toolbar]') || tb.parentElement);
      }
      if (!qc && isUpdateOpen()) {
        status.busy('Cutting to length');
        const cut = await cutToLength(headerTitles()[0] || '');
        if (cut) return toast(`⚠ ${cut}.\nNothing was captioned – fix it, then press Ctrl+Option+C again.`, true, null, CONFIG.reportMs);
      }
      status.busy(refresh ? 'Refreshing media' : 'Creating captions');

      if (!await openTranscribe()) return;

      // Last look just before Edit Media – the avatar can turn up late
      const late = await othersCheck(qc);
      if (late !== 'go') return late === 'skip' ? 'skip' : undefined;
      log(refresh ? 'Refreshing media first' : 'Skipping media refresh');
      if (refresh && !await refreshMedia()) return;

      status.busy('Creating captions');
      if (!await step('the CC (Create Subtitles) button', findCCButton)) return;
      // Wait for the dialog, set the style if a rule matches, then confirm
      if (!await waitFor(() => findDialogButtonAny(CONFIG.createLabels))) return toast('Create Subtitles dialog didn\'t open', true);
      await settle();
      // nxt labels the button "Overwrite Subtitles" when the item already has subtitles
      if (CONFIG.warnExisting && findDialogButton('Overwrite Subtitles') &&
          !await confirmBox('This item already has captions',
            'Captioning again will replace the existing captions, including any fixes someone has made by hand.\n\n' +
            'Only continue if you\'re sure they should be redone.',
            'Replace captions')) {
        await cancelDialog();
        return status.done('Cancelled – captions kept');
      }
      status.busy('Creating captions');
      if (!await applyStyle()) return;
      if (!await step('"Create/Overwrite Subtitles" in the dialog', () => findDialogButtonAny(CONFIG.createLabels))) return;

      let res = null;
      if (RULES.length || SCOPED.length) {
        status.busy('Waiting for subtitles');
        if (await waitForSubtitles()) res = await applyCorrections();
        else notes.push('Subtitles didn\'t appear in time – press Ctrl+Option+F to correct them once they do');
      }
      focusPlayer();
      if (CONFIG.autoPlay) await playMedia();
      log('Done');
      reportFixes(res, notes);
      status.done(fixedLabel(res));
    } catch (err) {
      if (err === CANCELLED) { status.done('Cancelled'); return; }
      console.error('[nxt-caption]', err);
      toast('Something went wrong – check the dialog and subtitles yourself', true);
    } finally {
      busy = false;
      status.release();
    }
  }

  // ---- QC flow (Ctrl+Option+N) ----
  // The list: whatever asset list is open (each person's QC bookmark differs), in List or Grid view.
  // A "row" below is a list row or a grid tile. Both are virtualised, so order them by their position
  // rather than DOM order: top to bottom, then left to right along a line of tiles.
  const TILE = '[data-asset-tile]';
  const listRows = () => [...document.querySelectorAll(`[data-row-container], [class*="components__StyledBrowser"] ${TILE}`)]
    .filter((r) => visible(r) && !r.closest('[data-nxt-board-item-container]'))
    .map((r) => ({ r, box: r.getBoundingClientRect() }))
    .sort((a, b) => (Math.abs(a.box.top - b.box.top) > 2 ? a.box.top - b.box.top : a.box.left - b.box.left))
    .map(({ r }) => r);
  // Each person's list can show different columns in a different order, so nothing is read from a fixed
  // column: a row is only matched by its thumbnail, its open-in-editor flag, or a cell's exact text.
  const rowCells = (r) => [...r.querySelectorAll('[class*="cell__ContentWrapper"], [class*="asset-tile__Title"]')].map((c) => norm(c.textContent));
  const rowHasText = (r, text) => !!text && rowCells(r).includes(text);
  const headerTitles = () => [...document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"] [class*="toolbar__Title"] textarea')]
    .filter(visible).map((t) => norm(t.value).replace(/^\*\s*/, ''));

  // Rows can share a title (e.g. the CEC and LGC versions of one promo), so a row is identified by its
  // thumbnail, or failing that everything the row shows
  // Best: the row's React key, which a virtualised list sets to the item's own id. It doesn't change when
  // the item is edited or approved – unlike its thumbnail or its cells (modified time, tags).
  const reactKey = (r) => {
    try {
      const el = r.wrappedJSObject || r;
      const fk = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      for (let f = fk && el[fk], i = 0; f && i < 6; f = f.return, i++) {
        if (typeof f.key === 'string' && f.key.length > 3 && !/^\d{1,3}$/.test(f.key)) return 'id:' + f.key;
      }
    } catch (e) { /* ignore */ }
    return null;
  };
  const rowKey = (r) => {
    // A grid tile carries the item's id outright
    const id = r.matches(TILE) ? 'id:' + r.getAttribute('data-asset-tile') : reactKey(r);
    if (id) return id;
    const img = r.querySelector('img[src]');
    // The thumbnail's address can gain a different ?size/cache part between renders – only its path counts
    if (img) return img.getAttribute('src').split(/[?#]/)[0];
    return rowCells(r).join('|');
  };
  const isOpenRow = (r) => r.getAttribute('data-open-in-editor') === 'true';

  // The last row Ctrl+Option+N opened – after an approval it's skipped even if it lingers in the list
  let lastOpenedKey = '';
  // Rows approved with Ctrl+Option+D (row key → expiry): never picked again, even if the list is slow to drop them
  const doneKeys = new Map();
  // Rows skipped with "Skip to next" (someone else was in them): row key → time the skip runs out. Cleared on reload.
  const skipped = new Map();

  // The other rows that were listed when QC opened its last item. Regional versions of one update share a
  // title, so after an approval these are known to be different items, whatever their title says.
  let otherKeys = new Set();
  const isOtherItem = (r) => otherKeys.has(rowKey(r)) && !doneKeys.has(rowKey(r));

  // Always the top row (approved items drop out of the list), passing over the row that was just approved
  function pickTopRow(approved) {
    const rows = listRows();
    for (const [k, until] of doneKeys) if (until < now()) doneKeys.delete(k);
    let skip = null;
    if (approved) {
      skip = rows.find((r) => lastOpenedKey && rowKey(r) === lastOpenedKey) ||
        rows.find(isOpenRow) ||
        (rows.filter((r) => rowHasText(r, approved)).length === 1 ? rows.find((r) => rowHasText(r, approved) && !isOtherItem(r)) : null);
    }
    for (const [k, until] of skipped) if (until < now()) skipped.delete(k);
    // Approved items are never reopened, however long the list takes to drop them
    const left = rows.filter((r) => r !== skip && !doneKeys.has(rowKey(r)) && !(holdTitle && rowHasText(r, holdTitle) && !isOtherItem(r)));
    const row = left.find((r) => !skipped.has(rowKey(r)));
    return row ? { row } : { done: true, allSkipped: left.length > 0 };
  }

  // Read the script (a Lexical editor) without touching it, and find its event blocks
  // Only the opened item's own script: other panels (a rundown, a second script, a dashboard) can hold
  // script editors too, and nested editors inside the script aren't separate scripts.
  // Grid view draws each script's thumbnail with a small read-only editor – those are never the open script.
  const lexOf = (el) => (el.closest('[data-script-thumbnail]') ? null : (el.wrappedJSObject || el).__lexicalEditor);
  function scriptScope() {
    const tbs = [...document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"]')].filter(visible);
    const tb = tbs.find((t) => norm(t.querySelector('[class*="toolbar__Title"] textarea')?.value).replace(/^\*\s*/, '') === qcTitle) || tbs[0];
    for (let a = tb; a && a !== document.body; a = a.parentElement) {
      if ([...a.querySelectorAll('[contenteditable]')].some(lexOf)) return a;
    }
    return document;
  }
  function scriptEls() {
    const scope = scriptScope();
    const els = [...scope.querySelectorAll('[contenteditable]')].filter((el) => lexOf(el) && visible(el));
    return els.filter((el) => !els.some((o) => o !== el && o.contains(el)));   // top-level editors only
  }
  function scriptEvents() {
    const editors = [...new Set(scriptEls().map(lexOf))];
    const found = [];
    for (const ed of editors) {
      let root;
      try { root = ed.getEditorState().toJSON().root; } catch (e) { continue; }
      const walk = (n) => {
        if (!n) return;
        if (n.type === 'event') found.push({ id: n.id, mixin: n.mixin, data: n.data });
        (n.children || []).forEach(walk);
      };
      walk(root);
    }
    return { editors: editors.length, events: found };
  }

  // A QC script should hold exactly one clip block: the TX clip (no source). Anything else → stop.
  // Playoff items (several clips): the first one must be the TX clip, and it's the one captioned.
  function checkScript(multi) {
    const { editors, events } = scriptEvents();
    const isClip = (e) => e.mixin === CONFIG.qcClipMixin && (!e.data || e.data.source === undefined);
    if (editors && events.length === 1 && isClip(events[0])) return null;
    if (multi && editors && events.length > 1 && isClip(events[0])) return null;
    console.warn('[nxt-caption] Script not in the expected QC state', { editors, events, scope: scriptScope() });
    if (!editors) return 'Couldn\'t read the script';
    if (!events.length) return 'This script has no clip in it';
    if (events.length > 1 && !multi) return `This script has ${events.length} clips in it – it should have one`;
    if (events.length > 1) return 'The first clip in this playoff script isn\'t the usual TX clip';
    if (events[0].mixin === 'media-event') return 'This script has a regular media clip, not the usual TX clip';
    return 'This script\'s clip isn\'t the usual TX clip';
  }

  // The clip block's "View in full editor" button (top right of the clip; may only show on hover).
  // It must belong to the FIRST clip, which checkScript() has confirmed is the TX clip:
  // either there's one button per clip (so the first button is the first clip's), or – when only the
  // hovered clip shows one – the single button sits in the same block as the first clip's player.
  const scriptRoots = () => scriptEls();
  const docOrder = (a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
  function fullEditorButtons() {
    const hits = new Set();
    for (const r of scriptRoots()) {
      r.querySelectorAll('[title^="View in full editor"], [aria-label^="View in full editor"]')
        .forEach((b) => hits.add(b.closest('button, [role="button"]') || b));
    }
    return [...hits].filter((b) => b.isConnected).sort(docOrder);
  }
  function clipPlayers() {
    const out = [];
    for (const r of scriptRoots()) {
      const ps = [...r.querySelectorAll('[class*="player__StyledRoot"]')];
      out.push(...(ps.length ? ps : [...r.querySelectorAll('video')]).filter(visible));
    }
    return out.sort(docOrder);
  }
  // True if btn and player share a block that holds no other clip player
  function sameBlock(btn, player) {
    let a = btn;
    while (a && !a.contains(player)) a = a.parentElement;
    if (!a) return false;
    const ps = [...a.querySelectorAll('[class*="player__StyledRoot"], video')];
    return ps.every((p) => p === player || player.contains(p) || p.contains(player));
  }
  // The script's events aren't all video clips (playoffs mix in other event types), so the button count
  // needn't match the event count. Prefer the button that shares a block with the first clip's player;
  // otherwise the first button, as long as it comes before the second clip's player.
  function firstClipButton(clips) {
    const btns = fullEditorButtons();
    if (!btns.length) return null;
    const players = clipPlayers();
    const first = players[0];
    if (first) {
      const own = btns.find((b) => sameBlock(b, first));
      if (own) return own;
    }
    if (btns.length === clips) return btns[0];
    const second = players.find((p) => first && !first.contains(p) && !p.contains(first));
    if (first && (!second || docOrder(btns[0], second) < 0)) return btns[0];
    if (!first && btns.length === 1) return btns[0];
    console.warn('[nxt-caption] No full-editor button matched the first clip', { buttons: btns.length, players: players.length, clips });
    return null;
  }

  // clips: how many clip blocks the script has (from checkScript)
  async function openClip(clips) {
    let btn = firstClipButton(clips);
    if (!btn) {
      // It may only show on hover – hover the FIRST clip's player and look again
      const first = clipPlayers()[0];
      if (first) mouse(first, ['pointerover', 'mouseover', 'pointerenter', 'mouseenter', 'pointermove', 'mousemove']);
      btn = await waitFor(() => firstClipButton(clips), 2000);
    }
    if (!btn) return false;
    await settle();
    click(btn);   // plain click, no ⌘ – opens in this tab
    return true;
  }

  // ---- Updates: cut to length ----
  // The open item is an update: its header carries the UPDATES tag
  function isUpdateOpen() {
    return [...document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"]')].filter(visible).some((tb) => {
      const row = tb.closest('[data-nxt-toolbar]') || tb.parentElement;
      return nxtTags.read(row).some((t) => CONFIG.updateTag.test(t));
    });
  }
  // The player's duration box is the LAST duration field in its controls (the first is the playhead clock)
  function findDurationField() {
    const sel = 'input[class*="player__StyledDurationField"], [class*="player__Wrapper"] input[data-show-frames]';
    const ctl = [...document.querySelectorAll('[class*="player__StyledControls"]')].find(visible);
    return [...(ctl || document).querySelectorAll(sel)].filter(visible).pop() || null;
  }
  const toFrames = (tc) => {
    // HH:MM:SS.FF, or shortened (MM:SS.FF / SS.FF, e.g. "29.49" = 29 s 49 frames)
    const m = /^(?:(?:(\d+):)?(\d{1,2}):)?(\d{1,2})[.:;](\d{2})$/.exec(norm(tc));
    return m ? ((+(m[1] || 0) * 60 + +(m[2] || 0)) * 60 + +m[3]) * CONFIG.fps + +m[4] : null;
  };
  const toTimecode = (f) => {
    const p = (n) => String(n).padStart(2, '0');
    const sec = Math.floor(f / CONFIG.fps);
    return `${p(Math.floor(sec / 3600))}:${p(Math.floor(sec / 60) % 60)}:${p(sec % 60)}.${p(f % CONFIG.fps)}`;
  };
  const enter = (el, type) => el.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));

  // Returns null when done, or a message saying why it stopped
  async function cutToLength(title) {
    await holdIfAway();
    const tags = [...document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"]')].filter(visible)
      .flatMap((tb) => nxtTags.read(tb.closest('[data-nxt-toolbar]') || tb.parentElement));
    const rule = CONFIG.updateLengths.find((r) => (!r.region || inRegion(r.region, tags, title)) && r.title.every((re) => re.test(title)));
    if (!rule) return `Couldn't tell which bulletin "${title}" is for, so its length wasn't set`;
    const want = rule.seconds * CONFIG.fps, tc = toTimecode(want);
    const field = await waitFor(findDurationField);
    const have = field && toFrames(field.value);
    if (have == null) return `Couldn't read the length – set it to ${tc} yourself`;
    const close = (f) => f != null && Math.abs(f - want) <= CONFIG.durationToleranceFrames;
    if (close(have)) return null;
    if (have < want) return `This update is only ${toTimecode(have)} – shorter than ${tc}, so it wasn't cut`;
    log('Cutting', field.value, '→', tc);
    // As done by hand: click into the box, type the seconds (e.g. "15"), press Enter
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    click(field);
    field.focus({ preventScroll: true });
    await settle();
    const box = findDurationField() || field;
    setter.call(box, String(rule.seconds));
    box.dispatchEvent(new Event('input', { bubbles: true }));
    enter(box, 'keydown'); enter(box, 'keypress'); enter(box, 'keyup');
    await settle();
    const ok = await waitFor(() => { const f = findDurationField(); return f && close(toFrames(f.value)); }, 3000);
    return ok ? null : `Couldn't cut it to ${tc} – set the length yourself`;
  }

  // Click + double-click straight away (double-click is what opens it). The row is looked up by its key
  // each time, as the list can shift under us. Returns true, false (didn't open) or 'gone' (row vanished).
  // Returns true, false or 'gone'; on true, openedTitle is the new item's title (read from its own header)
  let openedTitle = '';
  async function openRow(key) {
    const find = () => listRows().find((r) => rowKey(r) === key);
    const before = headerTitles();
    const titleEls = () => [...document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"] [class*="toolbar__Title"] textarea')].filter(visible);
    const beforeEls = new Set(titleEls());
    // nxt marks the row that's open in the editor – the surest sign, as the previous item can have the same title
    const flagged = listRows().some((r) => r.hasAttribute('data-open-in-editor'));
    const opened = () => {
      const r = find();
      if (flagged && !(r && isOpenRow(r))) return false;
      const now = headerTitles();
      if (!now.length) return false;
      if (flagged) return true;
      // No flag to go by: a new header appeared (same title as before is fine – re-opening re-renders it)
      return titleEls().some((el) => !beforeEls.has(el)) || now.join('|') !== before.join('|');
    };
    let row = find();
    if (!row) return 'gone';
    row.scrollIntoView({ block: 'nearest' });
    click(row);
    row = find();
    if (!row) return 'gone';
    anchor = null;
    mouse(row, ['dblclick']);
    if (!await waitFor(() => opened() || !find(), CONFIG.openTimeoutMs)) return false;
    if (!opened()) return 'gone';
    await settle();
    openedTitle = headerTitles().find((t) => !before.includes(t)) || headerTitles()[0] || '';
    return true;
  }
  // approved: title the QC script just approved – skipped if it's still in the list
  async function qcNext(approved) {
    if (busy) return toast('Still finishing the last step – press Ctrl+Option+N again when it\'s done', true);
    start = now();
    busy = true;
    cancelled = false;
    anchor = visibleToolbar();
    let ready = false, skipToNext = false, reopened = false;
    try {
      // If the row vanishes mid-open (the list refreshing), pick the top row again – once
      // Let the approved item leave the list – but move on as soon as it has (it's skipped anyway if it lingers)
      if (approved) {
        status.busy('Waiting for the list to update');
        await sleep(500);   // Alex: a fixed half-second here, on top of the checks below
        const gone = () => !listRows().some((r) => doneKeys.has(rowKey(r)));
        // Also by title: wait for the number of rows with the approved script's title to drop by one
        // (a CEC/LGC twin with the same title stays and is fine to pick)
        const titled = () => (lastApprovedTitle ? listRows().filter((r) => rowHasText(r, lastApprovedTitle)).length : 0);
        const dropped = () => titled() < approvedTitleCount;
        if (!await waitFor(() => gone() && (!approvedTitleCount || dropped()), 4000)) {
          log('Approved row still listed – skipping it');
          if (approvedTitleCount && !dropped()) holdTitle = lastApprovedTitle;   // skip that title, except rows known to be other items
        }
        await sleep(150);   // let the rows below shift up
      }
      let title = '', multi = false, isScript = true, res = 'gone', knownOther = false;
      for (let attempt = 0; attempt < 2 && res === 'gone'; attempt++) {
        const pick = pickTopRow(approved);
        if (pick.done) {
          if (!document.querySelector('[class*="components__StyledBrowser"]')) return toast('Open your QC list first – no list found on screen', true);
          if (pick.allSkipped) return toast('Every item left in the list was skipped (someone else is in them) – try again in a few minutes', true);
          return status.done('QC list finished – no more items', 4000);
        }
        // Nothing is read from the row itself (people's lists show different columns): what the item is,
        // its title and its tags all come from the item once it's open
        status.busy('Opening the next item');
        log('QC next', attempt ? '(retry)' : '');
        const key = rowKey(pick.row);
        // A row held back as possibly the approved item isn't known to be another one
        const others = new Set(listRows().filter((r) => !(holdTitle && rowHasText(r, holdTitle) && !isOtherItem(r)))
          .map(rowKey).filter((k) => k !== key));
        knownOther = isOtherItem(pick.row);
        res = await openRow(key);
        if (res === true) { lastOpenedKey = key; otherKeys = others; }
      }
      if (res !== true) return toast('The next item didn\'t open – open it yourself, then press Ctrl+Option+C', true);
      title = qcTitle = openedTitle;
      // Last line of defence: it opened the item that was just approved (same title, it isn't a row already known
      // to be another item, and no other row carries that title, so it isn't a CEC/LGC twin). Close it, never pick it again, and move on.
      if (approved && !knownOther && lastApprovedTitle && title === lastApprovedTitle &&
          listRows().filter((r) => rowHasText(r, title)).length <= 1) {
        log('Reopened the approved item – closing it and moving on');
        if (lastOpenedKey) doneKeys.set(lastOpenedKey, now() + 30 * 60000);
        await closeOpenItems();
        reopened = true;
        return;
      }
      status.busy('Opening ' + title.slice(0, 40));
      // TX Script (a script editor shows) or media (it opens straight into the editor with TRANSCRIBE)?
      const kind = await waitFor(() => (scriptEvents().editors ? 'script' : findTab(CONFIG.transcribeTab) ? 'media' : null), CONFIG.openTimeoutMs);
      if (!kind) return toast(`Couldn't tell whether "${title}" is a TX Script or media – open it yourself, then press Ctrl+Option+C`, true);
      isScript = kind === 'script';
      // The item's own tags (read from its header; hovered open on a narrow screen)
      const tb = [...document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"]')].find(visible);
      const itemTags = tb ? await nxtTags.reveal(tb.closest('[data-nxt-toolbar]') || tb.parentElement) : [];
      multi = isScript && itemTags.some((t) => CONFIG.qcMultiTag.test(t));
      log('Opened', kind, title, itemTags);
      if (!isScript && !itemTags.some((t) => CONFIG.updateTag.test(t))) {
        return toast(`"${title}" is media but not tagged UPDATES – caption it with Ctrl+Option+C if that's right`, true);
      }
      allowedKey = null;

      if (!isScript) {
        // Updates: the row is the media itself – no script to check, it opens straight into the editor
        status.busy('Waiting for the media');
        if (!await waitFor(() => findTab(CONFIG.transcribeTab), CONFIG.openTimeoutMs)) {
          return toast('The media editor didn\'t open – press Ctrl+Option+C once it has', true);
        }
        // Someone else in the media? Ask before cutting it. (TX Scripts are checked once their clip is open.)
        status.busy('Checking who\'s in it');
        const who = await othersCheck(true, CONFIG.presenceWaitMs);
        checkedKey = lastOpenedKey;
        if (who === 'skip') { skipToNext = true; return; }
        if (who === 'stop') return;
        status.busy('Cutting to length');
        const cut = await cutToLength(title);
        if (cut) return toast(`⚠ ${cut}.\nNothing was captioned – fix it, then press Ctrl+Option+C.`, true, null, CONFIG.reportMs);
        ready = true;
      } else {

      // Script check – wait a moment for the editor to load its content
      let problem = 'Couldn\'t read the script';
      await waitFor(() => !(problem = checkScript(multi)), 3000);
      if (problem) return toast(`⚠ ${problem}.\nNothing was captioned – check "${title}" yourself.`, true, null, CONFIG.reportMs);

      status.busy('Opening the clip');
      if (!await openClip(scriptEvents().events.length)) {
        return toast('Couldn\'t find "View in full editor" on the clip – open it yourself, then press Ctrl+Option+C', true);
      }
      if (!await waitFor(() => findTab(CONFIG.transcribeTab), CONFIG.openTimeoutMs)) {
        return toast('The clip editor didn\'t open – open the clip, then press Ctrl+Option+C', true);
      }
      ready = true;
      }
    } catch (err) {
      if (err === CANCELLED) { status.done('Cancelled'); return; }
      console.error('[nxt-caption]', err);
      toast('Something went wrong opening the next item – nothing was captioned', true);
    } finally {
      busy = false;
      status.release();
    }
    if (skipToNext) return qcNext();
    if (reopened) return qcNext();
    // QC always refreshes the media first, like Ctrl+Option+C. "Skip to next" comes back as 'skip'.
    if (ready && await createCaptions(true, true) === 'skip') return qcNext();
  }

  // Ctrl+Option+D: before approving (which navigates away and clears the list's open flag), note which row
  // is the item being approved – the row nxt flags as open, and the row QC last opened
  let approvingKeys = [], approvingTitle = '', lastApprovedTitle = '', approvingTitleCount = 0, approvedTitleCount = 0, holdTitle = '';
  document.addEventListener('nxt-qc-approving', () => {
    approvingKeys = [...new Set([...listRows().filter(isOpenRow).map(rowKey), lastOpenedKey].filter(Boolean))];
    approvingTitle = qcTitle;
    approvingTitleCount = qcTitle ? listRows().filter((r) => rowHasText(r, qcTitle)).length : 0;
    log('Approving rows', approvingKeys);
  });
  // the QC script (Ctrl+Option+D) signals here once it has approved; it leaves the approved title on <html>
  document.addEventListener('nxt-qc-next', () => {
    for (const k of approvingKeys) doneKeys.set(k, now() + 30 * 60000);
    approvingKeys = [];
    lastApprovedTitle = approvingTitle;
    approvedTitleCount = approvingTitleCount;
    holdTitle = '';
    const t = document.documentElement.dataset.nxtQcApproved || '';
    delete document.documentElement.dataset.nxtQcApproved;
    qcNext(t || null);
  });
  document.documentElement.dataset.nxtCaption = 'ready';   // lets the QC script know this script is installed

  // Esc while the script is working → cancel (nxt still gets the Esc too, e.g. to close its dialog)
  document.addEventListener('keydown', (e) => {
    if (e.isTrusted && e.key === 'Escape' && busy && !cancelled) {
      cancelled = true;
      log('Cancelled with Esc');
      status.busy('Cancelling');
    }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    if (e.code === CONFIG.qcKey && e.altKey === CONFIG.alt && e.ctrlKey === CONFIG.ctrl &&
        e.metaKey === CONFIG.meta && !e.shiftKey) {   // Ctrl+Option types nothing, so this works in text boxes too
      e.preventDefault();
      e.stopPropagation();
      return qcNext();
    }
    if (e.code === CONFIG.fixKey && e.altKey === CONFIG.alt && e.ctrlKey === CONFIG.ctrl &&
        e.metaKey === CONFIG.meta && !e.shiftKey) {   // Ctrl+Option types nothing, so this works in text boxes too
      e.preventDefault();
      e.stopPropagation();
      return runCorrections();
    }
    if (e.code !== CONFIG.key || e.altKey !== CONFIG.alt || e.ctrlKey !== CONFIG.ctrl ||
        e.metaKey !== CONFIG.meta) return;
    e.preventDefault();
    e.stopPropagation();
    if (waiting) { skipWait = true; status.busy('Skipping the wait'); return; }
    createCaptions(e.shiftKey ? !CONFIG.refreshMedia : CONFIG.refreshMedia);
  }, true);

  // ---- Status pill ----
  // busy(text): pulsing dot – the script is working, hands off
  // done(text): brief green ✓ – control is back with you
  // release():  called when a run ends; hides the pill if done() wasn't reached (a toast explains why)
  const status = (() => {
    let el = null, hideTimer = null, finished = false;
    const ensure = () => {
      if (el && el.isConnected) return el;
      if (!document.getElementById('nxt-caption-status-css')) {
        const css = document.createElement('style');
        css.id = 'nxt-caption-status-css';
        css.textContent = `@keyframes nxtcap-pulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
          .nxt-caption-status { position: fixed; right: 20px; bottom: 20px; z-index: 2147483646;
            display: flex; align-items: center; gap: 9px; padding: 8px 16px; border-radius: 999px;
            font: 600 15px system-ui; color: #ddd; background: rgba(20,20,20,.85); pointer-events: none;
            transition: opacity .4s; box-shadow: 0 2px 8px rgba(0,0,0,.35); }
          .nxt-caption-status i { width: 11px; height: 11px; border-radius: 50%; background: #60a5fa;
            animation: nxtcap-pulse 1s ease-in-out infinite; }
          .nxt-caption-status.done i { animation: none; background: none; width: auto; height: auto;
            font-style: normal; color: #4ade80; font-weight: 800; font-size: 18px; line-height: 1; }
          .nxt-caption-status.done i::before { content: '✓'; }`;
        document.head.appendChild(css);
      }
      el = document.createElement('div');
      el.className = 'nxt-caption-status';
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

  function toast(msg, warn = false, onClick = null, ms = 0) {
    status.release();
    document.querySelectorAll('.nxt-caption-toast').forEach((t) => t.remove());
    const d = document.createElement('div');
    d.className = 'nxt-caption-toast';
    d.textContent = msg;
    if (warn) addCopyButton(d, msg);
    Object.assign(d.style, {
      position: 'fixed', bottom: '20px', left: '50%', transform: 'translateX(-50%)',
      background: warn ? '#b45309' : '#222', color: '#fff', padding: '10px 16px',
      borderRadius: '6px', font: '14px system-ui', whiteSpace: 'pre-line',
      zIndex: 2147483647, opacity: '0.97', boxShadow: '0 4px 16px rgba(0,0,0,.4)',
      cursor: 'pointer',
    });
    d.addEventListener('click', () => { d.remove(); if (onClick) onClick(); });
    document.body.appendChild(d);
    setTimeout(() => { if (!d.dataset.hover) d.remove(); }, warn ? Math.max(ms, 20000) : (ms || 1800));   // errors stay 20 s (click to dismiss)
  }

  loadCorrections();
})();

// ===================== Approve (and publish UPDATES first) =====================
(function () {
  'use strict';

  // ---- Settings ----
  const CONFIG = {
    key: 'KeyA',
    alt: true, ctrl: true, shift: false, meta: false,   // Ctrl+Option+A (alt = Option on Mac)
    qcKey: 'KeyD',          // Ctrl+Option+D ("done"): approve, then open the next QC item and caption it
    publishTag: 'UPDATES',  // Ctrl+Option+D publishes these first (the QC script fills it in, you click Publish All)
    usedInLabel: 'Used In',
    closerTag: 'CLOSER',    // closers: the media's Used In is too long, so the storyboard is found from the TX Script instead
    storyboardIcon: 'nxt-board',
    fromColumn: 'FOR QC APPROVAL',
    toColumn: 'APPROVED',
    scriptKey: 'KeyT',          // Ctrl+Option+T: open the item's script (its card in COMPLETED EDITS)
    scriptColumns: ['COMPLETED EDITS', 'COMPLETE'],   // the column's name differs between storyboards – first one found wins
    locations: ['NET', 'QLD', 'NTT', 'NNSW', 'SNSW', 'WNW', 'VIC', 'TAS', 'SA', 'CNS', 'TSV', 'MAK', 'ROK', 'HBY', 'MCY', 'TWM', 'LGC', 'TAM', 'CHT', 'PMQ', 'TAR', 'NEW', 'CEC', 'ORG', 'WAG', 'GFH', 'CAN', 'WOL', 'MIL', 'BAL', 'BEN', 'SHP', 'ALB', 'TRG', 'LAU', 'HOB', 'MTG', 'RIV', 'RWA'],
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
    return nxtTags.read(tb);
  };
  // Location: the asset's own location tag – tags only, as titles are often named wrong.
  // Returns { error } if there's no toolbar or more than one location tag, rather than guessing.
  const currentTarget = () => {
    const tags = promotedTags();
    if (!tags) return { error: 'Couldn\'t find the asset\'s header – nothing moved' };
    const locs = [...new Set(tags.filter((t) => CONFIG.locations.includes(t)))];
    if (locs.length > 1) return { error: `⚠ This asset has more than one location tag (${locs.join(', ')}) – nothing moved` };
    return { title: assetTitle(), location: locs[0] || null, closer: tags.includes(CONFIG.closerTag) };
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

  // ---- Ctrl+Option+T: open the script in a new nxt tab ----
  // Same route as approving: location tag → Used In → storyboard. There, the card with that tag in
  // COMPLETED EDITS is the script, and it's opened in this tab.
  async function openScriptTab() {
    if (busy) return;
    start = now();
    busy = true;
    cancelled = false;
    status.busy('Finding the script');
    const back = location.href;
    let moved = false;
    try {
      const colName = () => CONFIG.scriptColumns.find((c) => columnCount(c)) || null;
      if (!colName() || assetToolbar()) {
        await nxtTags.reveal(assetToolbar());
        const target = currentTarget();
        if (target.error) return toast(target.error, true);
        if (!target.location) return toast(`⚠ This item has no location tag (${CONFIG.locations.join(', ')})`, true);
        remember(target);
        if (target.closer && !await backToScript(target.title)) return;
        if (!colName()) {
          if (!await goToStoryboard()) return;
          moved = true;
        }
      }
      const target = recall() || currentTarget();
      if (!target || !target.location) return toast('Open the item you\'re QC-ing and press Ctrl+Option+T there', true);
      const cname = colName() || CONFIG.scriptColumns.join('" or "');
      const n = columnCount(cname);
      if (n !== 1) return toast(n ? `⚠ ${n} "${cname}" columns on screen – open just the one storyboard` : `No "${cname}" column on this storyboard`, true);
      // Scripts only – the column can also hold the media item with the same title and tag
      const isScriptCard = (c) => !!c.querySelector('[data-script-thumbnail], [data-icon="lu-text"]');
      const cards = matching(findColumn(cname), target.location).filter(isScriptCard);
      if (!cards.length) return toast(`⚠ No script tagged ${target.location} in "${cname}"`, true);
      if (cards.length > 1) {
        return toast(`⚠ ${cards.length} scripts tagged ${target.location} in "${cname}" – open the right one yourself:\n` +
          cards.map((c) => '• ' + cardTitle(c).slice(0, 70)).join('\n'), true);
      }
      const card = cards[0];
      const name = cardTitle(card);
      // Open it in this tab the way you would: double-click the card's header – on its icon, away from the
      // tags (they open the tag editor) and the collapse arrow (it only folds the card)
      const before = location.href;
      const opened = () => location.href !== before || toolbarTitle() === name;
      const hit = card.querySelector('[class*="header__IconContainer"]') || card.querySelector('[class*="header__TitleContainer"]');
      if (!hit) return toast(`Couldn't find the header of "${name.slice(0, 50)}" – open it yourself`, true);
      log('Opening:', name);
      mouse(hit, ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick']);
      if (!await waitFor(opened, 4000)) return toast(`Couldn't open "${name.slice(0, 50)}" – open it yourself from "${cname}"`, true);
      status.done(`Opened ${name.slice(0, 40)}`);
    } catch (err) {
      forget();
      if (err === CANCELLED) { status.done('Cancelled'); return; }
      console.error('[nxt-qc]', err);
      closeMenus();
      toast('Something went wrong finding the script', true);
    } finally {
      busy = false;
      status.release();
    }
  }

  // ---- Synthetic events ----
  // While running, swallow real mouse movement – hovering a menu steals focus from "Used In"
  ['pointermove', 'pointerover', 'pointerout', 'pointerenter', 'pointerleave',
   'mousemove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave']
    .forEach((t) => document.defaultView.addEventListener(t, (e) => {
      if (busy && e.isTrusted) e.stopImmediatePropagation();
    }, true));

  function mouse(el, types, button = 0) {
    checkCancel();
    if (el && el.closest && el.closest(NEVER_TOUCH)) { console.warn('[nxt-qc] Refused to touch the player\'s subtitle toggle', el); return; }
    const r = el.getBoundingClientRect();
    const pos = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const type of types) {
      const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      const bubbles = !/enter|leave/.test(type);
      el.dispatchEvent(new Ctor(type, { bubbles, cancelable: true, button, buttons: 0, pointerType: 'mouse', ...pos }));
    }
  }
  const hover = (el) => mouse(el, ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']);
  const click = (el) => mouse(el, ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']);

  const KEYCODES = { ArrowRight: 39, Enter: 13, Escape: 27 };
  function keyEvent(type, key) {
    const e = new KeyboardEvent(type, { key, code: key, bubbles: true, cancelable: true });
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
      { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, dataTransfer: dt }));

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

  // Closers: go Back from the captioned media to the TX Script it was opened from (that has no CLOSER tag)
  async function backToScript(title) {
    status.busy('Closer – going back to the TX Script');
    const back = [...document.querySelectorAll('button[title="Go Back"]')].find(visible);
    if (!back) { toast('Closer: no Back button to get to the TX Script – open the script and press Ctrl+Option+A there', true); return false; }
    click(back);
    const ok = await waitFor(() => {
      const tags = promotedTags();
      return tags && assetTitle() !== title && !tags.includes(CONFIG.closerTag) && findMoreButton();
    }, CONFIG.boardTimeoutMs);
    if (!ok) { toast('Closer: Back didn\'t land on the TX Script – open the script and press Ctrl+Option+A there', true); return false; }
    log('Closer: on the script', assetTitle());
    await sleep(300);
    status.busy('Approving');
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
        await nxtTags.reveal(assetToolbar());
        target = currentTarget();
        if (target.error) return toast(target.error, true);
        if (!target.location) return toast(`⚠ This asset has no location tag (${CONFIG.locations.join(', ')}) – nothing moved`, true);
        remember(target);
        log('Target:', target);
        if (target.closer && !await backToScript(target.title)) return;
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

  // Ctrl+Option+D: approve, then hand over to the QC script for the next item.
  // Stops after the approval if anything went wrong (the toast says what).
  // UPDATES: ask the QC script to publish (it waits for your Publish All click), and wait for its answer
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

  // next: hand over for the next QC item afterwards (Ctrl+Option+D); false for a plain Ctrl+Option+A
  let qcRunning = false;
  async function approveAndNext(next = true) {
    if (qcRunning || busy) return;
    qcRunning = true;
    try { await approveAndNextRun(next); } finally { qcRunning = false; }
  }

  async function approveAndNextRun(next) {
    const t0 = now();
    if (next) document.dispatchEvent(new Event('nxt-qc-approving'));   // notes the open row before we leave it
    await nxtTags.reveal(assetToolbar());
    const tags = promotedTags() || [];
    if (tags.includes(CONFIG.publishTag) && !columnCount(CONFIG.fromColumn)) {
      if (document.documentElement.dataset.nxtPublish !== 'ready') {
        return toast('This update needs publishing first, but the QC script isn\'t installed or is out of date – nothing approved');
      }
      if (!await publishFirst()) return;   // Publish Hotkey has already said why
      if (lastEsc > t0) return status.done('Published – stopped there (Esc)');
    }
    const title = await approve();
    if (!title) return;
    if (!next) return;
    if (lastEsc > t0) return status.done('Approved – stopped there (Esc)');
    document.documentElement.dataset.nxtQcApproved = typeof title === 'string' ? title : '';
    await rawSleep(250);   // let the approved ✓ show (the next step waits for the list itself)
    if (lastEsc > t0) return status.done('Approved – stopped there (Esc)');
    document.dispatchEvent(new Event('nxt-qc-next'));
  }

  // Esc while working → cancel. Remembered briefly too, so Ctrl+Option+D doesn't hand over after an Esc.
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.key !== 'Escape') return;
    lastEsc = now();
    if (busy && !cancelled) { cancelled = true; log('Cancelled with Esc'); status.busy('Cancelling'); }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    if (e.code === CONFIG.qcKey && e.altKey === CONFIG.alt && e.ctrlKey === CONFIG.ctrl &&
        !e.shiftKey && e.metaKey === CONFIG.meta) {   // Ctrl+Option types nothing, so this works in text boxes too
      e.preventDefault();
      e.stopPropagation();
      return approveAndNext();
    }
    if (e.code === CONFIG.scriptKey && e.altKey === CONFIG.alt && e.ctrlKey === CONFIG.ctrl &&
        !e.shiftKey && e.metaKey === CONFIG.meta) {   // Ctrl+Option types nothing, so this works in text boxes too
      e.preventDefault();
      e.stopPropagation();
      return openScriptTab();
    }
    if (e.code !== CONFIG.key || e.altKey !== CONFIG.alt || e.ctrlKey !== CONFIG.ctrl ||
        e.shiftKey !== CONFIG.shift || e.metaKey !== CONFIG.meta) return;
    e.preventDefault();
    e.stopPropagation();
    approveAndNext(false);   // same as Ctrl+Option+D (updates are published first), minus the next item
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
    setTimeout(() => { if (!d.dataset.hover) d.remove(); }, warn ? 20000 : 1800);   // errors stay 20 s (click to dismiss)
  }
})();

// ===================== Publish (used by Approve for UPDATES) =====================
(function () {
  'use strict';

  // ---- Settings ----
  const CONFIG = {
    key: 'KeyP',
    alt: true, ctrl: true, shift: false, meta: false,  // alt = Option on Mac
    publishToLabel: 'Publish To',
    destination: 'ARKHUB - Updates / News Content',
    publishAllLabel: 'Publish All',

    // Name: UNWIN + region letters + bulletin code + YYMMDD, e.g. UNWINBW2000A261124, UNWINDW2130A261221 (Darwin)
    prefix: 'UNWIN',
    // Region tag → letters (the media title is only used if the tags don't say)
    // LGC (Lismore / Gold Coast) publishes as BL, then again as BG – see secondPublish
    regions: { CEC: 'BE', NEW: 'BW', TAM: 'BT', CHT: 'BC', LGC: 'BL', LIS: 'BL', NTT: 'DW' },
    // Gold Coast has no media of its own: LIS is published a second time with these letters
    secondPublish: { BL: 'BG' },
    // Key numbers must each be checked by Alex – never assume one. A region listed here has ONLY these codes,
    // and a code listed in regionOnlyCodes is only used for that region. Anything else stops with a message.
    keyNumbers: { DW: ['1720A', '2130A'] },   // Darwin (Alex, 2026-12-22)
    regionOnlyCodes: { '2130A': 'DW' },
    // Bulletin – first rule that matches wins. A rule matches if the media has ALL its `tags`,
    // or (when tags don't decide it) if the title matches ALL its `title` patterns.
    // `letter` on a rule fixes the region letter (network-wide promos: one version, no region, no second publish).
    // `seconds` is how long that update must be – the script stops and asks if it's off by more than 1 frame.
    // `region` limits a rule to media with that tag (put these first). `error` stops with that message.
    // For 21XX updates the final letter is tied to the length: A = 60 s, B = 50 s.
    bulletins: [
      { region: 'NTT', tags: ['WEATHER'], title: [/\bWEATHER\b/i], error: '⚠ Darwin has no weather key number yet – nothing filled in' },
      { region: 'NTT', title: [/\b21[03]0\b|\b60\s*SECS?\b/i], code: '2130A', seconds: 60 },   // Darwin: only the 60-second update for now
      { title: [/\b1650\b/], code: '1650A', letter: 'BN', seconds: 30 },          // 1650 promo – network-wide, one version
      { title: [/\b1720\b/], code: '1720A', seconds: 15 },
      { title: [/\b2100\b/, /\b60\s*SECS?\b/i], code: '2100A', seconds: 60 },   // 60-second 2100 updates (not running at the moment)
      { title: [/\b2100\b/], code: '2100B', seconds: 50 },                      // 50-second 2100 updates
      { tags: ['WEATHER'], title: [/\bWEATHER\b/i], code: '2000A', seconds: 30 },
      { title: [/\bNEXT\s*PROMO\b/i], code: '1720A', seconds: 15 },   // the 1720 when the title doesn't say 1720 (after the others, so a title naming another bulletin wins)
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
  // QC (the QC script, Ctrl+Option+D on an UPDATES item): same name + duration checks, fills in the
  // publish page, then waits for YOU to click Publish All (the script still never clicks it). Once it's gone
  // through: a second's pause, back to the media. LIS/LGC does L, then G the same way. Esc stops it.

  // Messages: toasts only when you need to act or something went wrong.
  // Progress and "done" use a small status pill (bottom-right): a pulsing dot while the script
  // has control, then a brief ✓ when control is back with you.

  const now = () => performance.now();
  let start = 0;
  const log = (...a) => CONFIG.debug && console.log(`[nxt-publish +${Math.round(now() - start)}ms]`, ...a);
  // requestAnimationFrame stops in a hidden tab, so wake on the next page change or after 50 ms instead
  const frame = () => new Promise((r) => {
    let t = 0;
    const mo = new MutationObserver(() => { mo.disconnect(); clearTimeout(t); r(); });
    mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    t = setTimeout(() => { mo.disconnect(); r(); }, 50);
  });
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
    return nxtTags.read(tb);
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
  const bulletinRule = (tags, title) => {
    const rules = CONFIG.bulletins.filter((b) => !b.region || inRegion(b.region, tags, title));
    return rules.find((b) => b.tags && b.tags.every((t) => tags.includes(t))) ||
      rules.find((b) => b.title && b.title.every((re) => re.test(title))) || null;
  };

  // Number picker in a toast; resolves with the chosen value, or null on Escape / timeout
  function pick(question, options) {
    status.release();
    return new Promise((resolve) => {
      const lines = options.map((o, i) => `${i + 1} = ${o.label}`).join('\n');
      toast(`${question}\n${lines}\n(Esc to cancel)`, true, 30000);
      const done = (v) => { document.defaultView.removeEventListener('keydown', onKey, true); clearTimeout(t); closeToast(); resolve(v); };
      const onKey = (e) => {
        if (!e.isTrusted) return;
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Escape') return done(null);
        const n = parseInt(e.key, 10);
        if (n >= 1 && n <= options.length) done(options[n - 1].value);
      };
      document.defaultView.addEventListener('keydown', onKey, true);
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
    if (rule && rule.error) return { error: rule.error };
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
      const codes = [...new Set(CONFIG.bulletins.map((b) => b.code).filter(Boolean))].filter((c) => keyNumberOk(letter, c));
      code = await pick('Which bulletin?', codes.map((c) => ({ label: c, value: c })));
      if (!code) return null;
    }
    if (!keyNumberOk(letter, code)) return { error: `⚠ No checked key number for ${CONFIG.prefix + letter + code} – nothing filled in` };
    return { title, letter, code, name: pubName(letter, code) };
  }
  const keyNumberOk = (letter, code) =>
    (!CONFIG.keyNumbers[letter] || CONFIG.keyNumbers[letter].includes(code)) &&
    (!CONFIG.regionOnlyCodes[code] || CONFIG.regionOnlyCodes[code] === letter);
  const pubName = (letter, code) => CONFIG.prefix + letter + code + yymmdd();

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
    .forEach((t) => document.defaultView.addEventListener(t, (e) => {
      if (busy && !waitingForYou && e.isTrusted) e.stopImmediatePropagation();
    }, true));

  function mouse(el, types, button = 0) {
        if (el && el.closest && el.closest(NEVER_TOUCH)) { console.warn('[nxt-qc] Refused to touch the player\'s subtitle toggle', el); return; }
const r = el.getBoundingClientRect();
    const pos = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const type of types) {
      const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      const bubbles = !/enter|leave/.test(type);
      el.dispatchEvent(new Ctor(type, { bubbles, cancelable: true, button, buttons: 0, pointerType: 'mouse', ...pos }));
    }
  }
  const hover = (el) => mouse(el, ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']);
  const click = (el) => mouse(el, ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']);

  const KEYCODES = { ArrowRight: 39, Enter: 13, Escape: 27 };
  function keyEvent(type, key) {
    const e = new KeyboardEvent(type, { key, code: key, bubbles: true, cancelable: true });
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
    if (norm(field.value) && norm(field.value) !== title && !/^UNWIN[A-Z]{2}\d/.test(field.value)) {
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

  // ---- QC: publish for the QC script – you click Publish All ----
  let waitingForYou = false;   // while waiting for your click, your mouse works normally
  const findPublishAll = () => [...document.querySelectorAll('[class*="publish-editor__StyledForm"] button, button')]
    .find((b) => visible(b) && norm(b.textContent) === CONFIG.publishAllLabel) || null;

  // Waits for your click on Publish All. Resolves true on that click, false on Esc (or after 10 minutes).
  // The button is highlighted and focused, so Enter (your own keypress) publishes – the script still never
  // presses it itself.
  function waitForYourPublish(name) {
    status.busy(`Check ${name}, then press Enter or click ${CONFIG.publishAllLabel} (Esc to stop)`);
    waitingForYou = true;
    const btn = findPublishAll();
    let ring = null, keepFocus = null;
    if (btn) {
      if (!document.getElementById('nxt-qc-publish-ring')) {
        const css = document.createElement('style');
        css.id = 'nxt-qc-publish-ring';
        css.textContent = `@keyframes nxtqc-ring { 0%,100% { box-shadow: 0 0 0 3px #f59e0b } 50% { box-shadow: 0 0 0 6px rgba(245,158,11,.45) } }
          .nxt-qc-publish-target { outline: 2px solid #fff !important; outline-offset: 2px; animation: nxtqc-ring 1.2s ease-in-out infinite; }`;
        document.head.appendChild(css);
      }
      btn.classList.add('nxt-qc-publish-target');
      ring = btn;
      btn.scrollIntoView({ block: 'nearest' });
      btn.focus({ preventScroll: true });
      // If nxt pulls focus to nothing in particular, put it back on the button (not if you clicked into a field)
      keepFocus = () => setTimeout(() => {
        const a = document.activeElement;
        if (waitingForYou && btn.isConnected && (!a || a === document.body)) btn.focus({ preventScroll: true });
      }, 0);
      document.addEventListener('focusout', keepFocus, true);
    }
    return new Promise((resolve) => {
      const finish = (v) => {
        waitingForYou = false;
        if (ring) ring.classList.remove('nxt-qc-publish-target');
        if (keepFocus) document.removeEventListener('focusout', keepFocus, true);
        document.removeEventListener('click', onClick, true);
        document.defaultView.removeEventListener('keydown', onKey, true);
        clearTimeout(t);
        resolve(v);
      };
      const onClick = (e) => {
        const btn = e.isTrusted && e.target.closest && e.target.closest('button');
        if (btn && norm(btn.textContent) === CONFIG.publishAllLabel) finish(true);
      };
      const onKey = (e) => { if (e.isTrusted && e.key === 'Escape') finish(false); };
      document.addEventListener('click', onClick, true);
      document.defaultView.addEventListener('keydown', onKey, true);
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
    await nxtTags.reveal([...document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"]')].find(visible));
    const target = await workOutName(title);
    if (!target) return false;
    if (target.error) { toast(target.error, true); return false; }
    if (!await checkDuration(target.code)) return false;
    const letters = [target.letter, ...(CONFIG.secondPublish[target.letter] ? [CONFIG.secondPublish[target.letter]] : [])];
    for (let i = 0; i < letters.length; i++) {
      const t = { ...target, letter: letters[i], name: pubName(letters[i], target.code) };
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
    status.done('Published ' + letters.map((l) => pubName(l, target.code).slice(0, -6)).join(' + '), 2500);
    return true;
  }

  // the QC script asks with this event and waits for 'nxt-qc-publish-done' (result on <html>)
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

  // (No hotkey of its own any more: publishing runs as part of Ctrl+Option+A / Ctrl+Option+D on UPDATES items)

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
    setTimeout(() => { if (!d.dataset.hover) d.remove(); }, warn ? Math.max(ms, 20000) : (ms || 1800));   // errors stay 20 s (click to dismiss)
  }
})();
