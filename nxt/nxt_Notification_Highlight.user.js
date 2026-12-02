// ==UserScript==
// @name         nxt Notification Highlight
// @namespace    nxt.tools
// @version      2.0
// @updateURL    https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Notification_Highlight.user.js
// @downloadURL  https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Notification_Highlight.user.js
// @description  Makes the nxtedition notification bell obvious when there are unread notifications
// @match        *://nxt.winnetwork.local/*
// @grant        GM_addStyle
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  // ---- Settings ----
  const COLOUR = '#ff3b30';
  const FLASH_TITLE = true;      // prefix the tab title while active
  const TITLE_PREFIX = '🔔 ';
  const PLAY_SOUND = true;
  const VOLUME = 0.3;            // 0–1
  const REPEAT_SECONDS = 30;     // 0 = chime once
  const CHIME = 'ding';          // bell, gadget, rising, marimba, alert, ding

  const SHOW_GLOW = true;
  const PAD = 4;                 // px
  const FILL_OPACITY = 0.2;      // 0–1
  const GLOW_BLUR = 10;          // px
  const GLOW_SPREAD = 10;        // px
  const PULSE_SIZE = 40;         // px, 0 = no pulse
  const PULSE_SECONDS = 1.6;

  const WOBBLE = true;
  const WOBBLE_ANGLE = 14;       // degrees
  const WOBBLE_SECONDS = 1.2;
  // ------------------

  const ACTIVE = 'svg[data-icon="md-notifications_active"]';

  // 0–1 opacity → 2-digit hex alpha
  const a = (x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0');
  const steadyGlow = GLOW_BLUR || GLOW_SPREAD
    ? `0 0 ${GLOW_BLUR}px ${GLOW_SPREAD}px ${COLOUR}${a(0.67)}` : '0 0 0 0 transparent';
  const W = WOBBLE_ANGLE;

  // Glow is drawn on a separate fixed overlay so it isn't clipped by the header
  GM_addStyle(`
    ${ACTIVE} {
      color: ${COLOUR} !important;
      fill: ${COLOUR} !important;
      transform-origin: 50% 10%;
      ${WOBBLE ? `animation: nbh-ring ${WOBBLE_SECONDS}s ease-in-out infinite;` : ''}
    }
    #nbh-overlay {
      position: fixed;
      pointer-events: none;
      z-index: 2147483647;
      border-radius: 50%;
      background: ${COLOUR}${a(FILL_OPACITY)};
      box-shadow: ${steadyGlow};
      ${PULSE_SIZE > 0 ? `animation: nbh-pulse ${PULSE_SECONDS}s ease-out infinite;` : ''}
      display: none;
    }
    @keyframes nbh-ring {
      0%, 50%, 100% { transform: rotate(0); }
      10% { transform: rotate(${W}deg); }
      20% { transform: rotate(${-W * 0.85}deg); }
      30% { transform: rotate(${W * 0.55}deg); }
      40% { transform: rotate(${-W * 0.3}deg); }
    }
    @keyframes nbh-pulse {
      0%   { box-shadow: ${steadyGlow}, 0 0 0 0 ${COLOUR}${a(0.8)}; }
      70%  { box-shadow: ${steadyGlow}, 0 0 0 ${PULSE_SIZE}px ${COLOUR}00; }
      100% { box-shadow: ${steadyGlow}, 0 0 0 0 ${COLOUR}00; }
    }
  `);

  // ---- Overlay ----
  let overlay = null;
  let rafId = null;
  const track = () => {
    const icon = document.querySelector(ACTIVE);
    if (!icon) { overlay.style.display = 'none'; rafId = null; return; }
    const target = icon.closest('[class*="NotificationIconWrapper"]') || icon;
    const r = target.getBoundingClientRect();
    const size = Math.max(r.width, r.height) + PAD * 2;
    overlay.style.display = r.width ? 'block' : 'none';
    overlay.style.width = overlay.style.height = size + 'px';
    overlay.style.left = (r.left + r.width / 2 - size / 2) + 'px';
    overlay.style.top = (r.top + r.height / 2 - size / 2) + 'px';
    rafId = requestAnimationFrame(track);
  };
  const showOverlay = (on) => {
    if (!SHOW_GLOW) return;
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'nbh-overlay';
      document.body.appendChild(overlay);
    }
    if (on && !rafId) track();
    if (!on) overlay.style.display = 'none';
  };

  // ---- Chime ----
  // [frequency Hz, start s, length s, volume, wave, optional slide-to frequency]
  const CHIMES = {
    bell: [
      [660, 0, 1.8, 1.0, 'sine'], [1320, 0, 1.2, 0.5, 'sine'],
      [1782, 0, 0.9, 0.35, 'sine'], [2640, 0, 0.5, 0.2, 'sine'],
    ],
    rising: [
      [1046.5, 0, 0.35, 1, 'triangle'], [1318.5, 0.12, 0.35, 1, 'triangle'],
      [1568, 0.24, 0.6, 1, 'triangle'],
    ],
    marimba: [
      [784, 0, 0.4, 1, 'sine'], [3136, 0, 0.08, 0.4, 'sine'],
      [1046.5, 0.15, 0.5, 1, 'sine'], [4186, 0.15, 0.08, 0.4, 'sine'],
    ],
    alert: [
      [988, 0, 0.12, 0.7, 'square'], [740, 0.15, 0.12, 0.7, 'square'],
      [988, 0.3, 0.12, 0.7, 'square'], [740, 0.45, 0.12, 0.7, 'square'],
    ],
    gadget: [
      [600, 0, 0.09, 0.6, 'square', 1800],
      [1568, 0.13, 0.07, 0.6, 'square'], [2093, 0.21, 0.07, 0.6, 'square'],
      [1760, 0.29, 0.16, 0.6, 'square', 2349],
    ],
    ding: [[880, 0, 0.6, 1, 'sine'], [1318.5, 0.18, 0.6, 1, 'sine']],
  };

  let audioCtx = null;
  const getCtx = () => {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    return audioCtx;
  };

  const chime = () => {
    try {
      const ctx = getCtx();
      if (ctx.state === 'suspended') ctx.resume();
      const t0 = ctx.currentTime;
      (CHIMES[CHIME] || CHIMES.ding).forEach(([freq, offset, len, vol, type, endFreq]) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        const t = t0 + offset;
        osc.frequency.setValueAtTime(freq, t);
        if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t + len);
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(VOLUME * vol, t + 0.005);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + len + 0.05);
      });
    } catch (e) {}
  };

  // Browsers block audio until the first click/keypress. If a chime was blocked, replay it then.
  const UNLOCK_EVENTS = ['click', 'keydown', 'touchstart'];
  const unlock = () => {
    UNLOCK_EVENTS.forEach((ev) => window.removeEventListener(ev, unlock, true));
    if (!PLAY_SOUND) return;
    try {
      const ctx = getCtx();
      const wasBlocked = ctx.state === 'suspended';
      ctx.resume();
      if (wasBlocked && document.querySelector(ACTIVE)) chime();
    } catch (e) {}
  };
  UNLOCK_EVENTS.forEach((ev) => window.addEventListener(ev, unlock, true));

  // ---- Watch the bell ----
  let lastActive = null;
  let repeatTimer = null;

  // nxt rewrites the tab title when you move between items, which wiped the 🔔 – put it back
  const syncTitle = () => {
    if (!FLASH_TITLE) return;
    const has = document.title.startsWith(TITLE_PREFIX);
    if (lastActive && !has) document.title = TITLE_PREFIX + document.title.replace(TITLE_PREFIX, '');
    else if (!lastActive && document.title.includes(TITLE_PREFIX)) document.title = document.title.replace(TITLE_PREFIX, '');
  };

  const update = () => {
    const active = !!document.querySelector(ACTIVE);
    if (active === lastActive) return;
    lastActive = active;
    showOverlay(active);
    if (PLAY_SOUND) {
      clearInterval(repeatTimer);
      repeatTimer = null;
      if (active) {
        chime();
        if (REPEAT_SECONDS > 0) repeatTimer = setInterval(chime, REPEAT_SECONDS * 1000);
      }
    }
    syncTitle();
  };

  // Batch the page's many mutations into one check per frame
  let queued = false;
  const queueUpdate = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; update(); syncTitle(); });
  };

  const start = () => {
    update();
    new MutationObserver(queueUpdate).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-icon'],
    });
    // The <title> element lives in <head>, outside the body observer
    new MutationObserver(queueUpdate).observe(document.head, { subtree: true, childList: true, characterData: true });
  };

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
