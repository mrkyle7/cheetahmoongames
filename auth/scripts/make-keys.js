#!/usr/bin/env node
// Prints new secrets for the auth service, to paste into Secret Manager. It
// never writes them to disk: pipe each straight into gcloud, e.g.
//
//   node scripts/make-keys.js jwks | gcloud secrets versions add auth-oauth-jwks --data-file=- --project bartenders-464918
//   node scripts/make-keys.js cookies | gcloud secrets versions add auth-oauth-cookie-keys --data-file=- --project bartenders-464918
//
// jwks:     a JWKS with one private ES256 key that signs access tokens.
// cookies:  two random keys that sign the service's own cookies.
//
// To rotate the signing key, add a new key in front of the old one (the old
// one keeps checking tokens it signed until they expire, 15 minutes), then
// drop the old one later: `node scripts/make-keys.js jwks --keep '<current JWKS>'`.

import crypto from 'node:crypto';

const [what, flag, keep] = process.argv.slice(2);

function jwks() {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' });
  const kid = crypto.createHash('sha256').update(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })).digest('base64url');
  const keys = [{ ...jwk, kid, alg: 'ES256', use: 'sig' }];
  if (flag === '--keep' && keep) keys.push(...JSON.parse(keep).keys.slice(0, 1));
  return JSON.stringify({ keys });
}

function cookies() {
  return JSON.stringify([crypto.randomBytes(32).toString('base64url'), crypto.randomBytes(32).toString('base64url')]);
}

if (what === 'jwks') process.stdout.write(jwks());
else if (what === 'cookies') process.stdout.write(cookies());
else {
  console.error('Usage: node scripts/make-keys.js jwks | cookies');
  process.exit(1);
}
