import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import express from "express";
import { createServer } from "node:http";
import { createAuthRouter } from "../src/modules/auth/routes";
import { rateKey } from "../src/modules/auth/rate-limit";
import { createHash } from "node:crypto";
import type { AuthStore, PreRecord, UserRecord } from "../src/modules/auth/store";
import argon2 from "argon2";
import type { RateLimitStore } from "../src/modules/auth/rate-limit";

const config = { secret: Buffer.alloc(32, 7), origin: "http://localhost:5173", secure: false };
const pre = new Map<string, PreRecord>();
const store: AuthStore = {
  async getPre(id) { return pre.get(id) ?? null; },
  async rotatePre(id, tokenHash, expiresAt, now) { const row = pre.get(id); if (!row || row.expiresAt <= now) return false; row.tokenHash = tokenHash; row.expiresAt = expiresAt; return true; },
  async putPre(id, tokenHash, expiresAt) { pre.set(id, { idHash: id, tokenHash, expiresAt }); },
  async getSession() { return null; }, async rotateSession() { return false; },
  async findUser() { return null; }, async getUser() { return null; },
  async register() { return null; }, async login() { return false; },
  async logoutSession() { return false; }, async logoutPre() { return false; },
};
const buckets = new Map<string, { count: number; expiresAt: Date }>();
beforeEach(() => { buckets.clear(); pre.clear(); });
const rateStore: RateLimitStore = {
  async withAccountLock(_key, action) { return action(); },
  async read(key, now) { const row = buckets.get(key); return row && row.expiresAt > now ? row : null; },
  async increment(key, now, windowMs, limit) {
    const old = buckets.get(key);
    const row = old && old.expiresAt > now ? { count: Math.min(old.count + 1, limit + 1), expiresAt: old.expiresAt } : { count: 1, expiresAt: new Date(now.getTime() + windowMs) };
    buckets.set(key, row);
    return row;
  },
};
const app = express();
app.use(express.json());
app.use("/api/v1/auth", createAuthRouter(store, config, rateStore));
const server = createServer(app).listen(0);
after(() => server.close());
const url = (path: string) => { const address = server.address(); assert(address && typeof address !== "string"); return `http://127.0.0.1:${address.port}/api/v1/auth/${path}`; };
const login = (body: object = {}) => fetch(url("login"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("login IP allows 30 attempts and rejects the 31st with retry-after", async () => {
  for (let i = 0; i < 30; i++) assert.equal((await login()).status, 403);
  const response = await login();
  assert.equal(response.status, 429);
  assert.equal((await response.json()).error.code, "RATE_LIMITED");
  assert.match(response.headers.get("retry-after") ?? "", /^[1-9]\d*$/);
});

test("registration IP rejects the sixth request before CSRF validation", async () => {
  const register = () => fetch(url("register"), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  for (let i = 0; i < 5; i++) assert.equal((await register()).status, 403);
  const response = await register();
  assert.equal(response.status, 429);
  assert.equal((await response.json()).error.code, "RATE_LIMITED");
});

test("CSRF IP rejects the 61st request before issuing a challenge", async () => {
  for (let i = 0; i < 60; i++) assert.equal((await fetch(url("csrf"))).status, 200);
  const response = await fetch(url("csrf"));
  assert.equal(response.status, 429);
  assert.equal((await response.json()).error.code, "RATE_LIMITED");
  assert.equal(response.headers.get("set-cookie"), null);
});

test("account failures lock after ten independent of the IP bucket", async () => {
  const email = "  CASE@example.test  ";
  const key = rateKey(config.secret, "login-account", email.trim().toLowerCase());
  const challenge = await fetch(url("csrf"));
  const cookie = challenge.headers.get("set-cookie")!.split(";")[0];
  const csrfToken = (await challenge.json()).data.csrfToken as string;
  const attempt = () => fetch(url("login"), { method: "POST", headers: { origin: config.origin, cookie, "x-csrf-token": csrfToken, "content-type": "application/json" }, body: JSON.stringify({ email, password: "wrong" }) });
  for (let i = 0; i < 9; i++) assert.equal((await attempt()).status, 401);
  assert.equal((await attempt()).status, 429);
  assert.equal(buckets.get(key)?.count, 10);
  assert.equal((await attempt()).status, 429);
  assert.equal(buckets.get(key)?.count, 10);
  assert.notEqual(key, rateKey(config.secret, "login-ip", "127.0.0.1"));
  assert.notEqual(key, createHash("sha256").update(email.trim().toLowerCase()).digest("hex"));
});

test("untrusted forwarding headers do not split the default IP bucket", async () => {
  const forwarded = (ip: string) => fetch(url("login"), { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: "{}" });
  for (let i = 0; i < 30; i++) assert.equal((await forwarded(`192.0.2.${i + 1}`)).status, 403);
  assert.equal((await forwarded("198.51.100.1")).status, 429);
});

test("expired fixed window starts a new count without changing other buckets", async () => {
  const key = rateKey(config.secret, "login-ip", "fixed-test");
  const old = new Date(Date.now() - 1);
  buckets.set(key, { count: 31, expiresAt: old });
  const row = await rateStore.increment(key, new Date(), 900_000, 30);
  assert.equal(row.count, 1);
  assert(row.expiresAt > old);
});

test("a valid login queued behind the tenth failure is locked out across routers", async () => {
  const email = "concurrent@example.test";
  const user: UserRecord = { id: "concurrent", name: "Concurrent", email, role: "MASYARAKAT", passwordHash: await argon2.hash("correct-password") };
  const originalFind = store.findUser;
  const originalLogin = store.login;
  const originalLock = rateStore.withAccountLock;
  store.findUser = async () => user;
  let committed = 0;
  store.login = async () => { committed++; return true; };
  const locks = new Map<string, Promise<void>>();
  let queued!: () => void;
  const secondEntered = new Promise<void>(resolve => { queued = resolve; });
  rateStore.withAccountLock = async (key, action) => {
    const previous = locks.get(key);
    if (previous) queued();
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    locks.set(key, pending);
    if (previous) await previous;
    try { return await action(); } finally { release(); if (locks.get(key) === pending) locks.delete(key); }
  };
  const second = express();
  second.use(express.json());
  second.use("/api/v1/auth", createAuthRouter(store, config, rateStore));
  const otherServer = createServer(second).listen(0);
  try {
    const key = rateKey(config.secret, "login-account", email);
    buckets.set(key, { count: 9, expiresAt: new Date(Date.now() + 900_000) });
    const challenges = await Promise.all([fetch(url("csrf")), fetch(url("csrf"))]);
    const [first, next] = await Promise.all(challenges.map(async response => ({ cookie: response.headers.get("set-cookie")!.split(";")[0], token: (await response.json()).data.csrfToken as string })));
    const address = otherServer.address(); assert(address && typeof address !== "string");
    const request = (base: string, challenge: typeof first, password: string) => fetch(`${base}/api/v1/auth/login`, {
      method: "POST", headers: { origin: config.origin, cookie: challenge.cookie, "x-csrf-token": challenge.token, "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    let entered!: () => void;
    let release!: () => void;
    const inFailure = new Promise<void>(resolve => { entered = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const originalIncrement = rateStore.increment;
    rateStore.increment = async (bucketKey, now, windowMs, limit) => {
      if (bucketKey === key) { entered(); await gate; }
      return originalIncrement(bucketKey, now, windowMs, limit);
    };
    try {
      const failure = request(url("").replace(/\/api\/v1\/auth\/$/, ""), first, "wrong");
      await inFailure;
      const valid = request(`http://127.0.0.1:${address.port}`, next, "correct-password");
      await secondEntered;
      release();
      assert.equal((await failure).status, 429);
      const denied = await valid;
      assert.equal(denied.status, 429);
      assert.match(denied.headers.get("retry-after") ?? "", /^[1-9]\d*$/);
      assert.equal(committed, 0);
    } finally { release(); rateStore.increment = originalIncrement; }
  } finally { store.findUser = originalFind; store.login = originalLogin; rateStore.withAccountLock = originalLock; otherServer.close(); }
});

test("account lock outage fails closed before any login commit", async () => {
  const original = rateStore.withAccountLock;
  rateStore.withAccountLock = async () => { throw new Error("offline"); };
  try {
    const challenge = await fetch(url("csrf"));
    const response = await fetch(url("login"), { method: "POST", headers: { origin: config.origin, cookie: challenge.headers.get("set-cookie")!.split(";")[0], "x-csrf-token": (await challenge.json()).data.csrfToken, "content-type": "application/json" }, body: JSON.stringify({ email: "lock-error@example.test", password: "wrong" }) });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "DATABASE_UNAVAILABLE");
  } finally { rateStore.withAccountLock = original; }
});

test("rate store outage fails closed", async () => {
  const original = rateStore.increment;
  rateStore.increment = async () => { throw new Error("offline"); };
  try {
    const response = await fetch(url("csrf"));
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "DATABASE_UNAVAILABLE");
  } finally { rateStore.increment = original; }
});

test("failed response after a committed login never hands out a session cookie", async () => {
  const user: UserRecord = { id: "orphan-user", name: "Orphan Test", email: "orphan@example.test", role: "MASYARAKAT", passwordHash: await argon2.hash("orphan-password"), };
  const originalFind = store.findUser;
  const originalLogin = store.login;
  const originalLock = rateStore.withAccountLock;
  let committed = 0;
  store.findUser = async (email) => (email === user.email ? user : null);
  store.login = async () => { committed += 1; return true; };
  // Simulates the lock connection failing after the session transaction committed.
  rateStore.withAccountLock = async (_key, action) => { await action(); throw new Error("lock connection lost"); };
  try {
    const challenge = await fetch(url("csrf"));
    const response = await fetch(url("login"), { method: "POST", headers: { origin: config.origin, cookie: challenge.headers.get("set-cookie")!.split(";")[0], "x-csrf-token": (await challenge.json()).data.csrfToken, "content-type": "application/json" }, body: JSON.stringify({ email: user.email, password: "orphan-password" }) });
    assert.equal(committed, 1, "session transaction is expected to have committed");
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "DATABASE_UNAVAILABLE");
    const cookies = response.headers.getSetCookie();
    assert.deepEqual(cookies.filter(c => c.startsWith("jp_session=")), [], "no session cookie may be issued on a failed response");
  } finally { store.findUser = originalFind; store.login = originalLogin; rateStore.withAccountLock = originalLock; }
});

test("rate limiter bucket keys are opaque HMAC digests", async () => {
  const email = "opaque-probe@example.test";
  const ip = "203.0.113.77";
  const accountKey = rateKey(config.secret, "login-account", email);
  const ipBucketKey = rateKey(config.secret, "login-ip", ip);
  for (const key of [accountKey, ipBucketKey]) {
    assert.match(key, /^[a-f0-9]{64}$/);
    assert.ok(!key.includes(email) && !key.includes(ip) && !key.includes("@"));
  }
  assert.notEqual(accountKey, ipBucketKey, "domains must not share a key namespace");
  // Same secret and identity must hash identically on any instance.
  assert.equal(accountKey, rateKey(config.secret, "login-account", email));
  assert.notEqual(accountKey, rateKey(Buffer.alloc(32, 9), "login-account", email));
});
