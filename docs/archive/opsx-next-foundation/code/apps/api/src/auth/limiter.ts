// Small in-process sliding-window limiter for sign-in and MFA attempts. Per-account lockout is also stored in the
// database (users.locked_until), so restarting the API doesn't reset an account under attack.

export class Limiter {
  private readonly hits = new Map<string, number[]>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** Records an attempt; returns false when the key is over its limit. */
  hit(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) this.prune(now);
    return recent.length <= this.max;
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  private prune(now: number): void {
    for (const [k, v] of this.hits) if (v.every((t) => now - t >= this.windowMs)) this.hits.delete(k);
  }
}

export const loginByIp = new Limiter(30, 15 * 60_000);
export const loginByEmail = new Limiter(10, 15 * 60_000);
export const mfaBySession = new Limiter(5, 5 * 60_000);
export const LOCK_AFTER_FAILURES = 10;
export const LOCK_MINUTES = 15;
