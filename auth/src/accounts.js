// Who is at the consent page: the player signed in with the shared Cheetah
// Moon login cookie (`userjwt`, RS256, signed by Bartenders, for all of
// cheetahmoongames.com; see "Players and signing in" in ADDING_A_GAME.md).
//
// The cookie is checked here as games check it (the key from Bartenders'
// public_keys table, or the home page's /api/account/keys). Before an agent is
// connected, Bartenders is also asked (/userDetails, with the player's own
// cookie), because only it knows about sign-outs, blocks and deleted
// accounts. Child accounts, and a parent playing as one, may not connect
// agents.
//
// Never log the cookie or send it anywhere but Bartenders.

import crypto from 'node:crypto';

export const COOKIE_NAME = 'userjwt';
const KID = /^[0-9a-fA-F-]{36}$/;
const KEY_TTL_MS = 60 * 60 * 1000;
const MISSING_KEY_TTL_MS = 60 * 1000;

export function loginCookieValue(req) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === COOKIE_NAME) return part.slice(eq + 1).trim();
  }
  return null;
}

function decodePart(s) {
  try {
    const v = JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createAccounts({ accountsUrl, bartendersUrl, keysDbUrl = '', keysDbKey = '', fetchImpl = globalThis.fetch }) {
  const keys = new Map(); // kid -> { key, expires } (key null when unknown)
  const dbBase = keysDbUrl.replace(/\/+$/, '');

  async function keyFromDb(kid) {
    const r = await fetchImpl(`${dbBase}/rest/v1/public_keys?select=public_key&valid=eq.true&kid=eq.${encodeURIComponent(kid)}`, {
      headers: { apikey: keysDbKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(5_000),
    });
    if (!r.ok) throw new Error(`accounts database answered ${r.status}`);
    const rows = await r.json();
    const hex = Array.isArray(rows) && rows.length === 1 ? rows[0].public_key : null;
    if (typeof hex !== 'string' || !/^\\x[0-9a-fA-F]+$/.test(hex)) return null;
    const pem = Buffer.from(hex.slice(2), 'hex').toString('utf8');
    return pem.startsWith('-----BEGIN PUBLIC KEY-----') ? pem : null;
  }

  async function keyFromHome(kid) {
    const r = await fetchImpl(`${accountsUrl}/api/account/keys/${kid}`, {
      headers: { Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`accounts service answered ${r.status}`);
    const body = await r.json();
    return typeof body?.pem === 'string' ? body.pem : null;
  }

  async function publicKey(kid) {
    const cached = keys.get(kid);
    if (cached && cached.expires > Date.now()) return cached.key;
    let pem = null;
    if (dbBase && keysDbKey) {
      try {
        pem = await keyFromDb(kid);
      } catch (err) {
        console.error(`auth: couldn't read a signing key from the accounts database: ${err.message}`);
      }
    }
    if (!pem) pem = await keyFromHome(kid);
    const key = pem ? crypto.createPublicKey(pem) : null;
    keys.set(kid, { key, expires: Date.now() + (key ? KEY_TTL_MS : MISSING_KEY_TTL_MS) });
    return key;
  }

  // The cookie's claims if it's a valid login cookie, else null. Throws if
  // the key can't be had.
  async function verifyCookie(token) {
    if (typeof token !== 'string' || token.length > 8192) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const header = decodePart(parts[0]);
    const claims = decodePart(parts[1]);
    if (!header || !claims || header.alg !== 'RS256') return null;
    const kid = header.kid || claims.kid;
    if (typeof kid !== 'string' || !KID.test(kid)) return null;
    const key = await publicKey(kid);
    if (!key) return null;
    const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
    if (!ok) return null;
    if (typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now()) return null;
    if (typeof claims.id !== 'string' || typeof claims.sub !== 'string' || !claims.id || !claims.sub) return null;
    return claims;
  }

  // The player from the request's login cookie, checked locally only:
  // { id, name, childAccount } or null.
  async function quickPlayer(req) {
    const claims = await verifyCookie(loginCookieValue(req));
    if (!claims) return null;
    return {
      id: claims.id.toLowerCase(),
      name: claims.sub,
      childAccount: typeof claims.parent === 'string' && claims.parent !== '',
    };
  }

  // Whether this player may connect an agent now, asking Bartenders:
  // { ok: true, player } or { ok: false, reason }. reason is one of
  // 'signed_out', 'child_account', 'unavailable'.
  async function playerWhoMayConnect(req) {
    let player;
    try {
      player = await quickPlayer(req);
    } catch {
      return { ok: false, reason: 'unavailable' };
    }
    if (!player) return { ok: false, reason: 'signed_out' };
    if (player.childAccount) return { ok: false, reason: 'child_account' };
    let r;
    try {
      r = await fetchImpl(`${bartendersUrl}/userDetails`, {
        headers: { Accept: 'application/json', Cookie: `${COOKIE_NAME}=${loginCookieValue(req)}` },
        redirect: 'manual',
        signal: AbortSignal.timeout(25_000),
      });
    } catch {
      return { ok: false, reason: 'unavailable' };
    }
    if (r.status === 401 || r.status === 403 || r.status === 404) return { ok: false, reason: 'signed_out' };
    if (!r.ok) return { ok: false, reason: 'unavailable' };
    let details;
    try {
      details = await r.json();
    } catch {
      return { ok: false, reason: 'unavailable' };
    }
    if (!details || String(details.id).toLowerCase() !== player.id) return { ok: false, reason: 'signed_out' };
    if (details.managed === true || details.parent) return { ok: false, reason: 'child_account' };
    if (details.is_bot === true) return { ok: false, reason: 'signed_out' };
    return { ok: true, player: { id: player.id, name: typeof details.username === 'string' ? details.username : player.name } };
  }

  // Where to send a player who isn't signed in, coming back to `next` after.
  function loginUrl(next) {
    return `${accountsUrl}/login?next=${encodeURIComponent(next)}`;
  }

  // The player's active Bartenders AI bots ([{ id, name }]), asked of
  // Bartenders with their own login cookie, or null if it can't say. Only
  // ids and names leave this function.
  async function aiBots(req) {
    let r;
    try {
      r = await fetchImpl(`${bartendersUrl}/v1/ai-bots`, {
        headers: { Accept: 'application/json', Cookie: `${COOKIE_NAME}=${loginCookieValue(req)}` },
        redirect: 'manual',
        signal: AbortSignal.timeout(25_000),
      });
    } catch {
      return null;
    }
    if (r.status === 401 || r.status === 403) return [];
    if (!r.ok) return null;
    let body;
    try {
      body = await r.json();
    } catch {
      return null;
    }
    if (!body || !Array.isArray(body.bots)) return null;
    return body.bots
      .filter((b) => b && UUID_RE.test(String(b.id)) && typeof b.name === 'string')
      .map((b) => ({ id: String(b.id).toLowerCase(), name: b.name.slice(0, 40) }));
  }

  return { verifyCookie, quickPlayer, playerWhoMayConnect, loginUrl, aiBots, botsPage: `${bartendersUrl}/ai-bots` };
}
