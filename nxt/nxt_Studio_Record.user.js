// ==UserScript==
// @name         nxt Studio Record
// @namespace    nxt.tools
// @version      1.1
// @updateURL    https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Studio_Record.user.js
// @downloadURL  https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Studio_Record.user.js
// @description  After a studio recording: select the recorded story in the gallery and press Ctrl+Option+R (Ctrl+Alt+R on Windows). The storyboard open in your other window moves the Script to COMPLETE and the TX asset to FOR QC APPROVAL, then the story is removed from the gallery. Stops on anything odd
// @match        *://nxt.winnetwork.local/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ---- Settings ----
  const CONFIG = {
    key: 'KeyR',
    alt: true, ctrl: true, shift: false, meta: false,   // Ctrl+Option+R (alt = Option on Mac)
    locations: ['NNSW', 'TAM', 'NEW', 'CEC', 'TAR', 'PMQ', 'LGC', 'CHT'],
    skipTags: ['SOT'],                  // never moved, never counted
    txTypeTags: ['INTRO', 'STUDIO'],    // a TX asset carries one of these; the Script carries none
    emptyTxLabel: 'TX MEDIA - STUDIO',  // what an empty TX asset shows instead of the studio output's name
    // Storyboard column names (the header names, not the label card at the top of each column)
    columns: {
      scriptFrom: 'READY TO RECORD', scriptTo: 'COMPLETED EDITS',
      txFrom: 'STUDIO ASSETS', txTo: 'FOR QC APPROVAL',
      approved: 'APPROVED', output: 'STUDIO OUTPUT',
    },
    scriptStatus: 'READY TO RECORD',    // tag the Script must carry before it moves
    txStatus: 'NOT RECORDED',           // tag the TX asset must carry before it moves
    // Gallery
    standby: /^AA STUDIO\b.*\bSTANDBY\b/i,   // locked standby stories mark a section as virtual
    black: /\b1\s*s\s*BLACK\b/i,
    removeLabel: 'Remove from Rundown',
    // Timing
    timeoutMs: 4000,
    findMs: 700,          // how long the gallery waits for storyboard windows to answer
    boardRunMs: 20000,    // how long the gallery waits for the storyboard to finish its moves
    debug: false,
  };

  // Flow (one press, two windows):
  //   GALLERY  (Ctrl+Option+R on the selected story)
  //     1. checks the story sits in a virtual section and isn't a standby / 1sBLACK; reads its title + location tag
  //     2. asks the other nxt windows which one has this story's storyboard open – exactly one must answer
  //   STORYBOARD (that window, no key press needed)
  //     3. checks: one Script in READY TO RECORD, one NOT RECORDED TX asset in STUDIO ASSETS, one STUDIO OUTPUT clip,
  //        TX asset not empty and showing that clip, nothing already sitting where the cards are going
  //     4. Script → COMPLETED EDITS, checks it landed; TX asset → FOR QC APPROVAL, checks it landed
  //   GALLERY
  //     5. only if both moves landed: re-checks the story, removes it from the rundown, checks it's gone
  // Anything unexpected → warn and stop. Esc in either window cancels (the gallery is never touched after an Esc).
  // Bad takes are never removed or moved – that stays with the operator.

  const C = CONFIG.columns;
  const now = () => performance.now();
  let start = 0;
  const log = (...a) => CONFIG.debug && console.log(`[nxt-studio-record +${Math.round(now() - start)}ms]`, ...a);
  const CANCELLED = new Error('Cancelled with Esc');
  let cancelled = false;
  const checkCancel = () => { if (cancelled) throw CANCELLED; };
  // Waits that keep running in a background window (requestAnimationFrame stops there)
  const tick = () => new Promise((r) => {
    let t = 0;
    const mo = new MutationObserver(() => { mo.disconnect(); clearTimeout(t); r(); });
    mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    t = setTimeout(() => { mo.disconnect(); r(); }, 50);
  });
  const rawSleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => tick().then(checkCancel);
  const sleep = (ms) => rawSleep(ms).then(checkCancel);
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const up = (s) => norm(s).toUpperCase();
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
  const ME = Math.random().toString(36).slice(2);

  // ---- Shared: tags and titles ----
  const tagsOf = (el) => [...el.querySelectorAll('[class*="promoted-tags__Name"]')].map((e) => up(e.textContent));
  const titleOf = (el) => {
    const ta = el.querySelector('[class*="title__StyledTextArea"]');
    return norm(ta ? ta.value : el.querySelector('[class*="title__ReadonlyText"]')?.textContent);
  };
  const locationsOf = (tags) => [...new Set(tags.filter((t) => CONFIG.locations.includes(t)))];

  // =====================================================================
  // STORYBOARD
  // =====================================================================
  const columns = () => [...document.querySelectorAll('[class*="pipeline__StyledPipeline"][draggable]')];
  function columnName(col) {
    const h = col.querySelector('[class*="pipeline__StyledPipelineHeader"]');
    if (!h) return '';
    const ta = h.querySelector('textarea');
    if (ta && norm(ta.value)) return up(ta.value);
    const ro = h.querySelector('[class*="title__ReadonlyText"]');
    return ro ? up(ro.textContent) : up(h.textContent).replace(/\s*\d+$/, '');
  }
  const columnsNamed = (name) => columns().filter((c) => columnName(c) === name);
  const column = (name) => { const m = columnsNamed(name); return m.length === 1 ? m[0] : null; };
  const isBoard = () => columns().length > 0;
  const cardsIn = (col) => [...col.querySelectorAll('[data-nxt-board-item-container]')];
  const skip = (card) => CONFIG.skipTags.some((t) => tagsOf(card).includes(t));
  const withLoc = (col, loc) => cardsIn(col).filter((c) => !skip(c) && tagsOf(c).includes(loc));
  const isTx = (card) => CONFIG.txTypeTags.some((t) => tagsOf(card).includes(t));
  const scriptsIn = (col, loc) => withLoc(col, loc).filter((c) => !isTx(c));
  const txIn = (col, loc) => withLoc(col, loc).filter(isTx);
  // The TX asset's thumbnail shows its clip event: the studio output's name, or "TX Media - Studio" when empty
  const txLabels = (card) => [...card.querySelectorAll('[class*="ThumbnailEventLabel"]')].map((e) => norm(e.textContent));
  const list = (cards) => cards.map((c) => '• ' + titleOf(c).slice(0, 70)).join('\n');

  // Does this storyboard hold the story? (its Script, by exact title, with the location tag)
  function hasStory(title, loc) {
    if (!isBoard()) return false;
    return columns().some((col) => cardsIn(col).some((c) => !skip(c) && !isTx(c) && up(titleOf(c)) === up(title) &&
      (!loc || tagsOf(c).includes(loc))));
  }

  // Gallery couldn't read the location (tags collapsed): take it from the one Script in READY TO RECORD with this title
  function locationFromBoard(title) {
    const col = column(C.scriptFrom);
    if (!col) return { error: `⚠ No single "${C.scriptFrom}" column on this storyboard` };
    const mine = cardsIn(col).filter((c) => !skip(c) && !isTx(c) && up(titleOf(c)) === up(title));
    if (mine.length !== 1) return { error: `⚠ ${mine.length || 'No'} Script${mine.length === 1 ? '' : 's'} called "${title}" in ${C.scriptFrom}` };
    const locs = locationsOf(tagsOf(mine[0]));
    if (locs.length !== 1) return { error: `⚠ The Script has ${locs.length ? 'more than one location tag (' + locs.join(', ') + ')' : 'no location tag'}` };
    return { location: locs[0] };
  }

  // Every check before anything moves → { script, tx } or { error }
  function checkBoard(title, loc) {
    for (const name of Object.values(C)) {
      const n = columnsNamed(name).length;
      if (n > 1) return { error: `⚠ ${n} "${name}" columns on screen – show just the one storyboard` };
      if (!n) return { error: `⚠ No "${name}" column on this storyboard` };
    }
    const col = Object.fromEntries(Object.entries(C).map(([k, name]) => [k, column(name)]));

    // Script: exactly one in READY TO RECORD, and it's this story
    const scripts = scriptsIn(col.scriptFrom, loc);
    if (!scripts.length) return { error: `⚠ No ${loc} Script in ${C.scriptFrom}` };
    if (scripts.length > 1) return { error: `⚠ ${scripts.length} ${loc} Scripts in ${C.scriptFrom}:\n${list(scripts)}` };
    if (up(titleOf(scripts[0])) !== up(title)) {
      return { error: `⚠ The ${loc} Script in ${C.scriptFrom} isn't this story:\n• ${titleOf(scripts[0])}\nGallery story:\n• ${title}` };
    }
    if (!tagsOf(scripts[0]).includes(CONFIG.scriptStatus)) return { error: `⚠ The ${loc} Script isn't tagged ${CONFIG.scriptStatus}` };
    const doneScripts = scriptsIn(col.scriptTo, loc);
    if (doneScripts.length) return { error: `⚠ ${C.scriptTo} already has a ${loc} Script:\n${list(doneScripts)}` };

    // TX asset: exactly one in NOT RECORDED, none already in QC or approved
    const txs = txIn(col.txFrom, loc);
    if (!txs.length) return { error: `⚠ No ${loc} TX asset in ${C.txFrom}` };
    if (txs.length > 1) return { error: `⚠ ${txs.length} ${loc} TX assets in ${C.txFrom}:\n${list(txs)}` };
    if (!tagsOf(txs[0]).includes(CONFIG.txStatus)) return { error: `⚠ The ${loc} TX asset isn't tagged ${CONFIG.txStatus}` };
    for (const k of ['txTo', 'approved']) {
      const already = txIn(col[k], loc);
      if (already.length) return { error: `⚠ ${C[k]} already has a ${loc} TX asset:\n${list(already)}` };
    }

    // Across the whole storyboard there must be only one TX asset for this location
    const allTx = columns().filter((c) => c !== col.output).flatMap((c) => txIn(c, loc));
    if (allTx.length > 1) return { error: `⚠ ${allTx.length} ${loc} TX assets on this storyboard:\n${list(allTx)}` };

    // Studio output: exactly one clip for this location – a second one may be a bad take that could go to air
    const outputs = withLoc(col.output, loc);
    if (!outputs.length) return { error: `⚠ No ${loc} clip in ${C.output}` };
    if (outputs.length > 1) return { error: `⚠ ${outputs.length} ${loc} clips in ${C.output} – a bad take may still be there:\n${list(outputs)}` };

    // TX asset must be filled, and with that clip
    const labels = txLabels(txs[0]);
    if (!labels.length || labels.some((l) => up(l) === CONFIG.emptyTxLabel)) return { error: `⚠ The ${loc} TX asset is empty – no studio output in it` };
    if (labels.length > 1) return { error: `⚠ The ${loc} TX asset holds ${labels.length} clips:\n${labels.map((l) => '• ' + l).join('\n')}` };
    if (up(labels[0]) !== up(titleOf(outputs[0]))) {
      return { error: `⚠ The ${loc} TX asset doesn't hold the ${C.output} clip:\n• TX asset: ${labels[0]}\n• ${C.output}: ${titleOf(outputs[0])}` };
    }
    return { script: scripts[0], tx: txs[0] };
  }

  // nxt's storyboard uses native HTML5 drag events (Pragmatic drag-and-drop) – same drag as nxt QC's approve
  async function dragTo(card, col) {
    const src = card.matches('[draggable="true"]') ? card : card.querySelector('[draggable="true"]');
    if (!src) return false;
    col.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    await frame(); await frame(); await sleep(150);
    const sr = src.getBoundingClientRect();
    const cr = col.getBoundingClientRect();
    const sx = sr.left + sr.width / 2, sy = sr.top + sr.height / 2;
    let tx = cr.left + cr.width / 2;
    let ty = Math.min(cr.bottom - 40, Math.max(...cardsIn(col).map((c) => c.getBoundingClientRect().bottom), cr.top + 60) + 80);
    let tgt = document.elementFromPoint(tx, ty);
    if (!tgt || !col.contains(tgt)) {
      tgt = col.querySelector('[class*="pipeline__PipelineContent"]') || col;
      const r = tgt.getBoundingClientRect();
      tx = r.left + r.width / 2; ty = r.top + Math.min(r.height - 10, 60);
    }
    const dt = new DataTransfer();
    const ev = (type, el, x, y) => el.dispatchEvent(new DragEvent(type,
      { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, dataTransfer: dt }));
    src.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: sx, clientY: sy, button: 0, pointerType: 'mouse' }));
    checkCancel();   // last chance – once a drag starts it runs to the end
    ev('dragstart', src, sx, sy);
    await tick(); await tick();
    ev('drag', src, sx, sy);
    ev('dragenter', tgt, tx, ty);
    for (let i = 0; i < 4; i++) { ev('dragover', tgt, tx, ty); ev('drag', src, tx, ty); await rawSleep(60); }
    ev('drop', tgt, tx, ty);
    ev('dragend', src, tx, ty);
    return true;
  }

  // Move one card and confirm it landed: it's the only match in the target column and gone from the source
  async function move(card, fromName, toName, pick, loc) {
    const name = titleOf(card);
    if (!await dragTo(card, column(toName))) return false;
    return !!await waitFor(() => {
      const f = column(fromName), t = column(toName);
      if (!f || !t) return false;
      const inTo = pick(t, loc);
      return inTo.length === 1 && titleOf(inTo[0]) === name && !pick(f, loc).length;
    }, 3000);
  }

  // Runs in the storyboard window when the gallery asks → { ok, error?, partial? }
  async function runBoard(title, loc) {
    if (!loc) {
      const found = locationFromBoard(title);
      if (found.error) return { error: found.error };
      loc = found.location;
    }
    const first = checkBoard(title, loc);
    if (first.error) return { error: first.error };
    status.busy(`Moving ${loc} cards`);
    await sleep(200);
    // Check again just before moving – the board may still have been settling
    const picked = checkBoard(title, loc);
    if (picked.error) return { error: picked.error };

    if (!await move(picked.script, C.scriptFrom, C.scriptTo, scriptsIn, loc)) {
      return { error: `⚠ The Script didn't land in ${C.scriptTo} – check the storyboard and drag it yourself` };
    }
    // Script has moved. Re-check the TX asset before its drag.
    checkCancel();
    const txs = txIn(column(C.txFrom), loc);
    if (txs.length !== 1 || titleOf(txs[0]) !== titleOf(picked.tx)) {
      return { error: `⚠ Script moved to ${C.scriptTo}, but the TX asset changed – move it yourself`, partial: true };
    }
    if (!await move(txs[0], C.txFrom, C.txTo, txIn, loc)) {
      return { error: `⚠ Script moved to ${C.scriptTo}, but the TX asset didn't land in ${C.txTo} – drag it yourself`, partial: true };
    }
    return { ok: true };
  }

  // =====================================================================
  // GALLERY
  // =====================================================================
  // Gallery = the virtual record rundown: sections (segments) of stories, each story a header + its events.
  // nxt marks the selected row with data-selected on its header. Sections are told apart by content, not name:
  // a section is virtual only if it holds a locked AA STUDIO … STANDBY story. Anything else is treated as a
  // real rundown, and its stories are never touched (removing one would edit the real rundown).
  const RUNDOWN = '[class*="rundown__StyledContainerWithClipboard"]';
  const SEGMENT = '[class*="segment__StyledSegmentWithClipboard"]';
  const STORY = '[class*="story__StyledStoryWithClipboard"]';
  const EVENT = '[class*="event__StyledEvent"]';
  const rundowns = () => [...document.querySelectorAll(RUNDOWN)].filter(visible);
  const isGallery = () => rundowns().some((r) => [...r.querySelectorAll(SEGMENT)].some((s) => /^gallery/.test(s.dataset.segmentId || '')));
  const storyTitle = (story) => norm(story.firstElementChild?.querySelector('[class*="header__StyledTitleContainer"] [class*="title__StyledTextArea"]')?.value);
  const isLocked = (story) => !!story.firstElementChild?.querySelector('[class*="protected-toggle"]');
  const isStandby = (story) => isLocked(story) && CONFIG.standby.test(storyTitle(story));
  const eventsOf = (story) => [...story.querySelectorAll(EVENT)];
  const eventTitle = (ev) => norm(ev.querySelector('[data-column="title"] [class*="title__StyledTextArea"]')?.value);
  const isVirtual = (seg) => [...seg.querySelectorAll(STORY)].some(isStandby);
  const selectedIn = (root) => [...root.querySelectorAll('[data-selected]')].filter((e) => e.dataset.selected !== 'false' && visible(e));

  // → { story, segId, title, location } or { error }
  function selectedStory() {
    const rds = rundowns();
    if (rds.length !== 1) return { error: rds.length ? '⚠ More than one rundown on screen – nothing changed' : 'No gallery rundown on screen' };
    const sel = selectedIn(rds[0]);
    if (!sel.length) return { error: 'Select the recorded story in the gallery first' };
    if (sel.length > 1) return { error: `⚠ ${sel.length} things selected in the gallery – select just the recorded story` };
    const story = sel[0].parentElement;
    if (!story || !story.matches(STORY) || story.firstElementChild !== sel[0]) {
      if (sel[0].closest(EVENT)) return { error: 'A line inside a story is selected – select the story itself' };
      return { error: 'A section header is selected – select the recorded story' };
    }
    const seg = story.closest(SEGMENT);
    if (!seg) return { error: '⚠ Couldn\'t tell which section this story is in – nothing changed' };
    const title = storyTitle(story);
    if (!title) return { error: '⚠ Couldn\'t read the story\'s title – nothing changed' };
    if (!isVirtual(seg)) return { error: '⚠ This story isn\'t in a studio section – it may be part of a real rundown. Nothing changed' };
    if (isLocked(story) || CONFIG.standby.test(title)) return { error: 'That\'s a locked standby story – select the recorded story' };
    const evs = eventsOf(story);
    if (CONFIG.black.test(title) || (evs.length && evs.every((e) => CONFIG.black.test(eventTitle(e))))) {
      return { error: 'That\'s a 1sBLACK – select the recorded story' };
    }
    const live = evs.filter((e) => /^(current|next)$/i.test(e.dataset.galleryState || ''));
    if (live.length) return { error: `⚠ This story is ${live[0].dataset.galleryState === 'current' ? 'on air' : 'up next'} in the gallery – nothing changed` };
    // In a narrow gallery the tags collapse into colour dots with no names. Then the location comes from
    // the story's Script card on the storyboard instead (it's the same item, so it carries the same tags).
    const collapsed = !!story.firstElementChild.querySelector('[class*="promoted-tags__Box"][data-collapsed="true"]');
    const locs = locationsOf(tagsOf(story.firstElementChild));
    if (!locs.length && collapsed) return { story, segId: seg.dataset.segmentId, title, location: null };
    if (!locs.length) return { error: `⚠ This story has no location tag (${CONFIG.locations.join(', ')}) – nothing changed` };
    if (locs.length > 1) return { error: `⚠ This story has more than one location tag (${locs.join(', ')}) – nothing changed` };
    return { story, segId: seg.dataset.segmentId, title, location: locs[0] };
  }

  const segById = (id) => [...document.querySelectorAll(SEGMENT)].find((s) => s.dataset.segmentId === id) || null;
  const titlesIn = (seg) => [...seg.querySelectorAll(STORY)].map(storyTitle);

  function rightClick(el) {
    const r = el.getBoundingClientRect();
    const pos = { clientX: r.left + Math.min(60, r.width / 2), clientY: r.top + r.height / 2 };
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'contextmenu']) {
      const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, button: 2, buttons: 2, pointerType: 'mouse', ...pos }));
    }
  }
  function click(el) {
    const r = el.getBoundingClientRect();
    const pos = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const type of ['pointerover', 'pointerenter', 'mouseover', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      el.dispatchEvent(new Ctor(type, { bubbles: !/enter/.test(type), cancelable: true, button: 0, pointerType: 'mouse', ...pos }));
    }
  }
  function closeMenus() {
    (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
  }
  const removeItems = () => [...document.querySelectorAll('[role="menuitem"], [class*="menu__StyledMenuItem"]')]
    .filter((e) => visible(e) && norm(e.textContent) === CONFIG.removeLabel);

  // Removes the story from its virtual section, after checking nothing changed while the storyboard worked
  async function removeFromGallery(was) {
    const now_ = selectedStory();
    if (now_.error) { toast(`Cards moved, but the gallery changed: ${now_.error}\nRemove the story yourself`); return false; }
    if (now_.story !== was.story || now_.title !== was.title || now_.segId !== was.segId) {
      toast('Cards moved, but the gallery selection changed – remove the story yourself'); return false;
    }
    const seg = segById(was.segId);
    const before = titlesIn(seg);
    if (before.filter((t) => t === was.title).length !== 1) {
      toast(`⚠ Cards moved, but "${was.title}" appears more than once in this section – remove it yourself`); return false;
    }
    checkCancel();
    rightClick(was.story.firstElementChild);
    const items = await waitFor(() => { const m = removeItems(); return m.length ? m : null; }, 2000);
    if (!items || items.length !== 1) { closeMenus(); toast('Cards moved, but "Remove from Rundown" wasn\'t found – remove the story yourself'); return false; }
    checkCancel();   // last chance
    click(items[0]);
    const gone = await waitFor(() => {
      const s = segById(was.segId);
      if (!s) return false;
      const after = titlesIn(s);
      return !after.includes(was.title) && after.length === before.length - 1 ? true : false;
    }, 3000);
    if (!gone) { closeMenus(); toast('⚠ Cards moved, but the story didn\'t leave the gallery – check it'); return false; }
    return true;
  }

  // =====================================================================
  // Talking between windows
  // =====================================================================
  // Both windows are on the same nxt site, so a BroadcastChannel reaches the other window's copy of this script.
  //   gallery → all:   { t: 'find', run, title, location }
  //   board → gallery: { t: 'here', run, win }
  //   gallery → board: { t: 'go', run, win, title, location }
  //   board → gallery: { t: 'result', run, ok, error, partial }
  //   either → other:  { t: 'cancel', run }
  const bc = new BroadcastChannel('nxt-studio-record');
  const send = (m) => bc.postMessage({ ...m, from: ME });
  const waiters = new Set();
  const listen = (fn) => { waiters.add(fn); return () => waiters.delete(fn); };
  let boardRun = null;   // the run this window is doing as the storyboard

  bc.onmessage = async ({ data: m }) => {
    if (!m || m.from === ME) return;
    for (const fn of [...waiters]) fn(m);
    if (m.t === 'find' && !busy && hasStory(m.title, m.location)) send({ t: 'here', run: m.run, win: ME });
    if (m.t === 'cancel' && boardRun === m.run && busy) { cancelled = true; status.busy('Cancelling'); }
    if (m.t === 'go' && m.win === ME) {
      if (busy) return send({ t: 'result', run: m.run, error: '⚠ The storyboard window is busy – try again' });
      busy = true; cancelled = false; boardRun = m.run; start = now();
      let res;
      try {
        res = await runBoard(m.title, m.location);
      } catch (err) {
        if (err === CANCELLED) res = { error: 'Cancelled – check the storyboard', cancelled: true };
        else { console.error('[nxt-studio-record]', err); res = { error: 'Something went wrong on the storyboard – check it yourself' }; }
      } finally {
        busy = false; boardRun = null;
      }
      send({ t: 'result', run: m.run, ...res });
      if (res.ok) status.done();
      else { status.release(); toast(res.error); }
    }
  };

  // Gallery side: wait for a message matching fn, or time out
  function await_(fn, ms) {
    return new Promise((resolve) => {
      const stop = listen((m) => { if (fn(m)) { stop(); clearTimeout(t); resolve(m); } });
      const t = setTimeout(() => { stop(); resolve(null); }, ms);
    });
  }

  async function runGallery() {
    if (busy) return;
    start = now();
    const story = selectedStory();   // decided before anything changes
    if (story.error) return toast(story.error);
    busy = true; cancelled = false;
    const run = ME + ':' + Date.now();
    status.busy('Checking storyboard');
    try {
      // 2. Which window has this story's storyboard?
      const here = [];
      const stop = listen((m) => { if (m.t === 'here' && m.run === run) here.push(m.win); });
      send({ t: 'find', run, title: story.title, location: story.location });
      await sleep(CONFIG.findMs);
      stop();
      const wins = [...new Set(here)];
      if (!wins.length) return toast(`Open this story's storyboard in your other window first – nothing changed\n• ${story.title}`);
      if (wins.length > 1) return toast(`⚠ This storyboard is open in ${wins.length} windows – close the extras, nothing changed`);

      // 3–4. Storyboard checks and moves (in the other window)
      const onEsc = () => send({ t: 'cancel', run });
      escHooks.add(onEsc);
      send({ t: 'go', run, win: wins[0], title: story.title, location: story.location });
      const res = await await_((m) => m.t === 'result' && m.run === run, CONFIG.boardRunMs);
      escHooks.delete(onEsc);
      if (!res) return toast('⚠ No answer from the storyboard window – check it. Nothing removed from the gallery');
      if (!res.ok) return toast(res.error + '\nNothing removed from the gallery');
      checkCancel();

      // 5. Gallery removal
      status.busy('Removing from gallery');
      if (!await removeFromGallery(story)) return;   // removeFromGallery explains why
      status.done();
    } catch (err) {
      if (err === CANCELLED) { send({ t: 'cancel', run }); return toast('Cancelled – nothing removed from the gallery. Check the storyboard'); }
      console.error('[nxt-studio-record]', err);
      toast('Something went wrong – check the storyboard and gallery yourself');
    } finally {
      busy = false;
      status.release();
    }
  }

  // ---- Keys ----
  const escHooks = new Set();
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.key !== 'Escape' || !busy) return;
    cancelled = true;
    escHooks.forEach((fn) => fn());
    status.busy('Cancelling');
  }, true);

  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    if (e.code !== CONFIG.key || e.altKey !== CONFIG.alt || e.ctrlKey !== CONFIG.ctrl ||
        e.shiftKey !== CONFIG.shift || e.metaKey !== CONFIG.meta) return;
    if (isTyping(document.activeElement)) return;
    e.preventDefault();
    e.stopPropagation();
    if (isGallery() && isBoard()) return toast('⚠ Gallery and storyboard on one page – use separate windows');
    if (isBoard()) return toast('Press this in the gallery, with the recorded story selected');
    if (!isGallery()) return toast('Press this in the gallery, with the recorded story selected');
    runGallery();
  }, true);

  // ---- Status pill (same look as the other nxt scripts) ----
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

  // ---- Toasts: only when you need to act or something's wrong. Copy button for passing errors on ----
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
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(() => true, fallback);
    return Promise.resolve(fallback());
  }
  function toast(msg) {
    status.release();
    document.querySelectorAll('.nxt-studio-record-toast').forEach((t) => t.remove());
    const d = document.createElement('div');
    d.className = 'nxt-studio-record-toast';
    d.textContent = msg;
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
      e.preventDefault(); e.stopPropagation();
      b.textContent = await copyText(who + msg) ? 'Copied' : 'Copy failed';
    });
    d.appendChild(b);
    d.addEventListener('mouseenter', () => { d.dataset.hover = '1'; });
    d.addEventListener('mouseleave', () => { delete d.dataset.hover; setTimeout(() => { if (!d.dataset.hover) d.remove(); }, 2000); });
    Object.assign(d.style, {
      position: 'fixed', bottom: '20px', left: '50%', transform: 'translateX(-50%)',
      background: '#b45309', color: '#fff', padding: '10px 16px', borderRadius: '6px',
      font: '14px system-ui', whiteSpace: 'pre-line', zIndex: 2147483647, opacity: '0.97',
      boxShadow: '0 4px 16px rgba(0,0,0,.4)', cursor: 'pointer',
    });
    d.addEventListener('click', () => d.remove());
    document.body.appendChild(d);
    setTimeout(() => { if (!d.dataset.hover) d.remove(); }, 20000);
  }
})();
