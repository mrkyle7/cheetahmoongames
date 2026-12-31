// Break reminders, shared by every Cheetah Moon game.
//
// Every game page loads this from the home page:
//
//   <script src="https://cheetahmoongames.com/break.js" defer></script>
//
// It watches when the player is actually playing: the page is shown and in
// focus, and they've pressed, clicked, tapped or typed in the last few
// minutes. After `play` minutes (30 unless the player or their parent chose
// otherwise) with no break, it reminds them to take one. `break` minutes (5)
// away from every game is a break, and starts the clock again.
//
// The stretch of play is kept in a cookie for the whole site (`cm_play`), so
// it carries on from one game to the next in the same browser, and tabs
// agree. The player's settings come from the home page's /api/breaks, at most
// every half hour (kept in the `cm_breaks` cookie meanwhile).
//
// It also tells the home page (/api/usage) how long a signed-in player has
// played, after half a minute, then every two and as they leave the page, for the admins'
// usage page. Signed out, nothing's kept. If it can't, the game never knows.
//
// The reminder is a pop-up in the middle of the screen that has to be
// answered: "Take a break", "5 more minutes" (`snooze`) or "Keep playing",
// and a link to change the settings for players who look after their own.
// For a child whose parent said they can't dismiss it, there's a minute's
// warning and one snooze, then the screen is covered until the break's over.
//
// Live games (see ADDING_A_GAME.md, "Break reminders"):
//
//   CheetahMoon.breaks.busy(true)   mid-level or mid-battle: a reminder waits
//   CheetahMoon.breaks.busy(false)  until it's over (for at most BUSY_CAP
//                                   after it's due)
//   window.addEventListener('cheetahmoon:pause', pauseTheGame)
//                                   a pop-up or break screen is up: pause
//   window.addEventListener('cheetahmoon:resume', ...)
//                                   it's gone (the player resumes the game
//                                   from its own pause screen, or it resumes)
//
// A live game also says so in its <head>, with
// <meta name="cheetahmoon-game" content="live">. If the player turned on the
// countdown (`clock` in their settings, off to start with), a small clock in
// the top right corner counts down to their next break there.
//
// A game can load before this does, so it should call busy() through
// `window.CheetahMoon && CheetahMoon.breaks && CheetahMoon.breaks.busy(...)`,
// or set `window.CheetahMoon = { busy: true }` before it loads.
//
// The rules (`step` and friends) are plain functions, so the home page's
// tests run them in Node (test/break.test.js).
(function () {
  'use strict';

  var MINUTE = 60;
  var DEFAULTS = { enabled: true, play: 30, break: 5, snooze: 5, canDismiss: true, clock: false, canChange: false };
  var IDLE = 5 * MINUTE; // no input for this long and the player isn't playing
  var WARNING = 1 * MINUTE; // a child who can't dismiss it gets this long to finish up
  var BUSY_CAP = 10 * MINUTE; // the longest a busy game can hold a reminder back
  var SETTINGS_EVERY = 30 * MINUTE; // how often to ask for the player's settings
  var SETTINGS_RETRY = 5 * MINUTE; // ... or sooner, if asking didn't work
  var REPORT_FIRST = 30; // seconds: the first report, so admins see who's playing now
  var REPORT_EVERY = 2 * MINUTE; // ... and how often after that
  var REPORT_LEAST = 5; // seconds: less isn't worth reporting
  var REPORT_RETRY = 1 * MINUTE;
  var REPORT_GIVE_UP = 60 * MINUTE;
  var DAY = 24 * 60 * MINUTE;
  var TICK_MS = 15 * 1000;

  // --- The rules, as plain functions -----------------------------------

  function clamp(n, low, high, fallback) {
    return typeof n === 'number' && isFinite(n) ? Math.min(high, Math.max(low, Math.round(n))) : fallback;
  }

  // Settings from the server (or the cookie), made safe. `canChange`: the
  // player looks after their own (signed in, and no parent does).
  function cleanSettings(s) {
    s = s && typeof s === 'object' ? s : {};
    return {
      enabled: s.enabled !== false,
      play: clamp(s.play, 5, 240, DEFAULTS.play),
      break: clamp(s.break, 1, 60, DEFAULTS.break),
      snooze: clamp(s.snooze, 1, 30, DEFAULTS.snooze),
      canDismiss: s.canDismiss !== false,
      clock: s.clock === true,
      canChange: s.canChange === true,
    };
  }

  // The stretch of play: when it started, when the player last played, when
  // the reminder's due, snoozes used on this reminder, and whether the screen
  // is covered for a break they can't skip (times in seconds).
  function parsePlay(value) {
    var parts = String(value || '').split('.');
    if (parts.length !== 5) return null;
    var n = parts.map(Number);
    if (n.some(function (x) { return !isFinite(x) || x < 0; })) return null;
    return { start: n[0], last: n[1], due: n[2], snoozes: n[3], lock: n[4] ? 1 : 0 };
  }

  function formatPlay(s) {
    return s ? [s.start, s.last, s.due, s.snoozes, s.lock].map(function (x) { return Math.floor(x); }).join('.') : '';
  }

  // One look at the stretch of play, at `now`. `active`: the player is
  // playing on this page now. `busy`: the game is mid-level. Returns the new
  // state and what to show: 'none', 'reminder', 'warning' (a break they can't
  // skip is coming) or 'lock' (that break).
  function step(state, settings, now, active, busy) {
    var cfg = cleanSettings(settings);
    var s = state ? { start: state.start, last: state.last, due: state.due, snoozes: state.snoozes, lock: state.lock } : null;
    var breakLength = cfg.break * MINUTE;
    if (s && now - s.last >= breakLength) s = null; // they've had a break
    if (s && s.start > now + MINUTE) s = null; // the clock went back
    if (!cfg.enabled) return { state: s && !s.lock ? s : null, show: 'none' };
    if (!s) {
      if (!active) return { state: null, show: 'none' };
      s = { start: now, last: now, due: now + cfg.play * MINUTE, snoozes: 0, lock: 0 };
    }
    if (s.lock) {
      // Someone who may dismiss it now isn't held to it.
      if (cfg.canDismiss) s.lock = 0;
      else return { state: s, show: 'lock', remaining: Math.max(0, s.last + breakLength - now) };
    }
    if (active) s.last = Math.max(s.last, now);
    if (now < s.due) return { state: s, show: 'none' };
    if (busy && now < s.due + BUSY_CAP) return { state: s, show: 'none' };
    if (cfg.canDismiss) return { state: s, show: 'reminder' };
    // A minute to finish up. If a busy game held it back past that, the
    // break starts as soon as the level's over.
    if (now < s.due + WARNING) return { state: s, show: 'warning', remaining: s.due + WARNING - now };
    s.lock = 1;
    s.last = now;
    return { state: s, show: 'lock', remaining: breakLength };
  }

  // "5 more minutes": always, for someone who can dismiss it; once, for a
  // child who can't.
  function snooze(state, settings, now) {
    var cfg = cleanSettings(settings);
    if (!state || state.lock) return state;
    if (!cfg.canDismiss && state.snoozes >= 1) return state;
    return Object.assign({}, state, { due: now + cfg.snooze * MINUTE, snoozes: state.snoozes + 1 });
  }

  // "Keep playing": the next reminder comes after another full stretch.
  function keepPlaying(state, settings, now) {
    var cfg = cleanSettings(settings);
    if (!state || state.lock || !cfg.canDismiss) return state;
    return Object.assign({}, state, { due: now + cfg.play * MINUTE, snoozes: 0 });
  }

  // "Take a break" by a child who can't dismiss it: the break starts now.
  function startBreak(state, settings, now) {
    if (!state || cleanSettings(settings).canDismiss) return state;
    return Object.assign({}, state, { lock: 1, last: now });
  }

  function canSnooze(state, settings) {
    return Boolean(state) && !state.lock && (cleanSettings(settings).canDismiss || state.snoozes < 1);
  }

  // The countdown in the corner of live games: seconds to the next reminder,
  // or null when there's none to count down to (reminders off, or on a break).
  // A stretch not started yet is a whole one.
  function untilBreak(state, settings, now) {
    var cfg = cleanSettings(settings);
    if (!cfg.enabled) return null;
    if (!state) return cfg.play * MINUTE;
    if (state.lock) return null;
    return Math.max(0, state.due - now);
  }

  function countdown(secs) {
    secs = Math.max(0, Math.floor(secs));
    var h = Math.floor(secs / 3600), m = Math.floor(secs / 60) % 60, s = secs % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  function minutesPlayed(state, now) {
    return state ? Math.max(0, Math.round((now - state.start) / MINUTE)) : 0;
  }

  // --- How long they've played, for the usage page ---
  //
  // `m` is the play not reported yet: { seconds, since, until, seen, active },
  // and whether this page has reported any (`sent`).
  // Each look adds the time since the last one if they were playing then.
  function meter(m, now, active) {
    var next = m ? Object.assign({}, m) : { seconds: 0, since: 0, until: 0, seen: now, active: false };
    // Looks come every 15 seconds: a longer gap is a device that slept.
    var played = next.active ? Math.min(now - next.seen, 2 * TICK_MS / 1000) : 0;
    if (played > 0) {
      if (!next.seconds) next.since = now - played;
      next.seconds += played;
      next.until = now;
    }
    next.seen = now;
    next.active = active;
    return next;
  }

  // Whether to report it now. `leaving`: the page has just been hidden.
  function reportDue(m, now, leaving) {
    return m.seconds >= REPORT_LEAST && (leaving || now - m.since >= (m.sent ? REPORT_EVERY : REPORT_FIRST));
  }

  // What's sent: whole seconds, and how long ago.
  function reportOf(m, now) {
    var until = Math.max(0, Math.round(now - m.until));
    var since = Math.max(until + 1, Math.round(now - m.since));
    return { seconds: Math.max(1, Math.min(Math.round(m.seconds), since - until)), since: since, until: until };
  }

  // A report that didn't get through, put back with what's been played since.
  // After an hour it's let go.
  function putBack(m, unsent, now) {
    if (now - unsent.since > REPORT_GIVE_UP) return m;
    return Object.assign({}, m, {
      seconds: m.seconds + unsent.seconds,
      since: unsent.since,
      until: m.seconds ? m.until : unsent.until,
    });
  }

  // The settings cookie: when they were fetched, then each setting.
  function parseSettingsCookie(value) {
    var parts = String(value || '').split('.');
    if (parts.length !== 7 && parts.length !== 8) return null; // 7: from before the clock
    var n = parts.map(Number);
    if (n.some(function (x) { return !isFinite(x); })) return null;
    return {
      fetched: n[0],
      settings: cleanSettings({
        enabled: n[1] === 1, play: n[2], break: n[3], snooze: n[4], canDismiss: n[5] === 1, canChange: n[6] === 1,
        clock: n[7] === 1,
      }),
    };
  }

  function formatSettingsCookie(fetched, s) {
    var c = cleanSettings(s);
    return [Math.floor(fetched), c.enabled ? 1 : 0, c.play, c.break, c.snooze, c.canDismiss ? 1 : 0, c.canChange ? 1 : 0, c.clock ? 1 : 0].join('.');
  }

  var rules = {
    DEFAULTS: DEFAULTS, IDLE: IDLE, WARNING: WARNING, BUSY_CAP: BUSY_CAP, SETTINGS_EVERY: SETTINGS_EVERY,
    cleanSettings: cleanSettings, parsePlay: parsePlay, formatPlay: formatPlay, step: step,
    snooze: snooze, keepPlaying: keepPlaying, startBreak: startBreak, canSnooze: canSnooze,
    meter: meter, reportDue: reportDue, reportOf: reportOf, putBack: putBack,
    minutesPlayed: minutesPlayed, untilBreak: untilBreak, countdown: countdown, parseSettingsCookie: parseSettingsCookie, formatSettingsCookie: formatSettingsCookie,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = rules;
    return;
  }
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  var early = window.CheetahMoon && typeof window.CheetahMoon === 'object' ? window.CheetahMoon : {};
  if (early.breaks) return; // loaded twice
  window.CheetahMoon = early;
  if (window.top !== window.self) return; // only the page itself, not a frame in it

  // --- In the browser ----------------------------------------------------

  var script = document.currentScript;
  var HOME = script && script.src ? new URL(script.src, location.href).origin : location.origin;
  var homeHost = new URL(HOME).hostname;
  var host = location.hostname;
  // The cookies are the whole site's (every game's subdomain), as the login is.
  var shared = homeHost.indexOf('.') > 0 && !/^[\d.]+$/.test(homeHost) &&
    (host === homeHost || host.slice(-(homeHost.length + 1)) === '.' + homeHost);
  var COOKIE_TAIL = '; Path=/; SameSite=Lax' + (shared ? '; Domain=' + homeHost : '') +
    (location.protocol === 'https:' ? '; Secure' : '');

  function nowSecs() { return Math.floor(Date.now() / 1000); }

  function readCookie(name) {
    var parts = document.cookie ? document.cookie.split(';') : [];
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf('=');
      if (eq > 0 && parts[i].slice(0, eq).trim() === name) return parts[i].slice(eq + 1).trim();
    }
    return '';
  }

  function writeCookie(name, value) {
    document.cookie = name + '=' + value + '; Max-Age=' + (value ? DAY : 0) + COOKIE_TAIL;
  }

  var settings = cleanSettings(DEFAULTS);
  var fetching = false;

  function loadSettings() {
    var saved = parseSettingsCookie(readCookie('cm_breaks'));
    if (saved) settings = saved.settings;
    var age = nowSecs() - (saved ? saved.fetched : 0);
    if (saved && age >= 0 && age < SETTINGS_EVERY) return;
    if (fetching || typeof fetch !== 'function') return;
    fetching = true;
    fetch(HOME + '/api/breaks', { credentials: 'include', headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error(String(r.status))); })
      .then(function (body) {
        settings = cleanSettings(body);
        writeCookie('cm_breaks', formatSettingsCookie(nowSecs(), settings));
      })
      .catch(function () {
        // Keep what we had, and ask again in a few minutes.
        writeCookie('cm_breaks', formatSettingsCookie(nowSecs() - SETTINGS_EVERY + SETTINGS_RETRY, settings));
      })
      .then(function () { fetching = false; tick(); });
  }

  // --- Is the player playing? --------------------------------------------

  var lastInput = Date.now();
  ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'].forEach(function (type) {
    window.addEventListener(type, function () {
      if (!shown) lastInput = Date.now(); // answering the pop-up isn't playing
    }, { capture: true, passive: true });
  });

  function playing() {
    return document.visibilityState === 'visible' && document.hasFocus() && Date.now() - lastInput < IDLE * 1000;
  }

  // --- Reporting it -------------------------------------------------------

  var played = null;
  var reporting = false;
  var reportAfter = 0; // not before this: signed out, or it didn't work

  function report() {
    var now = Date.now() / 1000;
    var hidden = document.visibilityState === 'hidden';
    played = meter(played, now, playing() && !shown);
    if (reporting || now < reportAfter || typeof fetch !== 'function' || !reportDue(played, now, hidden)) return;
    var sent = played;
    played = Object.assign({}, played, { seconds: 0, sent: true });
    reporting = true;
    // A plain-text body, so browsers send it without asking first (it has to
    // go as the page closes), and keepalive, so it outlives the page.
    fetch(HOME + '/api/usage', { method: 'POST', credentials: 'include', keepalive: true, body: JSON.stringify(reportOf(sent, now)) })
      .then(function (r) {
        if (r.status === 401) reportAfter = Date.now() / 1000 + SETTINGS_EVERY; // signed out
        else if (r.status >= 500) throw new Error(String(r.status));
      })
      .catch(function () {
        var then = Date.now() / 1000;
        reportAfter = then + REPORT_RETRY;
        played = putBack(played, sent, then);
      })
      .then(function () { reporting = false; });
  }

  // --- What the player sees ----------------------------------------------

  var FONT = 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
  var CSS =
    ':host{all:initial}' +
    '.cover{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:20px;' +
    'background:rgba(8,9,18,.78);font:17px/1.5 ' + FONT + ';color:#f1f2f8;text-align:center;overscroll-behavior:contain}' +
    '.cover.full{background:rgba(13,15,28,.97)}' +
    '.card{max-width:440px;width:100%;max-height:100%;overflow:auto;padding:28px 24px 22px;border-radius:20px;background:#1b2038;' +
    'border:2px solid #f3d36b;box-shadow:0 20px 60px rgba(0,0,0,.6),0 0 60px rgba(243,211,107,.18);outline:none}' +
    '.full .card{background:transparent;border:0;box-shadow:none}' +
    '.moon{display:block;width:64px;height:64px;margin:0 auto 14px;border-radius:50%;' +
    'background:radial-gradient(circle at 35% 35%,#fff4c4,#f3d36b 60%,#c9a43d);box-shadow:0 0 40px rgba(243,211,107,.45)}' +
    'h2{margin:0 0 8px;font:700 26px/1.2 ' + FONT + ';color:#f3d36b}' +
    'p{margin:0 0 10px}' +
    '.clock{font:700 40px/1.2 ' + FONT + ';font-variant-numeric:tabular-nums;margin:6px 0 10px}' +
    '.buttons{display:flex;flex-direction:column;gap:10px;margin-top:16px}' +
    'button{font:600 16px/1.2 ' + FONT + ';padding:12px 18px;border-radius:999px;border:1px solid #3a4270;background:#161a2e;' +
    'color:#f1f2f8;cursor:pointer;min-height:44px}' +
    'button.main{background:#f3d36b;border-color:#f3d36b;color:#0d0c22}' +
    'button:hover{filter:brightness(1.12)}button:focus-visible,a:focus-visible{outline:3px solid #fff;outline-offset:2px}' +
    'a{display:inline-block;margin-top:14px;color:#a6acc8;font-size:14px}a:hover{color:#f1f2f8}' +
    // A game whose own buttons are in the top right moves it down (or left) with
    // --cheetahmoon-clock-top / --cheetahmoon-clock-right on :root.
    '.next{position:fixed;top:calc(var(--cheetahmoon-clock-top,6px) + env(safe-area-inset-top,0px));' +
    'right:calc(var(--cheetahmoon-clock-right,6px) + env(safe-area-inset-right,0px));' +
    'z-index:2147483646;pointer-events:none;user-select:none;display:flex;align-items:center;gap:5px;padding:3px 8px 3px 6px;' +
    'border-radius:999px;background:rgba(8,9,18,.5);color:#f1f2f8;font:600 12px/1.2 ' + FONT + ';font-variant-numeric:tabular-nums;opacity:.75}' +
    '.next i{width:8px;height:8px;border-radius:50%;background:#f3d36b}' +
    '.next[hidden]{display:none}' +
    '.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}' +
    '@media (prefers-reduced-motion:no-preference){.card{animation:pop .25s ease-out}' +
    '@keyframes pop{from{transform:scale(.92);opacity:0}}}';

  var hostEl = null;
  var root = null;
  var shown = null; // the pop-up or break screen on show, if any
  var focusBefore = null;

  function ensureRoot() {
    if (root) return root;
    hostEl = document.createElement('div');
    hostEl.setAttribute('data-cheetahmoon-breaks', '');
    root = hostEl.attachShadow ? hostEl.attachShadow({ mode: 'open' }) : hostEl;
    var style = document.createElement('style');
    style.textContent = CSS;
    root.appendChild(style);
    (document.body || document.documentElement).appendChild(hostEl);
    return root;
  }

  function el(tag, attrs, children) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'onclick') e.addEventListener('click', attrs[k]);
      else e.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }

  function tell(type) {
    try { window.dispatchEvent(new CustomEvent(type)); } catch (e) { /* very old browser */ }
  }

  function focusables(view) {
    return Array.prototype.slice.call(view.querySelectorAll('button,a[href]'));
  }

  function show(view) {
    if (shown === view) return;
    var was = shown;
    if (was && was.parentNode) was.parentNode.removeChild(was);
    shown = view;
    if (view) {
      if (!was) focusBefore = document.activeElement;
      ensureRoot().appendChild(view);
      var first = focusables(view)[0] || view.querySelector('.card');
      if (first) first.focus();
      if (!was) tell('cheetahmoon:pause');
    } else {
      if (focusBefore && focusBefore.focus) {
        try { focusBefore.focus(); } catch (e) { /* gone */ }
      }
      focusBefore = null;
      lastInput = Date.now();
      tell('cheetahmoon:resume');
    }
  }

  // While a pop-up's up, keys go to it and nothing else: Tab stays inside,
  // Escape doesn't close it (it needs an answer) and the game hears nothing.
  window.addEventListener('keydown', function (e) {
    if (!shown) return;
    var inside = e.composedPath && e.composedPath().indexOf(hostEl) >= 0;
    if (e.key === 'Tab') {
      var items = focusables(shown);
      if (items.length) {
        var at = items.indexOf(root.activeElement);
        var next = e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length;
        items[next].focus();
      }
      e.preventDefault();
    } else if (!inside || e.key === 'Escape') {
      e.preventDefault();
    }
    e.stopPropagation();
  }, true);
  ['keyup', 'keypress'].forEach(function (type) {
    window.addEventListener(type, function (e) {
      if (shown && !(e.composedPath && e.composedPath().indexOf(hostEl) >= 0)) { e.stopPropagation(); e.preventDefault(); }
    }, true);
  });

  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }
  function clock(secs) {
    var m = Math.floor(secs / 60), s = Math.floor(secs % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function act(fn) {
    return function () {
      var s = parsePlay(readCookie('cm_play'));
      var next = fn(s, settings, nowSecs());
      if (next !== s) writeCookie('cm_play', formatPlay(next));
      tick();
    };
  }
  var doSnooze = act(snooze);
  var doKeepPlaying = act(keepPlaying);

  // A break the player chose: the screen shows the time left, and someone
  // who may dismiss reminders can come back early.
  var breakUntil = 0;
  var doTakeBreak = function () {
    var cfg = cleanSettings(settings);
    if (!cfg.canDismiss) return act(startBreak)();
    breakUntil = nowSecs() + cfg.break * MINUTE;
    tick();
  };
  function doBackEarly() {
    breakUntil = 0;
    act(keepPlaying)();
  }

  function settingsLink(cfg) {
    if (!cfg.canChange) return null;
    return el('a', { href: HOME + '/profile#breaks', target: '_blank', rel: 'noopener', text: 'Change break reminders' });
  }

  function card(label, children, full) {
    return el('div', { class: 'cover' + (full ? ' full' : '') }, [
      el('div', { class: 'card', role: full ? 'alertdialog' : 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'cm-break-title', 'aria-describedby': 'cm-break-text', tabindex: '-1' }, children),
    ]);
  }

  function reminderView(minutes, cfg, s) {
    var buttons = [el('button', { type: 'button', class: 'main', text: 'Take a break', onclick: doTakeBreak })];
    if (canSnooze(s, cfg)) buttons.push(el('button', { type: 'button', text: plural(cfg.snooze, 'more minute'), onclick: doSnooze }));
    buttons.push(el('button', { type: 'button', text: 'Keep playing', onclick: doKeepPlaying }));
    return card('Time for a break', [
      el('span', { class: 'moon', 'aria-hidden': 'true' }),
      el('h2', { id: 'cm-break-title', text: 'Time for a break?' }),
      el('p', { id: 'cm-break-text', text: "You've been playing for " + plural(minutes, 'minute') + '. Have a stretch, get a drink of water or look out of the window. ' + plural(cfg.break, 'minute') + ' away starts the clock again.' }),
      el('div', { class: 'buttons' }, buttons),
      settingsLink(cfg),
    ]);
  }

  function warningView(cfg, s) {
    var text = el('p', { id: 'cm-break-text' });
    var buttons = [el('button', { type: 'button', class: 'main', text: 'Take my break now', onclick: doTakeBreak })];
    if (canSnooze(s, cfg)) buttons.push(el('button', { type: 'button', text: plural(cfg.snooze, 'more minute'), onclick: doSnooze }));
    buttons.push(el('button', { type: 'button', text: "OK, I'll finish up", onclick: function () { warnHidden = s.due; tick(); } }));
    var view = card('Break time soon', [
      el('span', { class: 'moon', 'aria-hidden': 'true' }),
      el('h2', { id: 'cm-break-title', text: 'Break time soon!' }),
      text,
      el('div', { class: 'buttons' }, buttons),
    ]);
    view._update = function (left) {
      text.textContent = "You've played for " + plural(cfg.play, 'minute') + '. Finish what you\u2019re doing: your break starts in ' + clock(left) + '.';
    };
    return view;
  }

  function breakView(cfg, canEnd) {
    var count = el('div', { class: 'clock', 'aria-hidden': 'true' });
    var spoken = el('p', { class: 'sr', 'aria-live': 'polite' });
    var view = card('Break time', [
      el('span', { class: 'moon', 'aria-hidden': 'true' }),
      el('h2', { id: 'cm-break-title', text: 'Break time!' }),
      el('p', { id: 'cm-break-text', text: 'Have a stretch, get a drink of water, or go and see someone. The games will be ready when you get back.' }),
      count,
      spoken,
      canEnd ? el('div', { class: 'buttons' }, [el('button', { type: 'button', text: "I'm back", onclick: doBackEarly })]) : null,
      canEnd ? settingsLink(cfg) : null,
    ], true);
    var lastSpoken = -1;
    view._update = function (left) {
      count.textContent = clock(left);
      var mins = Math.ceil(left / 60);
      if (mins !== lastSpoken) { lastSpoken = mins; spoken.textContent = 'Back in ' + plural(mins, 'minute') + '.'; }
    };
    return view;
  }

  // --- The countdown in the corner of live games ---------------------------
  //
  // A live game says so with <meta name="cheetahmoon-game" content="live">
  // (or window.CheetahMoon = { live: true } before this loads). The player
  // turns it on in their settings (`clock`); it's off to start with.

  function isLive() {
    if (early.live === true) return true;
    var meta = document.querySelector('meta[name="cheetahmoon-game"]');
    return Boolean(meta && String(meta.getAttribute('content')).trim().toLowerCase() === 'live');
  }

  var nextEl = null;
  var placedTop = 6;
  function showCountdown() {
    var cfg = cleanSettings(settings);
    var left = cfg.clock && !shown && isLive() ? untilBreak(parsePlay(readCookie('cm_play')), cfg, nowSecs()) : null;
    if (left === null) {
      if (nextEl) nextEl.hidden = true;
      return;
    }
    if (!nextEl) {
      nextEl = el('div', { class: 'next', 'aria-hidden': 'true', title: 'Time to your next break' }, [el('i'), el('span')]);
      ensureRoot().appendChild(nextEl);
    }
    nextEl.hidden = false;
    nextEl.lastChild.textContent = countdown(left);
    placeCountdown();
  }

  // The corner is often where a game keeps its own buttons, or the top bar's
  // "Sign in", so the clock sits just below whatever's there (and moves back
  // up when it's gone, as top bars do during play). A game can place it
  // itself with --cheetahmoon-clock-top on :root instead.
  function inTheWay(e, vw, vh) {
    if (!e || e === document.documentElement || e === document.body || e === hostEl) return false;
    var r = e.getBoundingClientRect();
    return r.width < vw * 0.6 || r.height < vh * 0.6; // not the page or a full-screen picture behind it
  }

  function placeCountdown() {
    var rootStyle = getComputedStyle(document.documentElement);
    if (rootStyle.getPropertyValue('--cheetahmoon-clock-top').trim()) { nextEl.style.top = ''; placedTop = 6; return; }
    var vw = window.innerWidth, vh = window.innerHeight;
    var right = parseFloat(rootStyle.getPropertyValue('--cheetahmoon-clock-right')) || 6;
    var box = nextEl.getBoundingClientRect();
    var top = 6, inset = Math.max(0, box.top - placedTop); // the notch, if any
    for (var tries = 0; tries < 4; tries++) {
      var lowest = -1;
      var y = inset + top + box.height / 2;
      [vw - right - 4, vw - right - box.width / 2, vw - right - box.width + 4].forEach(function (x) {
        var e = document.elementFromPoint(x, y);
        if (inTheWay(e, vw, vh)) lowest = Math.max(lowest, e.getBoundingClientRect().bottom);
      });
      if (lowest < 0 || lowest - inset > vh / 3) break;
      top = Math.ceil(lowest - inset) + 4;
    }
    placedTop = top;
    nextEl.style.top = 'calc(' + top + 'px + env(safe-area-inset-top,0px))';
  }

  // --- Each look ----------------------------------------------------------

  var busyFlag = early.busy === true;
  var warnHidden = -1; // the reminder whose warning was put away
  var views = {}; // the view on show for each kind, kept while it applies

  function keep(kind, key, make) {
    if (!views[kind] || views[kind]._key !== key) {
      views[kind] = make();
      views[kind]._key = key;
    }
    return views[kind];
  }

  function tick() {
    try { look(); } finally { showCountdown(); }
  }

  function look() {
    report();
    var now = nowSecs();
    var cfg = cleanSettings(settings);
    var before = readCookie('cm_play');
    var result = step(parsePlay(before), cfg, now, playing() && !shown, busyFlag);
    var after = formatPlay(result.state);
    if (after !== before) writeCookie('cm_play', after);
    var s = result.state;

    if (result.show === 'lock') {
      breakUntil = 0;
      var lockV = keep('lock', 'lock' + s.due, function () { return breakView(cfg, false); });
      lockV._update(result.remaining);
      return show(lockV);
    }
    if (breakUntil > now && cfg.canDismiss) {
      var mine = keep('break', 'break' + breakUntil, function () { return breakView(cfg, true); });
      mine._update(breakUntil - now);
      return show(mine);
    }
    if (breakUntil && breakUntil <= now) {
      // The break's done: a fresh stretch starts when they play again.
      breakUntil = 0;
      writeCookie('cm_play', '');
      return show(null);
    }
    if (result.show === 'warning' && warnHidden !== s.due) {
      var warn = keep('warning', 'warn' + s.due + '.' + s.snoozes, function () { return warningView(cfg, s); });
      warn._update(result.remaining);
      return show(warn);
    }
    if (result.show === 'reminder') {
      return show(keep('reminder', 'rem' + s.due + '.' + cfg.canChange, function () {
        return reminderView(minutesPlayed(s, now), cfg, s);
      }));
    }
    show(null);
  }

  early.breaks = {
    // Mid-level or mid-battle in a live game: a reminder waits until it's over.
    busy: function (on) {
      var was = busyFlag;
      busyFlag = Boolean(on);
      if (was !== busyFlag) tick();
    },
    // Whether a pop-up or break screen is up (the game should stay paused).
    showing: function () { return Boolean(shown); },
    // Minutes played without a break, in this browser.
    minutes: function () { return minutesPlayed(parsePlay(readCookie('cm_play')), nowSecs()); },
    settings: function () { return cleanSettings(settings); },
    // Ask for the player's settings again (after they're changed).
    refresh: function () { writeCookie('cm_breaks', ''); loadSettings(); },
  };

  function start() {
    loadSettings();
    tick();
    setInterval(function () { loadSettings(); tick(); }, TICK_MS);
    // While a countdown's on show, keep it moving.
    setInterval(function () { if (shown && shown._update) tick(); else showCountdown(); }, 1000);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    window.addEventListener('blur', tick);
    window.addEventListener('pageshow', tick);
  }

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
