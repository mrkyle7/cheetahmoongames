// The fetch the authorization server uses for agents' client_id metadata
// documents and their keys (jwks_uri). Agents are anyone on the internet, so:
// https only, no redirects, public hostnames only, 5 seconds at most. The
// library adds the rest: it refuses connections to private and special-use
// addresses, checked on the connected socket (so DNS can't be swapped after
// the check), and caps the body (64 KB, provider.js).

import { isPublicHostname } from './provider.js';

export function createSafeFetch(inner = globalThis.fetch) {
  return async function safeFetch(url, options = {}) {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password || !isPublicHostname(u.hostname)) {
      throw new Error('only public https URLs are fetched');
    }
    const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(5_000)]) : AbortSignal.timeout(5_000);
    const response = await inner(u.href, { ...options, redirect: 'manual', signal });
    if (response.status >= 300 && response.status < 400) throw new Error('redirects are not followed');
    return response;
  };
}
