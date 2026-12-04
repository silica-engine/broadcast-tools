// ==UserScript==
// @name         nxt Caption Hotkey
// @namespace    nxt.tools
// @version      2.41
// @updateURL    https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Caption_Hotkey.user.js
// @downloadURL  https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Caption_Hotkey.user.js
// @description  In the media editor, press Ctrl+Option+C (Ctrl+Alt+C on Windows) to generate subtitles (refreshing the media first; add Shift to skip the refresh), then fix known transcription mistakes. Ctrl+Option+N opens the next item in the QC list and captions it
// @match        *://nxt.winnetwork.local/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      raw.githubusercontent.com
// @run-at       document-idle
// ==/UserScript==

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
    styleRules: [
      { title: /\bRVO\b/i, style: 'Journalist Speaking' },
      { title: /\bPLUG\s*[12]\b/i, style: 'Journalist Speaking' },   // keeps captions clear of the lower third
      { title: /\bOPE(NER)?\b/i, style: 'Journalist Speaking' },   // openers (OPE / OPENER)
      // VSV: interview speaker in a different colour
      { title: /\bVSV\b/i, style: 'Journalist Speaking', speakers: { 2: 'News Story Talent 1' } },
    ],
    timeoutMs: 8000,
    stepDelayMs: 400,  // pause before and after each click so nxt can catch up – raise if it still trips
    fixKey: 'KeyF',        // Ctrl+Option+F: run the corrections again on the subtitles that are open
    subtitlesWaitMs: 15000,  // after Create Subtitles, how long to wait for the lines to appear
    suggestFixes: false,   // offer a corrections.json line when you fix a word by hand (turned off)
    highlightFixes: true,  // outline auto-corrected lines in amber until you click into them
    reportMs: 8000,        // how long a warning with several lines stays up
    autoPlay: true,        // press Play once captions are created (Ctrl+Option+F doesn't)
    // Safeguards: ask before captioning when someone else is in the item, or it already has subtitles
    warnOtherUser: true,
    warnExisting: true,
    skipMinutes: 15,       // QC: an item skipped with "Skip to next" stays skipped this long (or until you reload)
    // QC flow: Ctrl+Option+N opens the top item in the open list (e.g. the QC bookmark) and captions it.
    // nxt Approve Hotkey's Ctrl+Option+Shift+N approves, then hands over to this.
    qcKey: 'KeyN',
    qcClipMixin: 'V1dqLoYxqtr85B',   // the clip block nxt puts at the top of a TX Script
    qcMultiTag: /\bPLAYOFFS?\b/i,   // items with this tag hold several clips – only the first is captioned
    scriptIcon: 'lu-text',           // the list's icon for a TX Script row; any other row is media, captioned directly
    updateTag: /\bUPDATES?\b/i,      // ...and a media row is only treated as an update with this tag
    // Updates (media rows): cut to the bulletin's length first by typing it over the duration box.
    // Same lengths as nxt Publish Hotkey – keep the two in step. First title match wins.
    updateLengths: [
      { title: [/\b1650\b/], seconds: 30 },
      { title: [/\b1720\b/], seconds: 15 },
      { title: [/\b2100\b/, /\b60\s*SECS?\b/i], seconds: 60 },
      { title: [/\b2100\b/], seconds: 50 },
      { title: [/\bWEATHER\b/i], seconds: 30 },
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
    const r = el.getBoundingClientRect();
    const pos = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const type of types) {
      const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      // No `view`: with @grant the script's window is Tampermonkey's wrapper, which events refuse
      el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, button, buttons: 0, ...pos }));
    }
  }
  const click = (el) => mouse(el, ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']);

  // Wait for an element, click it, give nxt a moment. Returns false (with a toast) if it never shows.
  async function step(label, find, timeout = CONFIG.timeoutMs) {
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

    for (const [n, style] of Object.entries(rule.speakers || {})) {
      const sp = await speakerSelect(root, n);
      if (!sp) { log(`No Speaker ${n} row – skipped`); notes.push(`Only one speaker found – Speaker ${n} style not set`); continue; }
      log(`Speaker ${n} style:`, style);
      if (!await chooseOption(sp, style)) {
        toast(`Couldn't set Speaker ${n} to "${style}" – set it yourself, then confirm`, true);
        return false;
      }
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
      if (!await waitFor(() => headerTitles().join('|') !== before, 3000)) break;
      closed++;
      await settle();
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
  function buildRules(data) {
    const rules = [];
    CORRECTIONS = (data && typeof data.corrections === 'object' && data.corrections) || {};
    for (const [wrong, right] of Object.entries(CORRECTIONS)) {
      if (typeof right !== 'string' || !norm(wrong)) continue;
      rules.push({
        wrong, right,
        re: new RegExp(`(?<![\\p{L}\\p{N}])${norm(wrong).split(' ').map(escapeRe).join('\\s+')}(?![\\p{L}\\p{N}])`, 'giu'),
      });
    }
    PATTERNS = Array.isArray(data && data.patterns) ? data.patterns : [];
    for (const p of PATTERNS) {
      try {
        const flags = [...new Set(((p.flags || 'i') + 'gu').split(''))].join('');
        rules.push({ wrong: p.match, right: p.replace, re: new RegExp(p.match, flags), pattern: true });
      } catch (e) { log('Bad pattern in corrections.json:', p && p.match, e.message); }
    }
    RULES = rules;
    return rules.length;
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
    for (const r of RULES) {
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

  // The list scrolls; walk it top to bottom in case long clips only render the rows on screen
  function scrollerOf(el) {
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      if (e.scrollHeight > e.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e;
    }
    return null;
  }

  async function applyCorrections() {
    if (!RULES.length) return null;
    const first = lines()[0];
    if (!first) return null;
    const sc = scrollerOf(first);
    const startTop = sc ? sc.scrollTop : 0;
    const done = new WeakSet();
    const counts = new Map();
    let changed = 0;
    const pass = () => { for (const ta of lines()) if (!done.has(ta)) { done.add(ta); if (fixLine(ta, counts)) changed++; } };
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
    try {
      if (!lines().length) return toast('Open the SUBTITLES tab first', true);
      status.busy('Correcting');
      const res = await applyCorrections();
      focusPlayer();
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

  // qc: started by the QC flow – on a bail-out because someone else is in it, close the item so we don't show as present
  async function createCaptions(refresh, qc = false) {
    if (busy) return;
    start = now();
    busy = true;
    cancelled = false;
    try {
      notes = [];
      if (!findTab(CONFIG.transcribeTab)) return toast('Open a clip in the full editor first', true);
      const someone = CONFIG.warnOtherUser && otherUsers();
      const answer = someone && await confirmBox('Someone else is in this item',
        'Another person has this item open right now and may be working on the captions.\n\n' +
        'Check with them before captioning, or you could overwrite their work.',
        'Caption anyway', qc ? 'Skip to next' : null);
      if (answer === 'extra') {
        // Skip: close it, keep it out of the QC picks for a while, and let qcNext open the next one
        if (lastOpenedKey) skipped.set(lastOpenedKey, now() + CONFIG.skipMinutes * 60000);
        await closeOpenItems();
        return 'skip';
      }
      if (someone && answer !== true) {
        if (qc) {
          const closed = await closeOpenItems();
          if (!closed) return toast('Stopped – someone else is in this item. Couldn\'t find the close button, so close it yourself', true);
          return status.done('Stopped – someone else is in it, so it was closed');
        }
        return status.done('Cancelled – nothing changed');
      }
      status.busy(refresh ? 'Refreshing media' : 'Creating captions');

      if (!await openTranscribe()) return;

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
      if (RULES.length) {
        status.busy('Waiting for subtitles');
        if (await waitForSubtitles()) res = await applyCorrections();
        else notes.push('Subtitles didn\'t appear in time – press Ctrl+Option+F to correct them once they do');
      }
      focusPlayer();
      if (CONFIG.autoPlay) await playMedia();
      log('Done');
      if (notes.length) toast(notes.join('\n'), true, null, CONFIG.reportMs);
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
  // The list: whatever asset list is open (each person's QC bookmark differs). Rows are virtualised,
  // so order them by their position rather than DOM order.
  const listRows = () => [...document.querySelectorAll('[data-row-container]')]
    .filter((r) => visible(r) && !r.closest('[data-nxt-board-item-container]'))
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  const rowTitle = (r) => norm(r.querySelectorAll('[class*="cell__ContentWrapper"]')[1]?.textContent);
  const headerTitles = () => [...document.querySelectorAll('[class*="toolbar__StyledAssetToolbar"] [class*="toolbar__Title"] textarea')]
    .filter(visible).map((t) => norm(t.value).replace(/^\*\s*/, ''));

  // Rows can share a title (e.g. the CEC and LGC versions of one promo), so a row is identified by its
  // thumbnail, or failing that its title + tags
  const rowKey = (r) => {
    const img = r.querySelector('img[src]');
    if (img) return img.getAttribute('src');
    const cells = r.querySelectorAll('[class*="cell__ContentWrapper"]');
    return rowTitle(r) + '|' + norm(cells[cells.length - 1]?.textContent);
  };
  const isOpenRow = (r) => r.getAttribute('data-open-in-editor') === 'true';

  // The last row Ctrl+Option+N opened – after an approval it's skipped even if it lingers in the list
  let lastOpenedKey = '';
  // Rows skipped with "Skip to next" (someone else was in them): row key → time the skip runs out. Cleared on reload.
  const skipped = new Map();

  // Always the top row (approved items drop out of the list), passing over the row that was just approved
  function pickTopRow(approved) {
    const rows = listRows();
    let skip = null;
    if (approved) {
      skip = rows.find((r) => lastOpenedKey && rowKey(r) === lastOpenedKey) ||
        rows.find(isOpenRow) ||
        (rows.filter((r) => rowTitle(r) === approved).length === 1 ? rows.find((r) => rowTitle(r) === approved) : null);
    }
    for (const [k, until] of skipped) if (until < now()) skipped.delete(k);
    const left = rows.filter((r) => r !== skip);
    const row = left.find((r) => !skipped.has(rowKey(r)));
    return row ? { row } : { done: true, allSkipped: left.length > 0 };
  }

  // Read the script (a Lexical editor) without touching it, and find its event blocks
  function scriptEvents() {
    const editors = [...document.querySelectorAll('[contenteditable]')]
      .map((el) => { const w = el.wrappedJSObject || el; return w.__lexicalEditor; })
      .filter(Boolean);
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
    console.warn('[nxt-caption] Script not in the expected QC state', { editors, events });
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
  const scriptRoots = () => [...document.querySelectorAll('[contenteditable]')]
    .filter((el) => (el.wrappedJSObject || el).__lexicalEditor);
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
    const rule = CONFIG.updateLengths.find((r) => r.title.every((re) => re.test(title)));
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
  async function openRow(key, title) {
    const find = () => listRows().find((r) => rowKey(r) === key);
    const before = headerTitles().filter((t) => t !== title);
    // nxt marks the row that's open in the editor – the surest sign, as the previous item can have the same title
    const flagged = listRows().some((r) => r.hasAttribute('data-open-in-editor'));
    const opened = () => {
      const r = find();
      if (flagged && !(r && isOpenRow(r))) return false;
      return headerTitles().includes(title) && !headerTitles().some((t) => before.includes(t));
    };
    let row = find();
    if (!row) return 'gone';
    row.scrollIntoView({ block: 'nearest' });
    click(row);
    row = find();
    if (!row) return 'gone';
    mouse(row, ['dblclick']);
    if (!await waitFor(() => opened() || !find(), CONFIG.openTimeoutMs)) return false;
    if (!opened()) return 'gone';
    await settle();
    return true;
  }
  // approved: title nxt Approve Hotkey just approved – skipped if it's still in the list
  async function qcNext(approved) {
    if (busy) return toast('Still finishing the last step – press Ctrl+Option+N again when it\'s done', true);
    start = now();
    busy = true;
    cancelled = false;
    let ready = false;
    try {
      // If the row vanishes mid-open (the list refreshing), pick the top row again – once
      if (approved) { status.busy('Waiting for the list to update'); await sleep(1000); }   // let the approved item leave the list
      let title = '', multi = false, isScript = true, res = 'gone';
      for (let attempt = 0; attempt < 2 && res === 'gone'; attempt++) {
        const pick = pickTopRow(approved);
        if (pick.done) {
          if (!document.querySelector('[class*="components__StyledBrowser"]')) return toast('Open your QC list first – no list found on screen', true);
          if (pick.allSkipped) return toast('Every item left in the list was skipped (someone else is in them) – try again in a few minutes', true);
          return status.done('QC list finished – no more items', 4000);
        }
        title = rowTitle(pick.row);
        const cells = pick.row.querySelectorAll('[class*="cell__ContentWrapper"]');
        const tags = norm(cells[cells.length - 1]?.textContent);
        multi = CONFIG.qcMultiTag.test(tags);
        // Media (update) only when the row has no TX Script icon anywhere AND carries the UPDATES tag –
        // the first icon in a row isn't always the type icon, so one signal alone misfired
        isScript = !!pick.row.querySelector(`[data-icon="${CONFIG.scriptIcon}"]`) || !CONFIG.updateTag.test(tags);
        qcTitle = title;
        status.busy('Opening ' + title.slice(0, 40));
        log('QC next:', title, attempt ? '(retry)' : '');
        const key = rowKey(pick.row);
        res = await openRow(key, title);
        if (res === true) lastOpenedKey = key;
      }
      if (res !== true) return toast(`"${title}" didn't open – open it yourself, then press Ctrl+Option+C`, true);

      if (!isScript) {
        // Updates: the row is the media itself – no script to check, it opens straight into the editor
        status.busy('Waiting for the media');
        if (!await waitFor(() => findTab(CONFIG.transcribeTab), CONFIG.openTimeoutMs)) {
          return toast('The media editor didn\'t open – press Ctrl+Option+C once it has', true);
        }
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
    // QC always refreshes the media first, like Ctrl+Option+C. "Skip to next" comes back as 'skip'.
    if (ready && await createCaptions(true, true) === 'skip') return qcNext();
  }

  // nxt Approve Hotkey (Ctrl+Option+Shift+N) signals here once it has approved; it leaves the approved title on <html>
  document.addEventListener('nxt-qc-next', () => {
    const t = document.documentElement.dataset.nxtQcApproved || '';
    delete document.documentElement.dataset.nxtQcApproved;
    qcNext(t || null);
  });
  document.documentElement.dataset.nxtCaption = 'ready';   // lets nxt Approve Hotkey know this script is installed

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
        e.metaKey === CONFIG.meta && !e.shiftKey && !isTyping(document.activeElement)) {
      e.preventDefault();
      e.stopPropagation();
      return qcNext();
    }
    if (e.code === CONFIG.fixKey && e.altKey === CONFIG.alt && e.ctrlKey === CONFIG.ctrl &&
        e.metaKey === CONFIG.meta && !e.shiftKey && !isTyping(document.activeElement)) {
      e.preventDefault();
      e.stopPropagation();
      return runCorrections();
    }
    if (e.code !== CONFIG.key || e.altKey !== CONFIG.alt || e.ctrlKey !== CONFIG.ctrl ||
        e.metaKey !== CONFIG.meta) return;
    if (isTyping(document.activeElement)) return;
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
    setTimeout(() => { if (!d.dataset.hover) d.remove(); }, ms || (warn ? 5000 : 1800));
  }

  loadCorrections();
})();
