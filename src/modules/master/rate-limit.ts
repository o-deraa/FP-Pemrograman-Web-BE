import type { RequestHandler } from "express";
import type { AuthConfig } from "../auth/routes";
import { prismaRateLimitStore, rateKey, type RateLimitStore } from "../auth/rate-limit";
import { fail, limited } from "./respond";

/**
 * Per-IP rate limit for the anonymous Jukir lookup endpoints.
 *
 * Reuses the auth module's shared bucket store so one limit applies across instances.
 * The bucket key is an HMAC of the client IP, so raw addresses are never stored.
 */
export function publicRateLimit(
  config: AuthConfig,
  options: { windowMs: number; limit: number; store?: RateLimitStore },
): RequestHandler {
  const store = options.store ?? prismaRateLimitStore;
  return (req, res, next) => {
    void (async () => {
      const now = new Date();
      try {
        const bucket = await store.increment(
          rateKey(config.secret, "public-jukir-ip", req.ip ?? ""),
          now,
          options.windowMs,
          options.limit,
        );
        if (bucket.count <= options.limit) {
          next();
          return;
        }
        limited(res, bucket, now);
      } catch {
        if (!res.headersSent) fail(res, 503, "DATABASE_UNAVAILABLE", "Layanan pembatasan akses tidak tersedia.");
      }
    })();
  };
}
