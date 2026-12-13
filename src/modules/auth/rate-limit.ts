import { createHmac } from "node:crypto";
import { Client } from "pg";
import { requireRuntimeDatabaseUrl } from "../../config/env";
import { db } from "../../lib/prisma";

export type RateBucket = { count: number; expiresAt: Date };
export interface RateLimitStore {
  withAccountLock<T>(key: string, action: () => Promise<T>): Promise<T>;
  read(key: string, now: Date): Promise<RateBucket | null>;
  increment(key: string, now: Date, windowMs: number, limit: number): Promise<RateBucket>;
}

export const prismaRateLimitStore: RateLimitStore = {
  async withAccountLock(key, action) {
    const client = new Client({ connectionString: requireRuntimeDatabaseUrl() });
    let inTransaction = false;
    try {
      await client.connect();
      await client.query("BEGIN");
      inTransaction = true;
      // A separate connection keeps the advisory lock while authStore.login uses its own transaction.
      await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [BigInt.asIntN(64, BigInt(`0x${key.slice(0, 16)}`)).toString()]);
      const result = await action();
      // The action commits its own transaction; COMMIT here only releases the lock,
      // so its failure must not turn a committed login into an error response that
      // would leave an unusable session row behind.
      await client.query("COMMIT").catch(() => undefined);
      inTransaction = false;
      return result;
    } catch (cause) {
      if (inTransaction) await client.query("ROLLBACK").catch(() => undefined);
      throw cause;
    } finally {
      // Closing the connection releases the session-level fallback lock on every path.
      await client.end().catch(() => undefined);
    }
  },
  async read(key, now) {
    return db().rateLimitBucket.findFirst({ where: { keyHash: key, expiresAt: { gt: now } }, select: { count: true, expiresAt: true } });
  },
  async increment(key, now, windowMs, limit) {
    const expiresAt = new Date(now.getTime() + windowMs);
    const rows = await db().$queryRaw<RateBucket[]>`
      INSERT INTO "RateLimitBucket" ("keyHash", "count", "expiresAt", "createdAt")
      VALUES (${key}, 1, ${expiresAt}, ${now})
      ON CONFLICT ("keyHash") DO UPDATE SET
        "count" = CASE WHEN "RateLimitBucket"."expiresAt" <= ${now} THEN 1
          ELSE LEAST("RateLimitBucket"."count" + 1, ${limit + 1}) END,
        "expiresAt" = CASE WHEN "RateLimitBucket"."expiresAt" <= ${now}
          THEN ${expiresAt} ELSE "RateLimitBucket"."expiresAt" END
      RETURNING "count", "expiresAt"
    `;
    return rows[0];
  },
};

export function rateKey(secret: Uint8Array, domain: "login-account" | "login-ip" | "register-ip" | "csrf-ip" | "public-jukir-ip" | "forgot-ip" | "forgot-email" | "reset-ip", identity: string): string {
  return createHmac("sha256", secret).update(`auth-rate:v1:${domain}:`).update(identity).digest("hex");
}

export async function cleanupExpiredRateBuckets(now = new Date()): Promise<number> {
  return db().$executeRaw`
    WITH expired AS (
      SELECT "keyHash" FROM "RateLimitBucket"
      WHERE "expiresAt" < ${now}
      ORDER BY "expiresAt"
      LIMIT 100 FOR UPDATE SKIP LOCKED
    )
    DELETE FROM "RateLimitBucket" WHERE "keyHash" IN (SELECT "keyHash" FROM expired)
  `;
}
