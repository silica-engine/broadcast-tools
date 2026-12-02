// ==UserScript==
// @name         nxt Caption Hotkey
// @namespace    nxt.tools
// @version      2.14
// @updateURL    https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Caption_Hotkey.user.js
// @downloadURL  https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Caption_Hotkey.user.js
// @description  In the media editor, press Option+C (Alt+C on Windows) to generate subtitles (add Shift to refresh the media first), then fix known transcription mistakes
// @match        *://nxt.winnetwork.local/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ---- Corrections ----
  // Wrong → right. Whole words only, any case. Phrases work too and can span a line break.
  // Tip: when you fix a word by hand in a subtitle, the script offers a ready-to-paste line for this list.
  const CORRECTIONS = {
    'Balesdorf': 'Beyersdorf',
    'Beyesdorff': 'Beyersdorf',
    'Woi Woi': 'Woy Woy',
    'Woiwoi': 'Woy Woy',
    'the entrance': 'The Entrance',
    'Musselbrook': 'Muswellbrook',
    'Walcott': 'Walcha',
    'Wee War': 'Wee Waa',
    'Willembaugh': 'Murwillumbah',
    'Lehani Zorik': 'Leihani Zoric',
    'Womberul': 'Wamberal',
    'Womberal': 'Wamberal',
    'Elmira': 'Ulmarra',
    'Kashiwa Resort': 'Kashiwa Reysol',
    'Belamble': 'Bilambil',
    'Beersdorf': 'Beyersdorf',
    'Baezdorff': 'Beyersdorf',
    'Almara': 'Ulmarra',
    'Lahani Zorik': 'Leihani Zoric',
    'Lauren Kemp': 'Lauren Kempe',
    'Liesl Tesh': 'Liesl Tesch',
    'Jason Sanger': 'Jason Sangha',
    'Reisoul': 'Reysol',
    "Tweethead's": 'Tweed Heads',
    'Tweethead’s': 'Tweed Heads',   // curly-apostrophe version
    'Racer Lille': 'Rayssa Leal',
    'Tweet heads': 'Tweed Heads',
    'P &G Chiefs': 'PNG Chiefs',
    'P&G Chiefs': 'PNG Chiefs',    // other ways the & may be spaced
    'P & G Chiefs': 'PNG Chiefs',
    'Etalong': 'Ettalong',
    'Izzy Neal': 'Izzy Neale',
    "Wool's End": 'Wallsend',
    'Wool’s End': 'Wallsend',   // curly-apostrophe version
    'Merriwaar': 'Merriwa',
    'Merriwar': 'Merriwa',
    'Warhope': 'Wauchope',
    'Foster -Toncurry': 'Forster-Tuncurry',
    'Foster-Toncurry': 'Forster-Tuncurry',     // other ways the hyphen may be spaced
    'Foster - Toncurry': 'Forster-Tuncurry',
    'Kurindi': 'Quirindi',
    'Wolka': 'Walcha',
    'more Woollombahs': "Murwillumbah's",
    'more Woollombah': 'Murwillumbah',
    'Maury': 'Moree',
    'Peter Mailer': 'Peter Mailler',
    'Liz Morse': "Lismore's",
    'sector and overhaul': 'set for an overhaul',
    'McLean': 'Maclean',
    'Safin': 'Saffin',
    'Ballingarry': 'Ballangarry',
    'Susan Genvey': 'Susan Jenvey',
    'for Sport Dash': 'for Sport, Tash',
    'for Sport, Dash': 'for Sport, Tash',
    'Curry Curry': 'Kurri Kurri',
    'Wombrol': 'Wamberal',      // Wombrol's → Wamberal's too
    'Tenworth': 'Tamworth',
    'Kalen': 'Kalyn',
    "McDougal's Hill": 'McDougalls Hill',
    'McDougal’s Hill': 'McDougalls Hill',   // curly-apostrophe version
    'King Cumber': 'Kincumber',
    'brake indenter': 'break and enter',
    'eastern nor easterly': "east to nor'easterly",
    'eastern or easterly': "east to nor'easterly",
    'Sam Borton': 'Sam Boughton',
    'Gaira': 'Guyra',
    'Armadale': 'Armidale',
    'Orialda': 'Warialda',
    'Bayesdorff': 'Beyersdorf',
    'Bayesdorf': 'Beyersdorf',
    'Baezdorf': 'Beyersdorf',
    'Beyesdorf': 'Beyersdorf',   // extra spellings
    'Beersdorff': 'Beyersdorf',
    'Balesdorff': 'Beyersdorf',
    'Bayersdorf': 'Beyersdorf',
    'Bayersdorff': 'Beyersdorf',
    'Beyersdorff': 'Beyersdorf',
    'Byersdorf': 'Beyersdorf',
    'Byersdorff': 'Beyersdorf',
    'Biersdorf': 'Beyersdorf',
    'Biersdorff': 'Beyersdorf',
    'Bairsdorf': 'Beyersdorf',
    'Bairsdorff': 'Beyersdorf',
    'Baesdorf': 'Beyersdorf',
    'Baesdorff': 'Beyersdorf',
    'Baysdorf': 'Beyersdorf',
    'Baysdorff': 'Beyersdorf',
    'Beyesdorph': 'Beyersdorf',
    'Bayesdorph': 'Beyersdorf',
    'Beersdorph': 'Beyersdorf',
    'Copse Harbour': 'Coffs Harbour',
    'Tari': 'Taree',
    'Head and Greet a': 'Heddon Greta',
    'Head & Greet a': 'Heddon Greta',
    'Head and Greeters': 'Heddon Greta',
    'Head & Greeters': 'Heddon Greta',
    'Head and Greta': 'Heddon Greta',
    'Head & Greta': 'Heddon Greta',
    'Headon Greta': 'Heddon Greta',
    'Hedden Greta': 'Heddon Greta',
    'Heddon Gretta': 'Heddon Greta',
    "night's home turf": 'Knights home turf',
    'night’s home turf': 'Knights home turf',   // curly-apostrophe version
    "Knight's home turf": 'Knights home turf',
    'Knight’s home turf': 'Knights home turf',
    'Lizero': 'Lisarow',
    'Lisero': 'Lisarow',
    'Lizarow': 'Lisarow',
    'Lizerow': 'Lisarow',
    'Tumbyumby': 'Tumbi Umbi',
    'Tumby Umby': 'Tumbi Umbi',
    'Tumbi Umby': 'Tumbi Umbi',
    'Tumby Umbi': 'Tumbi Umbi',
    'Tumbiumbi': 'Tumbi Umbi',
    'Tumbyumbi': 'Tumbi Umbi',
    'Bulladila': 'Bulahdelah',
    'Bula Dila': 'Bulahdelah',
    'Bulla Dila': 'Bulahdelah',
    'Buladila': 'Bulahdelah',
    'Bulladela': 'Bulahdelah',
    'Buladela': 'Bulahdelah',
    'Bulladelah': 'Bulahdelah',
    'Bulahdela': 'Bulahdelah',
    'Bula Della': 'Bulahdelah',
    'Bulladilla': 'Bulahdelah',
    'an Embaka': 'a Nambucca',
    'an Embucca': 'a Nambucca',
    'Nambaka': 'Nambucca',
    'Nambuka': 'Nambucca',
    'Wyndale': 'Windale',
    'Corindai': 'Quirindi',   // not Corindi – that's a real place
    'McDonnell Jones': 'McDonald Jones',
    'McDonell Jones': 'McDonald Jones',
    'McDonnel Jones': 'McDonald Jones',
    'MacDonnell Jones': 'McDonald Jones',
    'MacDonald Jones': 'McDonald Jones',
    'Mac Donald Jones': 'McDonald Jones',
    "McDonald's Jones": 'McDonald Jones',
    'McDonald’s Jones': 'McDonald Jones',   // curly-apostrophe version
    'McDonalds Jones': 'McDonald Jones',
    'McConnell Jones': 'McDonald Jones',
    'Meriwether': 'Merewether',
    'Merriwether': 'Merewether',
    'Meriwhether': 'Merewether',
    'Merriweather': 'Merewether',
    'Walzan': 'Wallsend',
    'Wolzand': 'Wallsend',
    'Wolzan': 'Wallsend',
    'Walzand': 'Wallsend',
    'Wallzend': 'Wallsend',
    'Bektiv': 'Bective',
    'Bectiv': 'Bective',
    'Bektive': 'Bective',
    'Sleepies': "Sleapy's",
    'Sleepys': "Sleapy's",
    "Sleepy's": "Sleapy's",
    'Sleepy’s': "Sleapy's",   // curly-apostrophe version
    'Sleapys': "Sleapy's",
    'Barbe Beach': 'Bar Beach',
    'Barbeach': 'Bar Beach',
    'Barb Beach': 'Bar Beach',
    'Barbie Beach': 'Bar Beach',
    'Gloucester and Foster': 'Gloucester and Forster',
    'Foster and Gloucester': 'Forster and Gloucester',
    'Tash. Tash.': 'Tash.',   // doubled name – keeps one
    'Tash? Tash?': 'Tash',
    'Tash, Tash': 'Tash',
    'concerns amounting': 'concerns are mounting',
    'Southwest Rocks': 'South West Rocks',
    'South-West Rocks': 'South West Rocks',
    'Korindai': 'Quirindi',
    'Kurindai': 'Quirindi',
    'Vasil Kobe': 'Vissel Kobe',
    'Vassel Kobe': 'Vissel Kobe',
    'Vessel Kobe': 'Vissel Kobe',
    'Vissal Kobe': 'Vissel Kobe',
    'Tugra': 'Tuggerah',
    'Tuggra': 'Tuggerah',
    'Tuggera': 'Tuggerah',
    'Tugera': 'Tuggerah',
    'Tugerah': 'Tuggerah',
    'Tuggarah': 'Tuggerah',
    'Maclay Valley': 'Macleay Valley',
    'McLay Valley': 'Macleay Valley',
    'Macklay Valley': 'Macleay Valley',
    'McLeay Valley': 'Macleay Valley',
    'Maclay River': 'Macleay River',
    'McLeay River': 'Macleay River',
    "Ty's Hill": 'Tighes Hill',
    'Ty’s Hill': 'Tighes Hill',   // curly-apostrophe version
    'Tys Hill': 'Tighes Hill',
    'Tyes Hill': 'Tighes Hill',
    "Tighe's Hill": 'Tighes Hill',
    'Tighe’s Hill': 'Tighes Hill',
    'Urala': 'Uralla',
    'Urrala': 'Uralla',
    'Ulstonville': 'Alstonville',
    'Allstonville': 'Alstonville',
    'Olstonville': 'Alstonville',
    'Wangee Wangee': 'Wangi Wangi',
    'Wangie Wangie': 'Wangi Wangi',
    'Wangy Wangy': 'Wangi Wangi',
    'Wongee Wongee': 'Wangi Wangi',
    'Danoon': 'Dunoon',      // Danoon Road → Dunoon Road
    'Timbamburai': 'Timbumburi',
    'Timbumburai': 'Timbumburi',
    'Timbamburi': 'Timbumburi',
    'Evanshead': 'Evans Head',
    "Evan's Head": 'Evans Head',
    'Evan’s Head': 'Evans Head',   // curly-apostrophe version
    "Tweedhead's": 'Tweed Heads',
    'Tweedhead’s': 'Tweed Heads',   // curly-apostrophe version
    'Tweedheads': 'Tweed Heads',
    'Tweedhead': 'Tweed Heads',
    "Tweed Head's": 'Tweed Heads',
    'Tweed Head’s': 'Tweed Heads',
    'nought seas': 'knot seas',
    'naught seas': 'knot seas',
    'Norahead': 'Norah Head',
    'Nora Head': 'Norah Head',
    'Norra Head': 'Norah Head',
    'Narrabriers': "Narrabri's",
    "Narrabrier's": "Narrabri's",
    'Narrabrier’s': "Narrabri's",
    'Narrabrier': 'Narrabri',
    "crew's Ryan": 'Cruz Ryan',
    'crew’s Ryan': 'Cruz Ryan',   // curly-apostrophe version
    'crews Ryan': 'Cruz Ryan',
    'Bajostorff': 'Beyersdorf',
    'Bajostorf': 'Beyersdorf',
    'Bajosdorff': 'Beyersdorf',
    'Bajosdorf': 'Beyersdorf',
    'Bagasdorff': 'Beyersdorf',
    'Bagasdorf': 'Beyersdorf',
    'Bagersdorff': 'Beyersdorf',
    'Bagersdorf': 'Beyersdorf',
    'Bajersdorff': 'Beyersdorf',
    'Bajersdorf': 'Beyersdorf',
    'Morgan Siblik': 'Morgan Cibilic',
    'Morgan Sibilic': 'Morgan Cibilic',
    'Morgan Sibilik': 'Morgan Cibilic',
    'Morgan Ciblik': 'Morgan Cibilic',
    'Morgan Cibilik': 'Morgan Cibilic',
    'Lauriton': 'Laurieton',
    'Lauraton': 'Laurieton',
    'Lorieton': 'Laurieton',
    'Lauretton': 'Laurieton',
    'Yamina': 'Umina',
    'Eumina': 'Umina',
    'Youmina': 'Umina',
    'Summersby': 'Somersby',
    'Carriong': 'Kariong',
    'Carryong': 'Kariong',
    'Gula Deela': 'Bulahdelah',
    'Gula Dela': 'Bulahdelah',
    'Bula Deela': 'Bulahdelah',
    'Bulla Deela': 'Bulahdelah',
    'Cassadaly': 'Cassar-Daley',
    'Cassadaley': 'Cassar-Daley',
    'Cassa Daly': 'Cassar-Daley',
    'Cassar Daly': 'Cassar-Daley',
    'Cassar-Daly': 'Cassar-Daley',
    'Cassar Daley': 'Cassar-Daley',
    'a Voka': 'Avoca',
    'Avoka': 'Avoca',
    'Kiva Bray': 'Caoimhe Bray',
    'Keeva Bray': 'Caoimhe Bray',
    'Chad Reid': 'Chad Reed',
    'Mawoomba': 'Murwillumbah',
    'Mawoombah': 'Murwillumbah',
    'Leesmoor': 'Lismore',
    'Leesmore': 'Lismore',
    'Lees Moor': 'Lismore',
    'Lismoor': 'Lismore',
    'Gusford': 'Gosford',
    'Tash? …': 'Tash',
    'Tash?…': 'Tash',
    'Tash? ...': 'Tash',
    'Tash?...': 'Tash',
    'Armandale': 'Armidale',
    'Armindale': 'Armidale',
    'Visele Kobe': 'Vissel Kobe',
    'Vissele Kobe': 'Vissel Kobe',
    'Visel Kobe': 'Vissel Kobe',
    'Walsand': 'Wallsend',
    'Walls End': 'Wallsend',
    'Wolse End': 'Wallsend',
    "Wall's End": 'Wallsend',
    'Wall’s End': 'Wallsend',   // curly-apostrophe version
    'Wolsend': 'Wallsend',
    'Walsend': 'Wallsend',
    'Nambucca Head': 'Nambucca Heads',   // won't touch "Nambucca Heads"
    'War Hope': 'Wauchope',
    'Adam Morrie': 'Adam Murray',
    'Adam Morey': 'Adam Murray',
    'Adam Murry': 'Adam Murray',
    'Adam Murrie': 'Adam Murray',
    'Adam Moray': 'Adam Murray',
  };

  // ---- Settings ----
  const CONFIG = {
    key: 'KeyC',
    alt: true, ctrl: false, meta: false,  // alt = Option on Mac
    // Refresh media (Edit Media → Exit to Media) before creating subtitles?
    // Adding Shift to the hotkey does the opposite of this for that press.
    refreshMedia: false,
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
    fixKey: 'KeyF',        // Option+F: run the corrections again on the subtitles that are open
    subtitlesWaitMs: 15000,  // after Create Subtitles, how long to wait for the lines to appear
    suggestFixes: true,    // offer a CORRECTIONS line when you fix a word by hand
    highlightFixes: true,  // outline auto-corrected lines in amber until you click into them
    reportMs: 8000,        // how long a warning with several lines stays up
    autoPlay: true,        // press Play once captions are created (Option+F doesn't)
    debug: false,
  };

  // Flow: TRANSCRIBE tab → [optional: Edit Media → (edit view opens) → Exit to Media → TRANSCRIBE tab
  //       → wait for re-transcription to finish] → CC button → [set style by title, e.g. RVO → Journalist Speaking]
  //       → "Create Subtitles" / "Overwrite Subtitles" in the dialog
  //       (nxt switches to the SUBTITLES tab by itself – clicking it again would collapse the panel)
  //
  //   → wait for the subtitle lines → apply CORRECTIONS
  //
  //   Option+C        → refreshMedia setting as above
  //   Shift+Option+C  → the other way round
  //   Option+F        → apply CORRECTIONS only
  //   Option+C again while it waits for re-transcription → skip the wait, press CC now

  // Messages: toasts only when you need to act or something went wrong.
  // Progress and "done" use a small status pill (bottom-right): a pulsing dot while the script
  // has control, then a brief ✓ when control is back with you.

  const now = () => performance.now();
  let start = 0;
  const log = (...a) => CONFIG.debug && console.log(`[nxt-caption +${Math.round(now() - start)}ms]`, ...a);
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const settle = () => sleep(CONFIG.stepDelayMs);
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
    const r = el.getBoundingClientRect();
    const pos = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const type of types) {
      const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, view: window, button, buttons: 0, ...pos }));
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
    const option = await waitFor(() => [...document.querySelectorAll('[role="option"], [id*="-option-"]')]
      .find((o) => visible(o) && norm(o.textContent) === name));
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

  // ---- Corrections ----
  const grid = () => document.querySelector('[role="grid"][aria-label="Subtitles"]');
  const lines = () => { const g = grid(); return g ? [...g.querySelectorAll('textarea[placeholder="Content"]')] : []; };
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Whole-word, case-insensitive; spaces in a phrase match any whitespace (incl. a line break)
  const RULES = Object.entries(CORRECTIONS).map(([wrong, right]) => ({
    wrong, right,
    re: new RegExp(`(?<![\\p{L}\\p{N}])${norm(wrong).split(' ').map(escapeRe).join('\\s+')}(?![\\p{L}\\p{N}])`, 'giu'),
  }));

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
        return replaceKeepingBreaks(m, r.right);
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
    try {
      if (!lines().length) return toast('Open the SUBTITLES tab first', true);
      status.busy('Correcting');
      const res = await applyCorrections();
      focusPlayer();
      status.done(fixedLabel(res));
    } catch (err) {
      console.error('[nxt-caption]', err);
      toast('Something went wrong – check the subtitles yourself', true);
    } finally {
      busy = false;
      status.release();
    }
  }

  // ---- Suggesting new corrections ----
  // When you change a few words in a subtitle by hand, offer the CORRECTIONS line for it.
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
    const line = `    '${d.wrong.replace(/'/g, "\\'")}': '${d.right.replace(/'/g, "\\'")}',`;
    console.log('[nxt-caption] Suggested correction – add to CORRECTIONS:\n' + line);
    toast(`Add to CORRECTIONS?  ${d.wrong} → ${d.right}\nClick to copy the line`, false, () => {
      navigator.clipboard.writeText(line).then(() => status.done('Copied'),
        () => toast('Couldn\'t copy – the line is in the console', true));
    }, 8000);
  }, true);

  async function createCaptions(refresh) {
    if (busy) return;
    start = now();
    busy = true;
    try {
      notes = [];
      if (!findTab(CONFIG.transcribeTab)) return toast('Open a clip in the full editor first', true);
      status.busy(refresh ? 'Refreshing media' : 'Creating captions');

      if (!await openTranscribe()) return;

      log(refresh ? 'Refreshing media first' : 'Skipping media refresh');
      if (refresh && !await refreshMedia()) return;

      status.busy('Creating captions');
      if (!await step('the CC (Create Subtitles) button', findCCButton)) return;
      // Wait for the dialog, set the style if a rule matches, then confirm
      if (!await waitFor(() => findDialogButtonAny(CONFIG.createLabels))) return toast('Create Subtitles dialog didn\'t open', true);
      await settle();
      if (!await applyStyle()) return;
      if (!await step('"Create/Overwrite Subtitles" in the dialog', () => findDialogButtonAny(CONFIG.createLabels))) return;

      let res = null;
      if (RULES.length) {
        status.busy('Waiting for subtitles');
        if (await waitForSubtitles()) res = await applyCorrections();
        else notes.push('Subtitles didn\'t appear in time – press Option+F to correct them once they do');
      }
      focusPlayer();
      if (CONFIG.autoPlay) await playMedia();
      log('Done');
      if (notes.length) toast(notes.join('\n'), true, null, CONFIG.reportMs);
      status.done(fixedLabel(res));
    } catch (err) {
      console.error('[nxt-caption]', err);
      toast('Something went wrong – check the dialog and subtitles yourself', true);
    } finally {
      busy = false;
      status.release();
    }
  }

  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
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

  function toast(msg, warn = false, onClick = null, ms = 0) {
    status.release();
    document.querySelectorAll('.nxt-caption-toast').forEach((t) => t.remove());
    const d = document.createElement('div');
    d.className = 'nxt-caption-toast';
    d.textContent = msg;
    Object.assign(d.style, {
      position: 'fixed', bottom: '20px', left: '50%', transform: 'translateX(-50%)',
      background: warn ? '#b45309' : '#222', color: '#fff', padding: '10px 16px',
      borderRadius: '6px', font: '14px system-ui', whiteSpace: 'pre-line',
      zIndex: 2147483647, opacity: '0.97', boxShadow: '0 4px 16px rgba(0,0,0,.4)',
      cursor: 'pointer',
    });
    d.addEventListener('click', () => { d.remove(); if (onClick) onClick(); });
    document.body.appendChild(d);
    setTimeout(() => d.remove(), ms || (warn ? 5000 : 1800));
  }
})();
