'use strict';

// The temporary blocks on accounts (see account.js, destination()): a blocked
// player can still sign in, but lands on /blocked. Admins add and remove blocks
// on /admin.
//
// The list is one JSON file, blocks.json, in a bucket of the home page's own
// (BLOCKS_BUCKET; terraform/site.tf), so it survives restarts and is shared by
// every instance. Writes check the file's generation, so two admins can't
// overwrite each other. With no bucket set (local development) the list is kept
// in memory and starts with SEED.
//
// A blocked player is found by email, lower case. Nothing here is secret, but
// it is only ever shown to admins.

const API = 'https://storage.googleapis.com';
const TOKEN_URL = 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';
const OBJECT = 'blocks.json';
const FRESH_MS = 10_000; // the list is read again after this
const TIMEOUT_MS = 8_000;
const MAX_BLOCKS = 200;

// Used only until the first time an admin changes the list.
const SEED = [{ email: 'zeffenharrison@gmail.com', blockedAt: '2026-12-05T00:00:00.000Z', by: 'site' }];

function normalise(email) {
  const e = typeof email === 'string' ? email.trim().toLowerCase() : '';
  return e.length <= 254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(e) ? e : '';
}

function createBlocks({ env = {}, fetchImpl = globalThis.fetch, getToken, now = Date.now } = {}) {
  const bucket = (env.BLOCKS_BUCKET || '').trim();
  let memory = SEED.map((b) => ({ ...b }));
  let cache = null; // { list, generation, at }
  let token = null;

  async function accessToken() {
    if (getToken) return getToken();
    if (token && token.expires > now() + 60_000) return token.value;
    const res = await fetchImpl(TOKEN_URL, { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(5_000) });
    if (!res.ok) throw new Error(`metadata token: ${res.status}`);
    const t = await res.json();
    token = { value: t.access_token, expires: now() + t.expires_in * 1000 };
    return token.value;
  }

  async function gcs(url, init = {}) {
    return fetchImpl(url, {
      ...init,
      headers: { ...(init.headers || {}), Authorization: `Bearer ${await accessToken()}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  function clean(list) {
    return (Array.isArray(list) ? list : [])
      .map((b) => ({
        email: normalise(b && b.email),
        blockedAt: typeof (b && b.blockedAt) === 'string' ? b.blockedAt : '',
        by: typeof (b && b.by) === 'string' ? b.by.slice(0, 50) : '',
      }))
      .filter((b) => b.email);
  }

  // The list as saved, and the generation to write over. Throws if it can't be read.
  async function load(force = false) {
    if (!bucket) return { list: memory, generation: 0 };
    if (!force && cache && cache.at + FRESH_MS > now()) return cache;
    const res = await gcs(`${API}/storage/v1/b/${encodeURIComponent(bucket)}/o/${OBJECT}?alt=media`);
    if (res.status === 404) {
      cache = { list: SEED.map((b) => ({ ...b })), generation: 0, at: now() };
      return cache;
    }
    if (!res.ok) throw new Error(`read blocks: ${res.status}`);
    const data = await res.json();
    cache = { list: clean(data && data.blocked), generation: Number(res.headers.get('x-goog-generation')) || 0, at: now() };
    return cache;
  }

  async function save(list, generation) {
    if (!bucket) { memory = list; return; }
    const url = `${API}/upload/storage/v1/b/${encodeURIComponent(bucket)}/o?uploadType=media&name=${OBJECT}`
      + `&ifGenerationMatch=${generation}`;
    const res = await gcs(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ blocked: list }),
    });
    if (res.status === 412) { cache = null; const err = new Error('The list changed while you were editing it. Try again.'); err.conflict = true; throw err; }
    if (!res.ok) throw new Error(`save blocks: ${res.status}`);
    cache = null;
  }

  // Changes the list, once more if someone else changed it first.
  async function change(edit) {
    for (let attempt = 0; ; attempt++) {
      const { list, generation } = await load(true);
      const next = edit(list.map((b) => ({ ...b })));
      if (next === list) return list;
      try {
        await save(next, generation);
        return next;
      } catch (err) {
        if (!err.conflict || attempt >= 1) throw err;
      }
    }
  }

  return {
    persistent: Boolean(bucket),
    list: async () => (await load()).list,
    // Blocked? A list that can't be read blocks nobody, but is logged.
    async isBlocked(email) {
      const e = normalise(email);
      if (!e) return false;
      try {
        return (await load()).list.some((b) => b.email === e);
      } catch (err) {
        console.error(`blocks: couldn't read the list: ${err.message}`);
        return cache ? cache.list.some((b) => b.email === e) : false;
      }
    },
    async block(email, by) {
      const e = normalise(email);
      if (!e) throw Object.assign(new Error('Enter a valid email address.'), { invalid: true });
      return change((list) => {
        if (list.some((b) => b.email === e)) return list;
        if (list.length >= MAX_BLOCKS) throw Object.assign(new Error('Too many blocks.'), { invalid: true });
        return [...list, { email: e, blockedAt: new Date(now()).toISOString(), by: String(by || '').slice(0, 50) }];
      });
    },
    async unblock(email) {
      const e = normalise(email);
      if (!e) throw Object.assign(new Error('Enter a valid email address.'), { invalid: true });
      return change((list) => (list.some((b) => b.email === e) ? list.filter((b) => b.email !== e) : list));
    },
  };
}

module.exports = { createBlocks, normalise };
