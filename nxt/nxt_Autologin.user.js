// ==UserScript==
// @name         nxt Autologin
// @namespace    nxt.tools
// @version      2.0
// @updateURL    https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Autologin.user.js
// @downloadURL  https://raw.githubusercontent.com/silica-engine/broadcast-tools/main/nxt/nxt_Autologin.user.js
// @description  Keeps nxtedition signed in with your own login details, and recovers from stuck error/loading screens
// @match        *://nxt.winnetwork.local/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ---- Settings ----
  const CHECK_SECONDS = 5;
  const RETRY_SECONDS = 30;
  const MAX_QUICK_TRIES = 5;          // then back off, to avoid locking the account
  const BACKOFF_MINUTES = 10;
  const ERROR_RELOAD_SECONDS = 60;    // 0 = off
  const LOADER_RELOAD_SECONDS = 180;  // 0 = off
  const DEBUG = false;

  // Login details are saved per user in Tampermonkey storage, never in this file,
  // so updates don't overwrite them. Set them via the Tampermonkey menu
  // ("Set login details"), or the form that appears on the sign-in page.
  const USER_KEY = 'nxt_autologin_username';
  const PW_KEY = 'nxt_autologin_password';
  const OLD_PW_KEY = 'nxt_display_password'; // v1.x, signed in as "display"

  const log = (...m) => DEBUG && console.log('[nxt-autologin]', ...m);

  let fails = 0;
  let lastTry = 0;
  let errorSince = 0;
  let loaderSince = 0;
  let formOpen = false;
  let promptedThisLoad = false;
  let warnedThisLoad = false;

  // Carry over a password saved by v1.x
  if (!GM_getValue(PW_KEY, '') && GM_getValue(OLD_PW_KEY, '')) {
    GM_setValue(USER_KEY, GM_getValue(USER_KEY, '') || 'display');
    GM_setValue(PW_KEY, GM_getValue(OLD_PW_KEY));
    GM_deleteValue(OLD_PW_KEY);
  }

  const getCreds = () => ({ user: GM_getValue(USER_KEY, ''), pw: GM_getValue(PW_KEY, '') });

  // ---- Login details form ----
  const showForm = (message) => {
    if (formOpen) return;
    formOpen = true;
    const { user } = getCreds();

    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'closed' }); // keeps nxtedition's styles out
    root.innerHTML = `
      <style>
        .bg { position: fixed; inset: 0; z-index: 2147483647; background: rgba(0,0,0,.55);
              display: flex; align-items: center; justify-content: center;
              font: 14px/1.4 system-ui, sans-serif; }
        .box { background: #fff; color: #222; border-radius: 8px; padding: 20px 22px;
               width: 320px; box-shadow: 0 10px 30px rgba(0,0,0,.4); }
        h2 { margin: 0 0 6px; font-size: 17px; }
        p { margin: 0 0 14px; color: #555; }
        .warn { color: #b00020; }
        label { display: block; margin: 0 0 4px; font-weight: 600; }
        input { box-sizing: border-box; width: 100%; padding: 7px 9px; margin: 0 0 12px;
                border: 1px solid #bbb; border-radius: 4px; font: inherit; }
        .row { display: flex; gap: 8px; justify-content: flex-end; margin-top: 4px; }
        button { padding: 7px 14px; border-radius: 4px; border: 1px solid #bbb;
                 background: #f3f3f3; font: inherit; cursor: pointer; }
        button.save { background: #1a73e8; border-color: #1a73e8; color: #fff; }
      </style>
      <div class="bg">
        <form class="box">
          <h2>nxt Autologin</h2>
          <p class="${message ? 'warn' : ''}"></p>
          <label for="u">Username</label>
          <input id="u" autocomplete="off" required>
          <label for="p">Password</label>
          <input id="p" type="password" autocomplete="new-password" required>
          <div class="row">
            <button type="button" class="cancel">Cancel</button>
            <button type="submit" class="save">Save</button>
          </div>
        </form>
      </div>`;
    root.querySelector('p').textContent = message ||
      'Enter your nxtedition login. It is saved in this browser only, and used to sign you back in automatically.';
    const u = root.querySelector('#u');
    const p = root.querySelector('#p');
    u.value = user;

    const close = () => { host.remove(); formOpen = false; };
    root.querySelector('.cancel').addEventListener('click', close);
    root.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      GM_setValue(USER_KEY, u.value.trim());
      GM_setValue(PW_KEY, p.value);
      fails = 0; lastTry = 0; warnedThisLoad = false;
      close();
      tick();
    });

    document.body.appendChild(host);
    (user ? p : u).focus();
  };

  GM_registerMenuCommand('Set login details', () => showForm());
  GM_registerMenuCommand('Clear login details', () => {
    GM_deleteValue(USER_KEY);
    GM_deleteValue(PW_KEY);
  });

  const visible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
  };

  // React ignores direct .value assignment
  const setValue = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    input.focus();
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };

  const findLoginForm = () => {
    const exactPw = document.querySelector('form input#password[type="password"]');
    if (exactPw && visible(exactPw)) {
      const form = exactPw.closest('form');
      return {
        pw: exactPw,
        user: form.querySelector('input#username'),
        submit: form.querySelector('button[type="submit"]'),
        keep: form.querySelector('input[type="checkbox"]'),
        form,
      };
    }

    // Fallback in case the form markup changes
    const pw = [...document.querySelectorAll('input[type="password"]')].find(visible);
    if (!pw) return null;
    const scope = pw.closest('form') || pw.parentElement.closest('div:has(button)') || document;

    const user = [...scope.querySelectorAll(
      'input[autocomplete="username"], input[type="email"], input[name*="user" i], input[id*="user" i], input[type="text"], input:not([type])'
    )].find((el) => el !== pw && visible(el)) || null;

    const buttons = [...scope.querySelectorAll('button, input[type="submit"]')].filter(visible);
    const submit =
      buttons.find((b) => b.type === 'submit') ||
      buttons.find((b) => /sign\s*in|log\s*in|login|continue/i.test(b.textContent || b.value)) ||
      buttons[0] || null;

    return { pw, user, submit, form: pw.closest('form') };
  };

  const tryLogin = ({ user, pw }) => {
    const f = findLoginForm();
    if (!f) { if (fails) log('Signed in'); fails = 0; return; }

    const wait = (fails >= MAX_QUICK_TRIES ? BACKOFF_MINUTES * 60 : RETRY_SECONDS) * 1000;
    if (Date.now() - lastTry < wait) return;
    if (fails === MAX_QUICK_TRIES && !warnedThisLoad) {
      warnedThisLoad = true;
      return showForm('Signing in keeps failing. Check your username and password.');
    }
    lastTry = Date.now();
    fails++;

    log(`Signing in as "${user}" (attempt ${fails})`);
    if (f.user) setValue(f.user, user);
    setValue(f.pw, pw);
    if (f.keep && !f.keep.checked) f.keep.click();

    setTimeout(() => {
      if (f.submit) f.submit.click();
      else f.form?.requestSubmit();
    }, 300);
  };

  // Returns when the element first became visible, or 0 if it isn't showing
  const shownSince = (id, since) => {
    const el = document.getElementById(id);
    return el && visible(el) ? since || Date.now() : 0;
  };

  const watchdog = () => {
    const now = Date.now();
    if (ERROR_RELOAD_SECONDS > 0) {
      errorSince = shownSince('error', errorSince);
      if (errorSince && now - errorSince > ERROR_RELOAD_SECONDS * 1000) {
        log('Error screen stuck, reloading');
        return location.reload();
      }
    }
    if (LOADER_RELOAD_SECONDS > 0) {
      loaderSince = shownSince('loader-wrapper', loaderSince);
      if (loaderSince && now - loaderSince > LOADER_RELOAD_SECONDS * 1000) {
        log('Loader stuck, reloading');
        location.reload();
      }
    }
  };

  function tick() {
    if (formOpen) return;
    const creds = getCreds();
    if (!creds.user || !creds.pw) {
      // First run: ask once per page load, when the sign-in page is showing
      if (!promptedThisLoad && findLoginForm()) { promptedThisLoad = true; showForm(); }
      return;
    }
    tryLogin(creds);
    watchdog();
  }

  setInterval(tick, CHECK_SECONDS * 1000);
  tick();
})();
