// Settings from the environment. A setting that's missing or broken never
// stops the service starting: `problems` lists what's wrong, and the app then
// answers 503 everywhere but /health (see app.js). Nothing here is ever
// logged with its value.

const DEFAULT_ISSUER = 'https://auth.cheetahmoongames.com';
const NOT_SET = 'not-set'; // Terraform's placeholder for a secret not filled in yet

// JSON.parse's errors quote the text, which may be a secret: say only that it
// isn't JSON.
function parseJson(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('not valid JSON');
  }
}

function present(value) {
  return typeof value === 'string' && value.trim() !== '' && value.trim() !== NOT_SET;
}

function origin(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) {
    throw new Error('must be https');
  }
  return u.origin;
}

// The games whose MCP servers take this issuer's tokens: one MCP URL each,
// e.g. https://bartenders.cheetahmoongames.com/mcp. Empty until a game is
// ready, so nothing can be signed in to.
function parseResources(raw) {
  if (!present(raw)) return [];
  const list = raw.trim().startsWith('[') ? parseJson(raw) : raw.split(',');
  const out = [];
  for (const entry of list) {
    const value = typeof entry === 'string' ? { url: entry } : entry;
    const url = new URL(String(value.url).trim());
    if (url.protocol !== 'https:' || url.search || url.hash || url.pathname === '/') {
      throw new Error('a resource is an https MCP URL with a path');
    }
    out.push({
      url: url.href,
      origin: url.origin,
      name: typeof value.name === 'string' ? value.name : url.hostname,
      // The agent plays as one of the player's Bartenders AI bots, chosen on
      // the consent page, never as the player (the token's bot_id).
      bots: value.bots === true,
    });
  }
  return out;
}

// The ES256 keys that sign access tokens: a JWKS of private keys, each with a
// kid. Made by scripts/make-keys.js.
function parseJwks(raw) {
  const jwks = parseJson(raw);
  if (!jwks || !Array.isArray(jwks.keys) || jwks.keys.length === 0) throw new Error('no keys');
  for (const key of jwks.keys) {
    if (key.kty !== 'EC' || key.crv !== 'P-256' || !key.d || !key.kid) throw new Error('each key is a private P-256 key with a kid');
  }
  return { keys: jwks.keys.map((k) => ({ ...k, alg: 'ES256', use: 'sig' })) };
}

// Keys that sign the provider's cookies, newest first.
function parseCookieKeys(raw) {
  const keys = raw.trim().startsWith('[') ? parseJson(raw) : raw.split(',');
  const clean = keys.map((k) => String(k).trim()).filter(Boolean);
  if (clean.length === 0 || clean.some((k) => k.length < 32)) throw new Error('each cookie key is at least 32 characters');
  return clean;
}

// Agents shown as "Verified" (a badge and their logo) on the consent page:
// {"agent.example": {"name": "Example", "logo": "https://agent.example/logo.png"}}.
// Never a gate: any agent may ask.
function parseVerified(raw) {
  if (!present(raw)) return {};
  const map = parseJson(raw);
  const out = {};
  for (const [host, info] of Object.entries(map || {})) {
    out[host.toLowerCase()] = {
      name: typeof info?.name === 'string' ? info.name : host,
      logo: typeof info?.logo === 'string' && info.logo.startsWith('https://') ? info.logo : null,
    };
  }
  return out;
}

export function loadConfig(env = process.env) {
  const problems = [];
  const config = {
    port: Number(env.PORT) || 8080,
    issuer: DEFAULT_ISSUER,
    // The home page: where players sign in, and where Connected agents is.
    accountsUrl: 'https://cheetahmoongames.com',
    // Bartenders holds the accounts: it says whether a login cookie's player
    // may connect an agent (not signed out, blocked, deleted or a child).
    bartendersUrl: 'https://bartenders.cheetahmoongames.com',
    keysDbUrl: present(env.KEYS_SUPABASE_URL) ? env.KEYS_SUPABASE_URL : '',
    keysDbKey: present(env.KEYS_SUPABASE_KEY) ? env.KEYS_SUPABASE_KEY : '',
    poppyEnabled: env.POPPY_ENABLED === 'true',
    resources: [],
    jwks: null,
    cookieKeys: null,
    databaseUrl: present(env.OAUTH_DATABASE_URL) ? env.OAUTH_DATABASE_URL : '',
    databaseCa: present(env.OAUTH_DATABASE_CA) ? env.OAUTH_DATABASE_CA : '',
    verified: {},
    problems,
  };
  const step = (name, fn) => {
    try {
      fn();
    } catch (err) {
      problems.push(`${name}: ${err.message}`);
    }
  };
  step('ISSUER', () => { if (present(env.ISSUER)) config.issuer = origin(env.ISSUER); });
  step('ACCOUNTS_URL', () => { if (present(env.ACCOUNTS_URL)) config.accountsUrl = origin(env.ACCOUNTS_URL); });
  step('BARTENDERS_URL', () => { if (present(env.BARTENDERS_URL)) config.bartendersUrl = origin(env.BARTENDERS_URL); });
  step('OAUTH_RESOURCES', () => { config.resources = parseResources(env.OAUTH_RESOURCES); });
  step('OAUTH_VERIFIED_AGENTS', () => { config.verified = parseVerified(env.OAUTH_VERIFIED_AGENTS); });
  step('OAUTH_JWKS', () => {
    if (!present(env.OAUTH_JWKS)) throw new Error('not set');
    config.jwks = parseJwks(env.OAUTH_JWKS);
  });
  step('OAUTH_COOKIE_KEYS', () => {
    if (!present(env.OAUTH_COOKIE_KEYS)) throw new Error('not set');
    config.cookieKeys = parseCookieKeys(env.OAUTH_COOKIE_KEYS);
  });
  if (!config.databaseUrl && env.OAUTH_MEMORY_STORE !== 'true') problems.push('OAUTH_DATABASE_URL: not set');
  return config;
}
