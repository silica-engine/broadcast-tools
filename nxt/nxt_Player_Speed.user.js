// ==UserScript==
// @name         nxt Player Speed
// @namespace    nxt.tools
// @version      1.0
// @updateURL    https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Player_Speed.user.js
// @downloadURL  https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Player_Speed.user.js
// @description  Adds a 2x button to the nxt media player. Click it to switch between normal and double speed (remembered across items)
// @match        *://nxt.winnetwork.local/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ---- Settings ----
  const CONFIG = {
    fastSpeed: 2,
    controls: '[class*="player__StyledControls"]',  // the player's control bar – the button goes at its end
  };

  const STORE = 'nxtPlayerFast';
  let fast = false;
  try { fast = localStorage.getItem(STORE) === '1'; } catch (e) { /* ignore */ }
  const wantRate = () => (fast ? CONFIG.fastSpeed : 1);

  // Set the speed on every video/audio element, and put it back whenever nxt loads a new item or resets it
  const apply = (el) => {
    if (el.playbackRate !== wantRate()) { el.preservesPitch = true; el.playbackRate = wantRate(); }
  };
  const applyAll = () => document.querySelectorAll('video, audio').forEach(apply);
  ['play', 'playing', 'loadedmetadata', 'ratechange'].forEach((t) => document.addEventListener(t, (e) => {
    if (e.target instanceof HTMLMediaElement) apply(e.target);
  }, true));

  function paint(btn) {
    btn.textContent = `${CONFIG.fastSpeed}x`;
    btn.title = fast ? 'Playing at double speed – click for normal speed' : 'Click for double speed';
    btn.setAttribute('aria-pressed', String(fast));
    Object.assign(btn.style, {
      background: fast ? '#2563eb' : 'transparent',
      color: fast ? '#fff' : 'inherit',
      opacity: fast ? '1' : '0.7',
    });
  }

  function makeButton() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nxt-speed-btn';
    Object.assign(btn.style, {
      font: 'bold 12px system-ui', padding: '2px 6px', margin: '0 4px', minWidth: '30px',
      border: '1px solid currentColor', borderRadius: '4px', cursor: 'pointer', flex: '0 0 auto',
      alignSelf: 'center',
    });
    paint(btn);
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      fast = !fast;
      try { localStorage.setItem(STORE, fast ? '1' : '0'); } catch (err) { /* ignore */ }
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
      if (!ctl.querySelector(':scope > .nxt-speed-btn')) ctl.appendChild(makeButton());
    });
    if (fast) applyAll();
  }
  new MutationObserver(() => {
    if (!queued) { queued = true; setTimeout(ensure, 200); }
  }).observe(document.body, { childList: true, subtree: true });
  ensure();
})();
