import type { RateBucket, RateLimitStore } from "../../src/modules/auth/rate-limit";

/**
 * In-memory RateLimitStore for tests.
 *
 * The public Jukir endpoints use the shared Prisma bucket store in production, so tests
 * that boot the real router must inject this instead: otherwise repeated requests from
 * 127.0.0.1 would count against the live per-IP limit and start returning 429.
 */
export function createMemoryRateStore(): RateLimitStore & { buckets: Map<string, RateBucket> } {
  const buckets = new Map<string, RateBucket>();
  return {
    buckets,
    async withAccountLock<T>(_key: string, action: () => Promise<T>): Promise<T> {
      return action();
    },
    async read(key, now) {
      const bucket = buckets.get(key);
      return bucket && bucket.expiresAt > now ? bucket : null;
    },
    async increment(key, now, windowMs, limit) {
      const current = buckets.get(key);
      if (!current || current.expiresAt <= now) {
        const next: RateBucket = { count: 1, expiresAt: new Date(now.getTime() + windowMs) };
        buckets.set(key, next);
        return next;
      }
      current.count = Math.min(current.count + 1, limit + 1);
      return current;
    },
  };
}
