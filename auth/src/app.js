// auth.cheetahmoongames.com: the authorization server every game's MCP
// server trusts. See README.md in this folder.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createProvider } from './provider.js';
import { consentRoutes, UID } from './consent.js';
import { createLimiter } from './limits.js';
import { createSafeFetch } from './safefetch.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, '..', 'public');

// Paths of the discovery documents, each answered only while POPPY_ENABLED
// is on (404 while off), so agents don't try the site before it's ready.
const DISCOVERY = ['/.well-known/oauth-authorization-server', '/.well-known/openid-configuration'];

export function createApp({ config, store, accounts, fetchImpl = globalThis.fetch }) {
  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');

  // Not /healthz: Cloud Run's front end keeps that path for itself and answers
  // 404 on run.app URLs, so the deploy check could never reach us.
  app.get('/health', (req, res) => res.json({ ok: true }));

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    // The consent page must never be framed (clickjacking).
    res.set('Content-Security-Policy', "frame-ancestors 'none'");
    res.set('X-Frame-Options', 'DENY');
    next();
  });

  // A setting missing or broken (a bad key, say): answer 503, but keep
  // running, so /health and the rest of the site are unaffected.
  if (config.problems.length) {
    app.use((req, res) => res.status(503).json({ error: 'The agent sign-in service is not set up yet.' }));
    return app;
  }

  const limiter = createLimiter({ limit: 60, windowMs: 60_000 });
  const cimdLimiter = createLimiter({ limit: 30, windowMs: 60_000 });
  const provider = createProvider({ config, store, fetchImpl: createSafeFetch(fetchImpl), cimdLimiter });

  // Endpoints an agent calls directly, limited per address.
  const endpointLimiter = createLimiter({ limit: 120, windowMs: 60_000 });
  app.use(['/oauth/token', '/oauth/device_authorization', '/oauth/revoke'], (req, res, next) => {
    const key = `ep:${req.ip}`;
    if (endpointLimiter.take(key)) return next();
    res.set('Retry-After', String(endpointLimiter.retryAfter(key))).status(429).json({ error: 'slow_down' });
  });

  app.get('/consent/:uid', (req, res, next) => {
    if (!UID.test(req.params.uid)) return next();
    res.set('Cache-Control', 'no-store');
    res.sendFile(path.join(PUBLIC, 'consent.html'));
  });
  app.use(consentRoutes({ config, provider, store, accounts, limiter }));

  app.get(DISCOVERY, (req, res, next) => {
    if (!config.poppyEnabled) return res.status(404).json({ error: 'not_found' });
    res.set('Access-Control-Allow-Origin', '*');
    // RFC 8414's path for an issuer without a path is the same document.
    req.url = '/.well-known/openid-configuration';
    next();
  });

  app.get('/', (req, res) => res.redirect(302, config.accountsUrl + '/'));

  app.use(provider.callback());
  app.locals.provider = provider;
  return app;
}
