// The admins' usage page (usage.html): who's playing what, when and for how
// long, in every game. The data is GET /api/admin/usage (see ../usage.js):
//
//   { players: [{ name, child }], sessions: [[player, game, started, ended,
//     seconds]], more }
//
// newest first, `player` being a place in `players`, times in seconds since
// 1970. Everything's added up here, so days and hours are the admin's own.
// The sums (`summarise` and friends) are plain functions, so they run in
// Node (test/usage.test.js).
(function () {
  'use strict';

  // The subdomains whose names aren't just their words. Every game on the
  // home page is named from its card there.
  var NAMES = { home: 'Home page', claude: "Claude's Compaction" };

  function gameName(key, cards) {
    if (Object.prototype.hasOwnProperty.call(NAMES, key)) return NAMES[key];
    if (cards && cards[key]) return cards[key];
    return key.split('-').map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
  }

  // 45 -> "45 sec", 3900 -> "1 h 5 min".
  function duration(secs) {
    if (secs <= 0) return '0 min';
    if (secs < 60) return Math.round(secs) + ' sec';
    var mins = Math.round(secs / 60);
    if (mins < 60) return mins + ' min';
    var h = Math.floor(mins / 60);
    return h.toLocaleString('en-GB') + ' h' + (mins % 60 ? ' ' + (mins % 60) + ' min' : '');
  }

  function midnight(ms) { var d = new Date(ms); d.setHours(0, 0, 0, 0); return d; }
  function addDays(date, n) { var d = new Date(date); d.setDate(d.getDate() + n); return d; }

  // The first moment of a period of `days` that ends today.
  function periodStart(now, days) { return addDays(midnight(now), 1 - days); }

  // A sitting's play, shared over the hours it covers: [{ at, seconds }].
  function byHour(started, ended, seconds) {
    var out = [];
    var length = ended - started;
    if (length <= 0) return [{ at: started * 1000, seconds: seconds }];
    var at = started * 1000;
    var end = ended * 1000;
    while (at < end) {
      var next = new Date(at);
      next.setMinutes(60, 0, 0);
      var to = Math.min(end, next.getTime());
      out.push({ at: at, seconds: seconds * (to - at) / 1000 / length });
      at = to;
    }
    return out;
  }

  // Whether a sitting's still going: its last report came lately. They come
  // every two minutes (break.js), so someone who's just left counts a while.
  function isNow(ended, now) { return now / 1000 - ended < 180; }

  // Everything the page shows, for `days` up to `now`; `game` (a key) and
  // `player` (a place in the list) narrow it down.
  function summarise(data, opts) {
    var from = periodStart(opts.now, opts.days);
    var weekly = opts.days > 31;
    var slots = [];
    var slotOf = {}; // midnight -> its bar
    for (var i = 0; i < opts.days; i++) {
      var day = addDays(from, i);
      if (!weekly || i % 7 === 0) slots.push({ start: day, end: day, seconds: 0 });
      slots[slots.length - 1].end = day;
      slotOf[day.getTime()] = slots[slots.length - 1];
    }
    var hours = [];
    for (var h = 0; h < 24; h++) hours.push({ hour: h, seconds: 0 });
    var games = {};
    var players = {};
    var sittings = [];
    var total = 0;

    data.sessions.forEach(function (s) {
      if (opts.game && s[1] !== opts.game) return;
      if (opts.player != null && s[0] !== opts.player) return;
      var mine = 0;
      byHour(s[2], s[3], s[4]).forEach(function (part) {
        var slot = slotOf[midnight(part.at).getTime()];
        if (!slot) return; // before the period
        slot.seconds += part.seconds;
        hours[new Date(part.at).getHours()].seconds += part.seconds;
        mine += part.seconds;
      });
      if (!mine) return;
      total += mine;
      add(games, s[1], s[0], mine, s[3]);
      add(players, s[0], s[1], mine, s[3]);
      sittings.push({ player: s[0], game: s[1], started: s[2], ended: s[3], seconds: s[4] });
    });

    return {
      total: total,
      slots: slots,
      weekly: weekly,
      hours: hours,
      games: ranked(games),
      players: ranked(players),
      sittings: sittings,
    };
  }

  function add(map, key, other, seconds, last) {
    var m = map[key] || (map[key] = { key: key, seconds: 0, sittings: 0, last: 0, others: {} });
    m.seconds += seconds;
    m.sittings += 1;
    m.last = Math.max(m.last, last);
    m.others[other] = (m.others[other] || 0) + seconds;
  }

  // Most played first. `others`: the players of a game, or a player's games,
  // most played first.
  function ranked(map) {
    return Object.keys(map).map(function (k) {
      var m = map[k];
      m.others = Object.keys(m.others).sort(function (a, b) { return m.others[b] - m.others[a]; });
      return m;
    }).sort(function (a, b) { return b.seconds - a.seconds; });
  }

  // A round number of minutes or hours at or above the tallest bar.
  function scaleTop(seconds) {
    var steps = [2, 10, 20, 30, 60, 120, 240, 360, 480, 720, 1200, 2400, 6000, 12000, 24000, 60000, 120000];
    for (var i = 0; i < steps.length; i++) if (seconds <= steps[i] * 60) return steps[i] * 60;
    return seconds;
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { isNow: isNow, gameName: gameName, duration: duration, periodStart: periodStart, byHour: byHour, summarise: summarise, scaleTop: scaleTop };
    return;
  }

  // --- The page ------------------------------------------------------------

  function $(id) { return document.getElementById(id); }
  function el(tag, attrs, children) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'onclick') e.addEventListener('click', attrs[k]);
      else e.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { e.append(c); });
    return e;
  }
  function plural(n, word) { return n.toLocaleString('en-GB') + ' ' + word + (n === 1 ? '' : 's'); }
  function format(options) {
    var f = new Intl.DateTimeFormat('en-GB', options);
    return function (d) { return f.format(d); };
  }
  var dayShort = format({ day: 'numeric', month: 'short' });
  var dayLong = format({ weekday: 'short', day: 'numeric', month: 'short' });
  var clock = format({ hour: '2-digit', minute: '2-digit' });
  function when(secs) {
    var d = new Date(secs * 1000);
    var today = midnight(Date.now()).getTime();
    var on = midnight(d).getTime();
    var name = on === today ? 'Today' : on === addDays(new Date(today), -1).getTime() ? 'Yesterday' : dayLong(d);
    return name + ', ' + clock(d);
  }
  function lastPlayed(secs) { return isNow(secs, Date.now()) ? el('td', {}, [el('span', { class: 'now', text: 'Playing now' })]) : when(secs); }
  function hourName(h) { return (h < 10 ? '0' : '') + (h % 24) + ':00'; }

  var data = null;
  var cards = {};
  var loadedDays = 0;
  var asked = 0; // the latest request: an older one's answer is ignored
  var shownSittings = 25;

  function say(text) { $('error').textContent = text || ''; }

  function ask(path, options) {
    return fetch(path, Object.assign({ headers: { Accept: 'application/json' } }, options)).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (body) {
        return { ok: r.ok, status: r.status, body: body };
      });
    });
  }

  // The names on the home page's cards, by subdomain.
  function loadCards() {
    return fetch('/').then(function (r) { return r.text(); }).then(function (html) {
      var page = new DOMParser().parseFromString(html, 'text/html');
      page.querySelectorAll('a.game[href]').forEach(function (a) {
        var title = a.querySelector('h2');
        try {
          if (title) cards[new URL(a.href).hostname.split('.')[0]] = title.textContent.trim();
        } catch (e) { /* not a game's link */ }
      });
    }).catch(function () { /* the names are guessed instead */ });
  }

  function show(id) {
    ['loading', 'locked', 'signin', 'usage'].forEach(function (x) { $(x).hidden = x !== id; });
  }

  // `quiet`: the page bringing itself up to date.
  function load(quiet) {
    quiet = quiet === true;
    var days = Number($('period').value);
    if (!quiet) say('');
    if (!quiet && data && days <= loadedDays) return draw();
    if (quiet) days = Math.max(days, loadedDays);
    var mine = ++asked;
    if (quiet) { /* nothing to show for it */ } else if (data) $('usage').setAttribute('aria-busy', 'true');
    else show('loading');
    // A day over, for what was played before midnight and ended after.
    return ask('/api/admin/usage?days=' + Math.min(366, days + 1)).catch(function () { return { status: 0, body: {} }; }).then(function (r) {
      if (mine !== asked) return;
      $('usage').removeAttribute('aria-busy');
      if (r.ok) {
        data = r.body;
        loadedDays = days;
        fillFilters();
        show('usage');
        return draw();
      }
      if (r.status === 403 && r.body.locked) return show('locked');
      if (r.status === 401) return show('signin');
      if (quiet) return; // it'll ask again in a minute
      if (!data) show(null);
      say(r.body.error || "Couldn't load usage. Please try again in a minute.");
      if (r.status !== 403) $('error').append(' ', el('button', { type: 'button', class: 'link', text: 'Try again', onclick: load }));
    });
  }

  function option(value, text) { return el('option', { value: value, text: text }); }
  function playerName(i) { return data.players[i].name; }

  // Fill a list, keeping what's picked. Left alone if nothing's new, as it
  // may be open.
  function fill(select, all, options) {
    var key = JSON.stringify(options);
    if (select._key === key) return;
    select._key = key;
    var picked = select.value;
    select.replaceChildren.apply(select, [option('', all)].concat(options.map(function (o) { return option(o[0], o[1]); })));
    select.value = picked;
    if (select.selectedIndex < 0) select.value = '';
  }

  function fillFilters() {
    var keys = {};
    data.sessions.forEach(function (s) { keys[s[1]] = true; });
    if ($('game').value) keys[$('game').value] = true;
    fill($('game'), 'Every game', Object.keys(keys).map(function (g) { return [g, gameName(g, cards)]; })
      .sort(function (a, b) { return a[1].localeCompare(b[1]); }));
    // By name: a player's place in the list changes as people play.
    fill($('player'), 'Everyone', data.players.map(function (p) { return [p.name, p.name]; })
      .sort(function (a, b) { return a[1].localeCompare(b[1]); }));
  }

  // The picked player's place in the list, or null for everyone.
  function pickedPlayer() {
    var name = $('player').value;
    if (!name) return null;
    return data.players.findIndex(function (p) { return p.name === name; });
  }

  // Columns with a tooltip each. `items`: { label (under it, or ''), name, seconds }.
  function columns(box, items, title) {
    var top = scaleTop(Math.max.apply(null, items.map(function (i) { return i.seconds; })));
    var tip = el('div', { class: 'tip', hidden: '' });
    var plot = el('div', { class: 'plot', role: 'list', 'aria-label': title });
    items.forEach(function (item) {
      var bar = el('div', { class: 'bar' });
      bar.style.height = item.seconds ? 'max(2px, ' + (100 * item.seconds / top) + '%)' : '0';
      var col = el('div', { class: 'col', role: 'listitem', tabindex: item.seconds ? '0' : '-1', 'aria-label': item.name + ': ' + duration(item.seconds) }, [bar]);
      if (item.label) col.append(el('span', { class: 'tick', 'aria-hidden': 'true', text: item.label }));
      function on() {
        tip.replaceChildren(el('strong', { text: duration(item.seconds) }), el('span', { text: item.name }));
        tip.hidden = false;
        var x = col.offsetLeft + col.offsetWidth / 2;
        var half = tip.offsetWidth / 2;
        tip.style.left = Math.max(half, Math.min(plot.offsetWidth - half, x)) + 'px';
      }
      function off() { tip.hidden = true; }
      col.addEventListener('pointerenter', on);
      col.addEventListener('pointerleave', off);
      col.addEventListener('focus', on);
      col.addEventListener('blur', off);
      plot.append(col);
    });
    plot.append(tip);
    box.replaceChildren(
      el('div', { class: 'scale', 'aria-hidden': 'true' }, [el('span', { text: duration(top) }), el('span', { text: duration(top / 2) }), el('span', { text: '0' })]),
      plot
    );
  }

  function row(cells) {
    return el('tr', {}, cells.map(function (c, i) {
      return c instanceof Node ? c : el(i ? 'td' : 'th', i ? { text: c } : { scope: 'row', text: c });
    }));
  }

  // The first cell: a name that filters the page, over a bar of its share.
  function nameCell(name, share, onclick, badge) {
    var fill = el('span', { class: 'fill' });
    fill.style.width = Math.max(1, 100 * share) + '%';
    var button = el('button', { type: 'button', class: 'pick', text: name, title: 'Show only ' + name, onclick: onclick });
    return el('th', { scope: 'row' }, [button].concat(badge ? [el('span', { class: 'badge', text: badge })] : [], [el('span', { class: 'track', 'aria-hidden': 'true' }, [fill])]));
  }

  function pick(id, value) {
    return function () { $(id).value = value; shownSittings = 25; draw(); $(id).focus(); };
  }

  function draw() {
    var days = Number($('period').value);
    var opts = { now: Date.now(), days: days, game: $('game').value, player: pickedPlayer() };
    var s = summarise(data, opts);
    var none = !s.sittings.length;
    $('none').hidden = !none;
    $('charts').hidden = none;
    $('more').hidden = !data.more;
    $('clear').hidden = !opts.game && opts.player == null;
    $('total').textContent = duration(s.total);
    $('players').textContent = s.players.length.toLocaleString('en-GB');
    $('sittings').textContent = s.sittings.length.toLocaleString('en-GB');
    $('average').textContent = none ? '0 min' : duration(s.total / s.sittings.length);
    if (none) return;

    $('daysTitle').textContent = s.weekly ? 'Play each week' : 'Play each day';
    $('daysChart').hidden = days === 1; // one bar says no more than the total
    var every = Math.ceil(s.slots.length / 6);
    columns($('daysPlot'), s.slots.map(function (d, i) {
      var name = s.weekly && d.end > d.start ? dayShort(d.start) + ' to ' + dayShort(d.end) : dayLong(d.start);
      return { label: i % every === 0 ? dayShort(d.start) : '', name: name, seconds: d.seconds };
    }), $('daysTitle').textContent);
    columns($('hoursPlot'), s.hours.map(function (h) {
      return { label: h.hour % 6 === 0 ? hourName(h.hour) : '', name: hourName(h.hour) + ' to ' + hourName(h.hour + 1), seconds: h.seconds };
    }), 'Play by time of day');

    $('gamesBody').replaceChildren.apply($('gamesBody'), s.games.map(function (g) {
      return row([
        nameCell(gameName(g.key, cards), g.seconds / s.games[0].seconds, pick('game', g.key)),
        duration(g.seconds), String(g.others.length), String(g.sittings), lastPlayed(g.last),
      ]);
    }));
    $('playersBody').replaceChildren.apply($('playersBody'), s.players.map(function (p) {
      return row([
        nameCell(playerName(p.key), p.seconds / s.players[0].seconds, pick('player', playerName(p.key)), data.players[p.key].child ? 'Child' : ''),
        duration(p.seconds), gameName(p.others[0], cards), String(p.sittings), lastPlayed(p.last),
      ]);
    }));
    $('sittingsBody').replaceChildren.apply($('sittingsBody'), s.sittings.slice(0, shownSittings).map(function (x) {
      return row([playerName(x.player), gameName(x.game, cards), when(x.started) + ' to ' + (isNow(x.ended, Date.now()) ? 'now' : clock(new Date(x.ended * 1000))), duration(x.seconds)]);
    }));
    var left = s.sittings.length - shownSittings;
    $('showMore').hidden = left <= 0;
    $('showMore').textContent = 'Show ' + plural(Math.min(left, 100), 'more session');
  }

  function start() {
    ['period', 'game', 'player'].forEach(function (id) {
      $(id).addEventListener('change', function () { shownSittings = 25; load(); });
    });
    $('clear').addEventListener('click', function () { $('game').value = ''; $('player').value = ''; shownSittings = 25; draw(); $('period').focus(); });
    $('showMore').addEventListener('click', function () { shownSittings += 100; draw(); });
    $('unlock').addEventListener('click', function () {
      say('');
      $('unlock').disabled = true;
      ask('/api/admin/unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trust: $('trust').checked }) }).catch(function () { return { ok: false, body: {} }; }).then(function (r) {
        $('unlock').disabled = false;
        if (!r.ok) return say(r.body.error || "Couldn't send the email. Please try again.");
        $('lockedText').textContent = "We've emailed you a link. Open it in this browser within an hour.";
        $('unlock').textContent = 'Send it again';
      });
    });

    // Keep it up to date while someone's looking, but not under their pointer
    // or keyboard.
    function refresh() {
      if (!data || $('usage').hidden || document.visibilityState !== 'visible') return;
      if ($('charts').contains(document.activeElement) || document.querySelector('.tip:not([hidden])')) return;
      load(true);
    }
    setInterval(refresh, 60 * 1000);
    document.addEventListener('visibilitychange', refresh);

    // Opened from the emailed link: /admin/usage#unlock=<token>, and
    // &trust=1 if they chose to trust the device.
    var link = new URLSearchParams(location.hash.slice(1));
    var token = link.get('unlock');
    var unlocked = Promise.resolve(null);
    if (token) {
      history.replaceState(null, '', location.pathname);
      unlocked = ask('/api/admin/unlock/confirm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token, trust: link.get('trust') === '1' }) })
        .then(function (r) { return r.ok ? null : r.body.error; })
        .catch(function () { return "Couldn't unlock the page. Please try again."; });
    }
    var named = loadCards();
    unlocked.then(function (problem) {
      return named.then(load).then(function () { if (problem) say(problem); });
    });
  }

  start();
})();
