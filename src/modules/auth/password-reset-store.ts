import { db } from "../../lib/prisma";
import type { PasswordResetStore } from "./store";

/**
 * Prisma-backed password-reset store. Kept in its own file and injected separately from the auth
 * store so the existing test doubles for `AuthStore` stay valid.
 *
 * Guarantees that matter for security:
 * - only the SHA-256 of a token is ever persisted; the raw token exists only in the email link.
 * - `completeReset` consumes the token and revokes sessions inside one transaction, so a password
 *   change can never leave a session authenticated against the old password.
 */
export const prismaPasswordResetStore: PasswordResetStore = {
  async createReset(tokenHash, userId, expiresAt) {
    await db().passwordResetToken.create({ data: { tokenHash, userId, expiresAt } });
  },

  async findUsableReset(tokenHash, now) {
    const row = await db().passwordResetToken.findFirst({
      where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
      select: { userId: true },
    });
    return row ?? null;
  },

  async completeReset(tokenHash, userId, passwordHash, now) {
    return db().$transaction(async (tx) => {
      // Consume first. `usedAt: null` in the filter makes a second concurrent submit a no-op
      // rather than a second password change.
      const consumed = await tx.passwordResetToken.updateMany({
        where: { tokenHash, userId, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) return false;
      await tx.user.update({ where: { id: userId }, data: { passwordHash } });
      // Every session of this user dies with the old password. Scoped by userId, so other users'
      // sessions are untouched.
      await tx.authSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      return true;
    });
  },
};
