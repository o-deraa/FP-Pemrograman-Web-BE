import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { createMasterRouter } from "../../src/modules/master";
import type { MasterStore } from "../../src/modules/master/store";
import type { AuthStore, PreRecord, SessionRecord, UserRecord } from "../../src/modules/auth/store";
import { createMemoryRateStore } from "./rate-store";

export const config = { secret: Buffer.alloc(32, 13), origin: "http://localhost:5173", secure: false };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

/**
 * Boots the real master router against a supplied store plus an in-memory auth store, so
 * every test goes through the genuine CSRF, session, and role middleware instead of
 * stubbing them.
 */
export function createHarness(store: MasterStore, rateStore = createMemoryRateStore()) {
  const sessions = new Map<string, SessionRecord>();
  const users = new Map<string, UserRecord>();
  const pre = new Map<string, PreRecord>();

  const authStore: AuthStore = {
    async getSession(id) { return sessions.get(id) ?? null; },
    async rotateSession() { return false; },
    async getPre(id) { return pre.get(id) ?? null; },
    async rotatePre() { return false; },
    async putPre(id, tokenHash, expiresAt) { pre.set(id, { idHash: id, tokenHash, expiresAt }); },
    async findUser() { return null; },
    async getUser(id) { return users.get(id) ?? null; },
    async register() { return null; },
    async login() { return false; },
    async logoutSession() { return false; },
    async logoutPre() { return false; },
  };

  const app = express();
  app.use(express.json({ limit: "100kb" }));
  // A memory rate store keeps the public Jukir limit from counting against the real
  // per-IP buckets, which every test would otherwise share.
  app.use("/api/v1", createMasterRouter({ authStore, authConfig: config, store, rateStore }));
  const server = createServer(app).listen(0);

  const url = (path: string) => {
    const address = server.address();
    assert(address && typeof address !== "string");
    return `http://127.0.0.1:${address.port}${path}`;
  };

  async function sessionFor(userId: string, role: "ADMIN" | "MASYARAKAT" = "ADMIN") {
    users.set(userId, {
      id: userId,
      name: role === "ADMIN" ? "Admin Uji" : "Warga Uji",
      email: `${userId}@example.test`,
      role,
      passwordHash: "not-a-real-hash",
    });
    const jti = randomBytes(32).toString("hex");
    const csrfToken = randomBytes(32).toString("hex");
    sessions.set(digest(jti), {
      jtiHash: digest(jti),
      userId,
      csrfTokenHash: digest(csrfToken),
      expiresAt: new Date(Date.now() + 600_000),
      revokedAt: null,
    });
    const jwt = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(userId)
      .setJti(jti)
      .setIssuer("jaga-parkir")
      .setAudience("jaga-parkir-api")
      .setIssuedAt()
      .setExpirationTime("15m")
      .sign(config.secret);
    return { userId, cookie: `jp_session=${jwt}`, token: csrfToken };
  }

  async function session(role: "ADMIN" | "MASYARAKAT" = "ADMIN") {
    return sessionFor(randomUUID(), role);
  }

  async function call(
    method: string,
    path: string,
    options: { cookie?: string; token?: string; body?: unknown } = {},
  ) {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (options.cookie) headers.cookie = options.cookie;
    if (options.token) headers["x-csrf-token"] = options.token;
    headers.origin = config.origin;
    const response = await fetch(url(path), {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    let body: any = null;
    try { body = await response.json(); } catch { body = null; }
    return { status: response.status, body };
  }

  /** A pre-auth CSRF challenge: passes the CSRF check while carrying no session. */
  function preAuth() {
    const id = randomBytes(32).toString("hex");
    const token = randomBytes(32).toString("hex");
    pre.set(digest(id), {
      idHash: digest(id),
      tokenHash: digest(token),
      expiresAt: new Date(Date.now() + 600_000),
    });
    return { cookie: `jp_csrf=${id}`, token };
  }

  return { server, call, session, sessionFor, preAuth, authStore, rateStore };
}
