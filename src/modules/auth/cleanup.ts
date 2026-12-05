import { db } from "../../lib/prisma";
import { cleanupExpiredRateBuckets } from "./rate-limit";

// Run in bounded batches; SKIP LOCKED lets multiple instances cooperate.
export async function cleanupExpiredAuthState(now = new Date()): Promise<{ pre: number; sessions: number }> {
  const pre = await db().$executeRaw`
    WITH expired AS (
      SELECT "idHash" FROM "PreAuthCsrf"
      WHERE "expiresAt" < ${now}
      ORDER BY "expiresAt"
      LIMIT 100 FOR UPDATE SKIP LOCKED
    )
    DELETE FROM "PreAuthCsrf" WHERE "idHash" IN (SELECT "idHash" FROM expired)
  `;
  const sessions = await db().$executeRaw`
    WITH expired AS (
      SELECT "jtiHash" FROM "AuthSession"
      WHERE "expiresAt" < ${now}
      ORDER BY "expiresAt"
      LIMIT 100 FOR UPDATE SKIP LOCKED
    )
    DELETE FROM "AuthSession" WHERE "jtiHash" IN (SELECT "jtiHash" FROM expired)
  `;
  return { pre, sessions };
}

export function startAuthCleanup(intervalMs = 60_000): NodeJS.Timeout {
  const timer = setInterval(() => {
    void Promise.allSettled([cleanupExpiredAuthState(), cleanupExpiredRateBuckets()]).then(results => {
      if (results.some(result => result.status === "rejected")) console.error("[auth] Cleanup state kedaluwarsa gagal.");
    });
  }, intervalMs);
  timer.unref();
  return timer;
}
