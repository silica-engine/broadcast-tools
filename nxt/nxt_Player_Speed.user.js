// ==UserScript==
// @name         nxt Player Speed
// @namespace    nxt.tools
// @version      1.5
// @updateURL    https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Player_Speed.user.js
// @downloadURL  https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Player_Speed.user.js
// @description  Adds a speed button to the nxt media player. Click it to cycle 1x → 1.25x → 1.5x → 2x (remembered across items)
// @match        *://nxt.winnetwork.local/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ---- Settings ----
  const CONFIG = {
    speeds: [1, 1.25, 1.5, 2],   // the button cycles through these
    controls: '[class*="player__StyledControls"]',  // the player's control bar – the button goes at its end
  };

  const STORE = 'nxtPlayerSpeed';
  let rate = 1;
  try { const v = parseFloat(localStorage.getItem(STORE)); if (CONFIG.speeds.includes(v)) rate = v; } catch (e) { /* ignore */ }
  const wantRate = () => rate;
  const fast = () => rate !== 1;

  // Small clip previews inside a script (the rich-text editor) are left alone – only the big player
  // Only the full-size media player: not clip previews in scripts, or the player embedded in a
  // publish form (e.g. File Upload / S3)
  const inScript = (el) => !!el.closest('[contenteditable], form, [class*="publish-editor"]');

  // Set the speed on the big player's video/audio, and put it back whenever nxt loads a new item or resets it
  const apply = (el) => {
    if (inScript(el)) return;
    if (el.playbackRate !== wantRate()) { el.preservesPitch = true; el.playbackRate = wantRate(); }
  };
  const applyAll = () => document.querySelectorAll('video, audio').forEach(apply);
  ['play', 'playing', 'loadedmetadata', 'ratechange'].forEach((t) => document.addEventListener(t, (e) => {
    if (e.target instanceof HTMLMediaElement) apply(e.target);
  }, true));

  function paint(btn) {
    const next = CONFIG.speeds[(CONFIG.speeds.indexOf(rate) + 1) % CONFIG.speeds.length];
    btn.textContent = `${rate}x`;
    btn.title = `Playing at ${rate}x – click for ${next}x`;
    btn.setAttribute('aria-pressed', String(fast()));
    Object.assign(btn.style, {
      background: fast() ? '#2563eb' : 'transparent',
      color: fast() ? '#fff' : 'inherit',
      opacity: fast() ? '1' : '0.7',
    });
  }

  function makeButton() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nxt-speed-btn';
    Object.assign(btn.style, {
      font: 'bold 12px system-ui', padding: '2px 0', margin: '0 4px', width: '46px', textAlign: 'center', fontVariantNumeric: 'tabular-nums', boxSizing: 'border-box',
      border: '1px solid currentColor', borderRadius: '4px', cursor: 'pointer', flex: '0 0 auto',
      alignSelf: 'center',
    });
    paint(btn);
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      rate = CONFIG.speeds[(CONFIG.speeds.indexOf(rate) + 1) % CONFIG.speeds.length];
      try { localStorage.setItem(STORE, String(rate)); } catch (err) { /* ignore */ }
      applyAll();
      document.querySelectorAll('.nxt-speed-btn').forEach(paint);
      btn.blur();   // keep Space working for play/pause
    });
    return btn;
  }

  // nxt re-renders the player often, so keep adding the button to any control bar that lacks it
  let queued = false;
  function ensure() {
    queued = false;
    document.querySelectorAll(CONFIG.controls).forEach((ctl) => {
      if (ctl.parentElement && ctl.parentElement.closest(CONFIG.controls)) return;   // outermost bar only
      if (inScript(ctl)) { ctl.querySelectorAll('.nxt-speed-btn').forEach((b) => b.remove()); return; }
      if (!ctl.querySelector(':scope > .nxt-speed-btn')) ctl.appendChild(makeButton());
    });
    if (fast()) applyAll();
  }
  new MutationObserver(() => {
    if (!queued) { queued = true; setTimeout(ensure, 200); }
  }).observe(document.body, { childList: true, subtree: true });
  ensure();
})();
