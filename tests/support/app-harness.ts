import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { SignJWT } from "jose";
import { createApp } from "../../src/app";
import { prismaAuthStore } from "../../src/modules/auth/store";
import type { RateLimitStore, RateBucket } from "../../src/modules/auth/rate-limit";
import type { AuthStore, PreRecord, SessionRecord, UserRecord } from "../../src/modules/auth/store";
import { MemoryReportsStore } from "../../src/modules/reports/store";
import { createMemoryStore } from "./memory-store";

/**
 * Boots the real application entrypoint (`createApp`) against isolated in-memory
 * stores, so route registration and the full middleware chain are exercised
 * exactly as production wires them. No database, no storage, no network.
 */
export const config = {
  secret: Buffer.alloc(32, 13),
  origin: "http://localhost:5173",
  secure: false,
};

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

/** Fixed-window rate limiter held in memory; mirrors the Prisma store contract. */
class MemoryRateLimitStore implements RateLimitStore {
  private buckets = new Map<string, RateBucket>();

  async withAccountLock<T>(_key: string, action: () => Promise<T>): Promise<T> {
    return action();
  }

  async read(key: string, now: Date): Promise<RateBucket | null> {
    const bucket = this.buckets.get(key);
    if (!bucket) return null;
    if (bucket.expiresAt <= now) {
      this.buckets.delete(key);
      return null;
    }
    return bucket;
  }

  async increment(key: string, now: Date, windowMs: number, limit: number): Promise<RateBucket> {
    const existing = await this.read(key, now);
    const bucket: RateBucket = existing
      ? { ...existing, count: existing.count + 1 }
      : { count: 1, expiresAt: new Date(now.getTime() + windowMs) };
    this.buckets.set(key, bucket);
    return bucket;
  }
}

export function createAppHarness() {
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

  const masterStore = createMemoryStore();
  const reportsStore = new MemoryReportsStore();

  const app = createApp({
    authStore,
    authConfig: config,
    rateLimitStore: new MemoryRateLimitStore(),
    masterStore,
    reportsStore,
    signUrl: async key => `https://signed.example.test/${encodeURIComponent(key)}`,
  });

  const server = createServer(app).listen(0);

  const url = (path: string) => {
    const address = server.address();
    assert(address && typeof address !== "string");
    return `http://127.0.0.1:${address.port}${path}`;
  };

  async function session(role: "ADMIN" | "MASYARAKAT" = "ADMIN") {
    const userId = randomUUID();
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
    let body: unknown = null;
    try { body = await response.json(); } catch { body = null; }
    return { status: response.status, body };
  }

  return { server, call, session, authStore, masterStore, reportsStore };
}

/**
 * Builds the application with production-equivalent wiring: the real Prisma auth
 * store and no store overrides, so every module falls back to its Prisma
 * implementation exactly as `src/server.ts` does.
 *
 * Constructing the stores opens no connection, and every probe below is answered
 * by middleware or by request validation before any query is issued, so this
 * helper never touches a database or object storage.
 */
export function createProductionWiredHarness() {
  const app = createApp({
    authStore: prismaAuthStore,
    authConfig: config,
  });

  const server = createServer(app).listen(0);

  const url = (path: string) => {
    const address = server.address();
    assert(address && typeof address !== "string");
    return `http://127.0.0.1:${address.port}${path}`;
  };

  async function call(method: string, path: string) {
    const response = await fetch(url(path), {
      method,
      headers: { "content-type": "application/json", origin: config.origin },
    });
    let body: unknown = null;
    try { body = await response.json(); } catch { body = null; }
    return { status: response.status, body };
  }

  return { server, call };
}
