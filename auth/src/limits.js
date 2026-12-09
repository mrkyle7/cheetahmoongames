// Fixed-window rate limits kept in memory (the service runs on one or two
// instances, so a limit is per instance: good enough to stop a flood).

export function createLimiter({ limit, windowMs, now = () => Date.now() }) {
  const windows = new Map(); // key -> { start, count }

  function sweep(t) {
    if (windows.size < 10_000) return;
    for (const [k, w] of windows) if (t - w.start >= windowMs) windows.delete(k);
  }

  // True if `key` may go ahead; counts it.
  function take(key) {
    const t = now();
    sweep(t);
    const w = windows.get(key);
    if (!w || t - w.start >= windowMs) {
      windows.set(key, { start: t, count: 1 });
      return true;
    }
    w.count += 1;
    return w.count <= limit;
  }

  // Seconds until `key` may go again.
  function retryAfter(key) {
    const w = windows.get(key);
    if (!w) return 0;
    return Math.max(1, Math.ceil((w.start + windowMs - now()) / 1000));
  }

  return { take, retryAfter };
}
