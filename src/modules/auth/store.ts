import { db } from "../../lib/prisma";

export type UserRecord = { id: string; name: string; email: string; role: "ADMIN" | "MASYARAKAT"; passwordHash: string };
export type SessionRecord = { jtiHash: string; userId: string; csrfTokenHash: string | null; expiresAt: Date; revokedAt: Date | null };
export type PreRecord = { idHash: string; tokenHash: string; expiresAt: Date };

/**
 * Password-reset token operations, injected separately from `AuthStore` so existing test doubles
 * keep compiling unchanged and a reset test can supply its own fake. Implementations never receive
 * or return the raw token.
 */
export interface PasswordResetStore {
  /** Persists sha256(rawToken). Caller supplies the hash, never the token. */
  createReset(tokenHash: string, userId: string, expiresAt: Date, now: Date): Promise<void>;
  /** Returns the row only when unexpired and unused. */
  findUsableReset(tokenHash: string, now: Date): Promise<{ userId: string } | null>;
  /**
   * Single transaction: consume the token, replace the password hash, and revoke every session of
   * that user. Returns false when the token was already consumed, which makes the operation
   * safe against two concurrent submissions of the same link.
   */
  completeReset(
    tokenHash: string,
    userId: string,
    passwordHash: string,
    now: Date,
  ): Promise<boolean>;
}

export interface AuthStore {
  getSession(id: string): Promise<SessionRecord | null>;
  rotateSession(id: string, tokenHash: string, now: Date): Promise<boolean>;
  getPre(id: string): Promise<PreRecord | null>;
  rotatePre(id: string, tokenHash: string, expiresAt: Date, now: Date): Promise<boolean>;
  putPre(id: string, tokenHash: string, expiresAt: Date): Promise<void>;
  findUser(email: string): Promise<UserRecord | null>;
  getUser(id: string): Promise<UserRecord | null>;
  register(pre: string, tokenHash: string, now: Date, user: { name: string; email: string; passwordHash: string }): Promise<UserRecord | null>;
  login(pre: string, tokenHash: string, now: Date, session: { jtiHash: string; userId: string; expiresAt: Date }): Promise<boolean>;
  logoutSession(id: string, tokenHash: string, now: Date, pre?: string): Promise<boolean>;
  logoutPre(id: string, tokenHash: string, now: Date): Promise<boolean>;
}

export const prismaAuthStore: AuthStore = {
  async getSession(id) { return db().authSession.findUnique({ where: { jtiHash: id } }); },
  async rotateSession(id, tokenHash, now) {
    const result = await db().authSession.updateMany({ where: { jtiHash: id, revokedAt: null, expiresAt: { gt: now } }, data: { csrfTokenHash: tokenHash } });
    return result.count === 1;
  },
  async getPre(id) { return db().preAuthCsrf.findUnique({ where: { idHash: id } }); },
  async rotatePre(id, tokenHash, expiresAt, now) {
    const result = await db().preAuthCsrf.updateMany({ where: { idHash: id, expiresAt: { gt: now } }, data: { tokenHash, expiresAt } });
    return result.count === 1;
  },
  async putPre(id, tokenHash, expiresAt) {
    await db().preAuthCsrf.create({ data: { idHash: id, tokenHash, expiresAt } });
  },
  async findUser(email) { return db().user.findUnique({ where: { email } }); },
  async getUser(id) { return db().user.findUnique({ where: { id } }); },
  async register(pre, tokenHash, now, user) {
    return db().$transaction(async tx => {
      const rows = await tx.$queryRaw<Array<PreRecord>>`SELECT * FROM "PreAuthCsrf" WHERE "idHash" = ${pre} FOR UPDATE`;
      if (!rows[0] || rows[0].expiresAt <= now || rows[0].tokenHash !== tokenHash) return null;
      return tx.user.create({ data: { ...user, role: "MASYARAKAT" } });
    });
  },
  async login(pre, tokenHash, now, session) {
    return db().$transaction(async tx => {
      const rows = await tx.$queryRaw<Array<PreRecord>>`SELECT * FROM "PreAuthCsrf" WHERE "idHash" = ${pre} FOR UPDATE`;
      if (!rows[0] || rows[0].expiresAt <= now || rows[0].tokenHash !== tokenHash) return false;
      await tx.authSession.create({ data: { ...session, csrfTokenHash: null } });
      await tx.preAuthCsrf.delete({ where: { idHash: pre } });
      return true;
    });
  },
  async logoutSession(id, tokenHash, now, pre) {
    return db().$transaction(async tx => {
      const rows = await tx.$queryRaw<Array<SessionRecord>>`SELECT * FROM "AuthSession" WHERE "jtiHash" = ${id} FOR UPDATE`;
      const row = rows[0];
      if (!row || row.revokedAt || row.expiresAt <= now || row.csrfTokenHash !== tokenHash) return false;
      await tx.authSession.update({ where: { jtiHash: id }, data: { revokedAt: now, csrfTokenHash: null } });
      if (pre) await tx.preAuthCsrf.deleteMany({ where: { idHash: pre } });
      return true;
    });
  },
  async logoutPre(id, tokenHash, now) {
    return db().$transaction(async tx => {
      const rows = await tx.$queryRaw<Array<PreRecord>>`SELECT * FROM "PreAuthCsrf" WHERE "idHash" = ${id} FOR UPDATE`;
      if (!rows[0] || rows[0].expiresAt <= now || rows[0].tokenHash !== tokenHash) return false;
      await tx.preAuthCsrf.delete({ where: { idHash: id } });
      return true;
    });
  },
};
