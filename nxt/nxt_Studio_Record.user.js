// ==UserScript==
// @name         nxt Studio Record
// @namespace    nxt.tools
// @version      2.6
// @updateURL    https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Studio_Record.user.js
// @downloadURL  https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Studio_Record.user.js
// @description  After studio recordings, press Ctrl+Option+R (Ctrl+Alt+R on Windows) in the gallery. For each story in the studio sections it opens the storyboard (Used In), and if the story has a STUDIO OUTPUT clip moves the Script to COMPLETED EDITS and the TX asset to FOR QC APPROVAL, comes back and removes the story from the gallery. Stops on anything odd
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
    locations: ['NET', 'QLD', 'NTT', 'NNSW', 'SNSW', 'WNW', 'VIC', 'TAS', 'SA', 'CNS', 'TSV', 'MAK', 'ROK', 'HBY', 'MCY', 'TWM', 'LGC', 'TAM', 'CHT', 'PMQ', 'TAR', 'NEW', 'CEC', 'ORG', 'WAG', 'GFH', 'CAN', 'WOL', 'MIL', 'BAL', 'BEN', 'SHP', 'ALB', 'TRG', 'LAU', 'HOB', 'MTG', 'RIV', 'RWA', 'SPORT'],
    skipTags: ['SOT'],                  // never moved, never counted
    txTypeTags: ['INTRO', 'STUDIO'],
    scriptIcon: 'lu-text',              // icon by a Script's / TX asset's title on its card    // a TX asset carries one of these; the Script carries none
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
    usedInLabel: 'Used In',
    storyboardIcon: 'nxt-board',
    // Timing
    timeoutMs: 4000,
    boardTimeoutMs: 15000,   // storyboard / gallery can take a while to render
    debug: false,
  };

  // Flow (one press, one window), for each story in the studio sections in turn – all are checked before anything starts:
  //   1. GALLERY: every story in the virtual sections that isn't a standby / 1sBLACK / on air / up next; title + location tag
  //   2. right-click it → Used In → its storyboard (exactly one) opens in this window. Every other waiting story whose
  //      Script is on that storyboard (e.g. the NNSW version of a NEW story) is handled in the same visit.
  //   3. STORYBOARD: no STUDIO OUTPUT clip for the location = not recorded yet → skipped, nothing changes
  //      checks: one Script in READY TO RECORD, one NOT RECORDED TX asset in STUDIO ASSETS, one STUDIO OUTPUT clip,
  //      TX asset not empty and showing that clip, nothing already sitting where the cards are going
  //   4. Script → COMPLETED EDITS, checks it landed; TX asset → FOR QC APPROVAL, checks it landed
  //   5. Back to the gallery (always, even after a problem)
  //   6. only if both moves landed: re-checks the story, selects it on its own, removes it, checks it's gone
  // Anything unexpected → warn and stop, saying what finished. Esc cancels (the gallery is never touched after an Esc).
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
  // Only a board you can actually see counts – a storyboard left open in a background nxt tab stays in the page
  const HIDDEN = '[hidden], [aria-hidden="true"], [inert], [role="tabpanel"][data-state="inactive"]';
  const columns = () => [...document.querySelectorAll('[class*="pipeline__StyledPipeline"][draggable]')].filter((c) => !c.closest(HIDDEN) && visible(c) && getComputedStyle(c).visibility !== 'hidden');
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
  // Scripts and TX assets both show the text icon (lu-text) by their title; clips show a video icon.
  // A clip of the same story can sit in COMPLETED EDITS with the location tag, so it must not count as a Script.
  const cardIcon = (card) => card.querySelector('[class*="header__IconContainer"] svg[data-icon]')?.getAttribute('data-icon') || '';
  const isText = (card) => cardIcon(card) === CONFIG.scriptIcon;
  const isTx = (card) => CONFIG.txTypeTags.some((t) => tagsOf(card).includes(t));
  const scriptsIn = (col, loc) => withLoc(col, loc).filter((c) => isText(c) && !isTx(c));
  const txIn = (col, loc) => withLoc(col, loc).filter((c) => isText(c) && isTx(c));
  // The TX asset's thumbnail shows its clip event: the studio output's name, or "TX Media - Studio" when empty
  const txLabels = (card) => [...card.querySelectorAll('[class*="ThumbnailEventLabel"]')].map((e) => norm(e.textContent));
  const list = (cards) => cards.map((c) => '• ' + titleOf(c).slice(0, 70)).join('\n');

  // Does this storyboard hold the story? (its Script, by exact title, with the location tag)
  function hasStory(title, loc) {
    if (!isBoard()) return false;
    return columns().some((col) => cardsIn(col).some((c) => !skip(c) && isText(c) && !isTx(c) && up(titleOf(c)) === up(title) &&
      (!loc || tagsOf(c).includes(loc))));
  }

  // Gallery couldn't read the location (tags collapsed): take it from the one Script in READY TO RECORD with this title
  function locationFromBoard(title) {
    const col = column(C.scriptFrom);
    if (!col) return { error: `⚠ No single "${C.scriptFrom}" column on this storyboard` };
    const mine = cardsIn(col).filter((c) => !skip(c) && isText(c) && !isTx(c) && up(titleOf(c)) === up(title));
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
    const outputs = withLoc(col.output, loc).filter((c) => !isText(c));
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
    // Not recorded yet = no STUDIO OUTPUT clip for this location. Leave it alone (the gallery skips it).
    const out = column(C.output);
    if (out && hasStory(title, loc) && !withLoc(out, loc).filter((c) => !isText(c)).length) return { notRecorded: true };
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
  const rundowns = () => [...document.querySelectorAll(RUNDOWN)].filter((r) => visible(r) && !r.closest(HIDDEN));
  const isGallery = () => rundowns().some((r) => [...r.querySelectorAll(SEGMENT)].some((s) => /^gallery/.test(s.dataset.segmentId || '')));
  const storyTitle = (story) => norm(story.firstElementChild?.querySelector('[class*="header__StyledTitleContainer"] [class*="title__StyledTextArea"]')?.value);
  const isLocked = (story) => !!story.firstElementChild?.querySelector('[class*="protected-toggle"]');
  const isStandby = (story) => isLocked(story) && CONFIG.standby.test(storyTitle(story));
  const eventsOf = (story) => [...story.querySelectorAll(EVENT)];
  const eventTitle = (ev) => norm(ev.querySelector('[data-column="title"] [class*="title__StyledTextArea"]')?.value);
  const isVirtual = (seg) => [...seg.querySelectorAll(STORY)].some(isStandby);
  const selectedIn = (root) => [...root.querySelectorAll('[data-selected]')].filter((e) => e.dataset.selected !== 'false' && visible(e));

  // One story → { story, segId, title, location } or { error }
  function checkStory(story) {
    const seg = story.closest(SEGMENT);
    if (!seg) return { error: '⚠ Couldn\'t tell which section a story is in – nothing changed' };
    const title = storyTitle(story);
    if (!title) return { error: '⚠ Couldn\'t read a story\'s title – nothing changed' };
    const named = (msg) => ({ error: `${msg}\n• ${title}` });
    if (!isVirtual(seg)) return named('⚠ Not in a studio section – it may be part of a real rundown. Nothing changed');
    if (isLocked(story) || CONFIG.standby.test(title)) return named('⚠ That\'s a locked standby story – nothing changed');
    const evs = eventsOf(story);
    if (CONFIG.black.test(title) || (evs.length && evs.every((e) => CONFIG.black.test(eventTitle(e))))) {
      return named('⚠ That\'s a 1sBLACK – nothing changed');
    }
    const live = evs.filter((e) => /^(current|next)$/i.test(e.dataset.galleryState || ''));
    if (live.length) return named(`⚠ ${live[0].dataset.galleryState === 'current' ? 'On air' : 'Up next'} in the gallery – nothing changed`);
    if (titlesIn(seg).filter((t) => t === title).length !== 1) return named('⚠ This title appears more than once in its section – nothing changed');
    // In a narrow gallery the tags collapse into colour dots with no names. Then the location comes from
    // the story's Script card on the storyboard instead (it's the same item, so it carries the same tags).
    const collapsed = !!story.firstElementChild.querySelector('[class*="promoted-tags__Box"][data-collapsed="true"]');
    const locs = locationsOf(tagsOf(story.firstElementChild));
    if (!locs.length && collapsed) return { story, segId: seg.dataset.segmentId, title, location: null };
    if (!locs.length) return named(`⚠ No location tag (${CONFIG.locations.join(', ')}) – nothing changed`);
    if (locs.length > 1) return named(`⚠ More than one location tag (${locs.join(', ')}) – nothing changed`);
    return { story, segId: seg.dataset.segmentId, title, location: locs[0] };
  }

  // Stories on air or up next in the gallery are left alone
  const liveNow = (story) => eventsOf(story).some((e) => /^(current|next)$/i.test(e.dataset.galleryState || ''));

  // Every candidate story in the studio (virtual) sections, all checked before anything happens.
  // Real rundowns pulled into the gallery are never looked at. Whether a story has actually been recorded is
  // decided on its storyboard (a STUDIO OUTPUT clip with its location tag) – the gallery's played/greyed
  // state isn't reliable.
  // → { stories: [...] } or { error }
  function recordedStories() {
    const rds = rundowns();
    if (rds.length !== 1) return { error: rds.length ? '⚠ More than one rundown on screen – nothing changed' : 'No gallery rundown on screen' };
    const stories = [];
    for (const seg of rds[0].querySelectorAll(SEGMENT)) {
      if (!isVirtual(seg)) continue;
      for (const story of seg.querySelectorAll(STORY)) {
        const title = storyTitle(story);
        if (isLocked(story) || CONFIG.standby.test(title) || CONFIG.black.test(title)) continue;
        if (liveNow(story)) continue;
        const st = checkStory(story);
        if (st.error) return st;
        stories.push(st);
      }
    }
    if (!stories.length) return { error: 'No stories in the studio sections besides standbys' };
    // Two of the same story can't be told apart on the storyboard
    const keys = stories.map((st) => up(st.title));
    const dup = keys.find((k, i) => keys.indexOf(k) !== i);
    if (dup) return { error: `⚠ "${dup}" is in the gallery twice – nothing changed` };
    return { stories };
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

  // Removes one story from its virtual section, after checking nothing changed while the storyboard worked.
  // It's selected on its own first, so the menu can only act on this one story.
  async function removeFromGallery(was) {
    const fail = (msg) => { closeMenus(); return { error: `Cards moved, but ${msg} – remove it from the gallery yourself` }; };
    const story = findStory(was);
    if (!story) return fail('the story couldn\'t be found again');
    const st = checkStory(story);
    if (st.error) return fail('the gallery changed: ' + st.error);
    if (st.title !== was.title || st.segId !== was.segId) return fail('the gallery changed');
    const seg = segById(was.segId);
    const before = titlesIn(seg);
    const header = story.firstElementChild;
    checkCancel();
    if (selectedIn(rundowns()[0] || document).length !== 1 || header.dataset.selected === undefined || header.dataset.selected === 'false') {
      click(header);
      const only = await waitFor(() => {
        const sel = selectedIn(rundowns()[0] || document);
        return sel.length === 1 && sel[0] === header;
      }, 1500);
      if (!only) return fail('it couldn\'t be selected on its own');
    }
    checkCancel();
    rightClick(header);
    const items = await waitFor(() => { const m = removeItems(); return m.length ? m : null; }, 2000);
    if (!items || items.length !== 1) return fail('"Remove from Rundown" wasn\'t found');
    if (selectedIn(rundowns()[0] || document).length !== 1) return fail('more than one item became selected');
    checkCancel();   // last chance
    click(items[0]);
    const gone = await waitFor(() => {
      const s2 = segById(was.segId);
      if (!s2) return false;
      const after = titlesIn(s2);
      return !after.includes(was.title) && after.length === before.length - 1;
    }, 3000);
    if (!gone) { closeMenus(); return { error: '⚠ Cards moved, but the story didn\'t leave the gallery – check it' }; }
    return { ok: true };
  }

  // =====================================================================
  // Opening the storyboard from the gallery (same approach as nxt Storyboard Hotkey)
  // =====================================================================
  // Right-click the story → "Used In" → its submenu lists where the story is used; the one entry with the
  // storyboard icon opens it in this window. Then, after the storyboard part, Back returns to the gallery.

  // While running, swallow real mouse movement – hovering a menu steals focus from "Used In"
  ['pointermove', 'pointerover', 'pointerout', 'pointerenter', 'pointerleave',
   'mousemove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave']
    .forEach((t) => window.addEventListener(t, (e) => { if (busy && e.isTrusted) e.stopImmediatePropagation(); }, true));

  function watchAdded() {
    const added = [];
    const mo = new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) added.push(n);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return { added, stop: () => mo.disconnect() };
  }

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
  function hover(el) {
    const r = el.getBoundingClientRect();
    const pos = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const type of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']) {
      const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      el.dispatchEvent(new Ctor(type, { bubbles: !/enter/.test(type), cancelable: true, pointerType: 'mouse', ...pos }));
    }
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
      (el) => press(el, 'ArrowRight'),
      async (el) => { hover(el); await frame(); },
      (el) => press(el, 'ArrowRight'),
      async (el) => { hover(el); click(el); await frame(); },
    ];
    for (let i = 0; i < 5; i++) {
      if (!usedIn.isConnected) usedIn = findUsedIn([document.body]);
      if (!usedIn) return null;
      await methods[i % methods.length](usedIn);
      if (await waitFor(() => submenuStarted(w.added, usedIn), 800)) return usedIn;
    }
    return null;
  }
  const iconName = (el) => el.querySelector('[data-icon]')?.getAttribute('data-icon') || null;

  // Finds the story again (the gallery re-draws after going to the storyboard and back)
  function findStory(was) {
    const seg = segById(was.segId);
    if (!seg) return null;
    const m = [...seg.querySelectorAll(STORY)].filter((st) => storyTitle(st) === was.title);
    return m.length === 1 ? m[0] : null;
  }

  // Gallery → this story's storyboard, in this window. → { ok } or { error }
  async function openStoryboard(was) {
    const story = findStory(was);
    if (!story) return { error: '⚠ Couldn\'t find the story in the gallery again' };
    const w1 = watchAdded();
    rightClick(story.firstElementChild);
    let usedIn = await waitFor(() => findUsedIn(w1.added));
    w1.stop();
    if (!usedIn) { closeMenus(); return { error: 'No "Used In" in the story\'s menu' }; }
    const w2 = watchAdded();
    usedIn = await openUsedIn(usedIn, w2);
    if (!usedIn) { w2.stop(); closeMenus(); return { error: '"Used In" list didn\'t open – try again' }; }
    let last = '', stable = 0;
    const entries = await waitFor(() => {
      const e = findEntries(w2.added, usedIn);
      if (!e.length) return null;
      const k = e.map((x) => iconName(x) + ':' + norm(x.textContent)).join('|');
      stable = k === last ? stable + 1 : 0;
      last = k;
      return stable >= 3 ? e : null;
    });
    w2.stop();
    if (!entries) { closeMenus(); return { error: '"Used In" list didn\'t open – try again' }; }
    const boards = entries.filter((x) => iconName(x) === CONFIG.storyboardIcon);
    if (!boards.length) { closeMenus(); return { error: '⚠ This story isn\'t on a storyboard' }; }
    if (boards.length > 1) {
      closeMenus();
      return { error: `⚠ ${boards.length} storyboards use this story:\n` + boards.map((b) => '• ' + norm(b.textContent)).join('\n') };
    }
    checkCancel();
    const before = location.href;
    await press(boards[0], 'Enter');
    if (!await waitFor(() => location.href !== before, 3000)) { closeMenus(); return { error: 'Storyboard didn\'t open – try again' }; }
    // Wait for its columns to render with this story's Script on it (an older board may still be on screen briefly)
    if (!await waitFor(() => Object.values(C).every((name) => columnsNamed(name).length) && hasStory(was.title, was.location), CONFIG.boardTimeoutMs)) {
      return { error: '⚠ The storyboard didn\'t finish loading, is missing a column, or doesn\'t hold this story\'s Script' };
    }
    await sleep(300);   // let the cards settle
    return { ok: true };
  }

  // Storyboard → back to the gallery we started on
  async function backToGallery(galleryUrl) {
    if (location.href !== galleryUrl) history.back();
    const ok = await waitFor(() => location.href === galleryUrl && isGallery(), CONFIG.boardTimeoutMs);
    if (ok) await sleep(300);
    return !!ok;
  }

  // =====================================================================
  // The run
  // =====================================================================
  // One storyboard visit: open it from `first`, then handle every waiting story whose Script is on this board
  // (stories with different location tags often share a storyboard). Back to the gallery, then remove the ones
  // whose cards both landed. → { handled: [stories], done: [titles], error? }
  async function doBoard(first, waiting, galleryUrl) {
    const handled = [], moved = [], skipped = [];
    status.busy('Opening storyboard');
    const opened = await openStoryboard(first);
    if (opened.error) return { handled, done: [], skipped, error: opened.error, at: first };
    let error = null, at = null;
    try {
      // Which of the waiting stories are on this storyboard? The one we opened it from must be.
      const here = waiting.filter((st) => hasStory(st.title, st.location));
      if (!here.includes(first)) { error = '⚠ The story\'s Script isn\'t in this storyboard'; at = first; }
      for (const st of error ? [] : here) {
        status.busy(`Moving cards${here.length > 1 ? ` (${handled.length + 1}/${here.length})` : ''}`);
        const res = await runBoard(st.title, st.location);
        if (res.error) { error = res.error + '\nNot removed from the gallery'; at = st; break; }
        handled.push(st);
        if (res.notRecorded) skipped.push(st.title); else moved.push(st);
      }
    } finally {
      // Always go back to the gallery, even after a problem or Esc, so you're left where you started
      cancelled = false;
      status.busy('Back to gallery');
      if (!await backToGallery(galleryUrl)) {
        return { handled, done: [], skipped, at, error: (error ? error + '\n' : '') + '⚠ Couldn\'t get back to the gallery – nothing removed from it' +
          (moved.length ? '\nCards moved for:\n' + moved.map((st) => '• ' + st.title).join('\n') : '') };
      }
    }
    // Remove the ones whose cards landed, even if a later story on this board stopped the run
    const done = [];
    for (const st of moved) {
      checkCancel();
      status.busy('Removing from gallery');
      const r = await removeFromGallery(st);
      if (r.error) return { handled, done, skipped, error: r.error, at: st };
      done.push(st.title);
    }
    return { handled, done, skipped, error, at };
  }

  async function runGallery() {
    if (busy) return;
    start = now();
    const picked = recordedStories();   // all checked before anything changes
    if (picked.error) return toast(picked.error);
    const stories = picked.stories;
    const galleryUrl = location.href;
    busy = true; cancelled = false;
    const done = [], skipped = [];
    let waiting = stories.slice();
    // Says where it stopped, what finished and what wasn't started
    const report = (why, at) => {
      const rest = waiting.filter((st) => st !== at);
      const lines = [];
      if (at) lines.push(`Stopped at: ${at.title}`);
      lines.push(why);
      if (done.length) lines.push('Finished:\n' + done.map((t) => '• ' + t).join('\n'));
      if (skipped.length) lines.push('Skipped, no studio output yet:\n' + skipped.map((t) => '• ' + t).join('\n'));
      if (rest.length) lines.push('Not started:\n' + rest.map((st) => '• ' + st.title).join('\n'));
      toast(lines.join('\n'));
    };
    try {
      while (waiting.length) {
        const res = await doBoard(waiting[0], waiting, galleryUrl);
        done.push(...res.done);
        skipped.push(...(res.skipped || []));
        waiting = waiting.filter((st) => !res.handled.includes(st));
        if (res.error) return report(res.error, res.at);
      }
      // Skipped stories (no STUDIO OUTPUT clip yet) get a small amber note on the pill, not a toast
      // Finished: a green ✓ with how many were done (3 s). Skips turn it into an amber ! that lists them (7 s).
      const count = done.length ? `${done.length} done` : '';
      if (skipped.length) status.warn((count ? count + '\n' : '') + 'Skipped, no studio output yet:\n' + skipped.map((t) => '• ' + t).join('\n'), 7000);
      else status.done(count || 'Nothing recorded yet', 3000);
    } catch (err) {
      if (err === CANCELLED) return report('Cancelled with Esc');
      console.error('[nxt-studio-record]', err);
      toast('Something went wrong – check the storyboard and gallery yourself');
    } finally {
      busy = false;
      status.release();
    }
  }

  // ---- Keys ----
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.key !== 'Escape' || !busy) return;
    cancelled = true;
    status.busy('Cancelling');
  }, true);

  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    if (e.code !== CONFIG.key || e.altKey !== CONFIG.alt || e.ctrlKey !== CONFIG.ctrl ||
        e.shiftKey !== CONFIG.shift || e.metaKey !== CONFIG.meta) return;
    if (isTyping(document.activeElement)) return;
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    if (!isGallery()) return toast(rundowns().length ? '⚠ This rundown isn\'t a gallery – press this in the studio gallery' : 'Press this in the gallery');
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
      // The pill's base style is shared with the other nxt scripts (whichever loads first adds it), so the
      // amber warning style is added separately
      if (!document.getElementById('nxt-studio-record-css')) {
        const css = document.createElement('style');
        css.id = 'nxt-studio-record-css';
        css.textContent = `.nxt-hotkey-status.warn i { color: #fbbf24; }
          .nxt-hotkey-status.warn i::before { content: '!'; }
          .nxt-hotkey-status.warn span { white-space: pre-line; font-weight: 500; font-size: 14px; }`;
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
      e.classList.toggle('done', !!done);
      e.classList.toggle('warn', done === 'warn');
      e.lastChild.textContent = text || '';
      e.lastChild.style.display = text ? '' : 'none';
      e.style.opacity = '1';
    };
    const hide = () => { if (el) { el.style.opacity = '0'; hideTimer = setTimeout(() => el && el.remove(), 400); } };
    return {
      busy(text) { finished = false; show(text, false); },
      done(text, ms = 1500) { finished = true; show(text, true); hideTimer = setTimeout(hide, ms); },
      warn(text, ms = 6000) { finished = true; show(text, 'warn'); hideTimer = setTimeout(hide, ms); },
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
