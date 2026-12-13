import assert from "node:assert/strict";
import { after, test } from "node:test";
import express from "express";
import { createServer } from "node:http";
import { SignJWT } from "jose";
import { createHash, randomBytes } from "node:crypto";
import { createAuthRouter, requireRole, requireSession, requireSessionCsrf } from "../src/modules/auth/routes";
import type { AuthStore, PreRecord, SessionRecord, UserRecord } from "../src/modules/auth/store";
import argon2 from "argon2";
import { requireAuthConfig, trustedProxyCidrs } from "../src/config/env";
import type { RateLimitStore } from "../src/modules/auth/rate-limit";

test("auth startup rejects missing or weak secrets", () => {
  assert.throws(() => requireAuthConfig({ JWT_SECRET: "REPLACE_ME", APP_ORIGIN: "http://localhost:5173" }), /JWT_SECRET/);
  assert.throws(() => requireAuthConfig({ JWT_SECRET: "abc", APP_ORIGIN: "http://localhost:5173" }), /JWT_SECRET/);
  assert.equal(requireAuthConfig({ JWT_SECRET: "00112233445566778899aabbccddeeff".repeat(2), APP_ORIGIN: "http://localhost:5173" }).secret.length, 32);
  assert.equal(requireAuthConfig({ JWT_SECRET: Buffer.from(Array.from({ length: 48 }, (_, i) => i % 2 ? 255 : 251)).toString("base64url"), APP_ORIGIN: "http://localhost:5173" }).secret.length, 48);
});

test("trusted proxy CIDRs reject broad or malformed entries", () => {
  assert.deepEqual(trustedProxyCidrs(undefined), []);
  assert.deepEqual(trustedProxyCidrs("127.0.0.1/32,::1/128"), ["127.0.0.1/32", "::1/128"]);
  for (const value of ["0.0.0.0/0", "::/0", "all", "loopback", "192.0.2.1", "192.0.2.1/33"]) {
    assert.throws(() => trustedProxyCidrs(value));
  }
});

const config = { secret: Buffer.alloc(32, 7), origin: "http://localhost:5173", secure: false };
const pre = new Map<string, PreRecord>();
const sessions = new Map<string, SessionRecord>();
const users = new Map<string, UserRecord>();
const store: AuthStore = {
  async getPre(id) { return pre.get(id) ?? null; },
  async rotatePre(id, tokenHash, expiresAt, now) { const row = pre.get(id); if (!row || row.expiresAt <= now) return false; row.tokenHash = tokenHash; row.expiresAt = expiresAt; return true; },
  async putPre(id, tokenHash, expiresAt) { pre.set(id, { idHash: id, tokenHash, expiresAt }); },
  async getSession(id) { return sessions.get(id) ?? null; },
  async rotateSession(id, tokenHash, now) { const row = sessions.get(id); if (!row || row.revokedAt || row.expiresAt <= now) return false; row.csrfTokenHash = tokenHash; return true; },
  async findUser(email) { return [...users.values()].find(u => u.email === email) ?? null; },
  async getUser(id) { return users.get(id) ?? null; },
  async register(id, hash, now, value) { const row = pre.get(id); if (!row || row.tokenHash !== hash || row.expiresAt <= now) return null; const user: UserRecord = { ...value, id: String(users.size + 1), role: "MASYARAKAT" }; users.set(user.id, user); return user; },
  async login(id, hash, now, session) { const row = pre.get(id); if (!row || row.tokenHash !== hash || row.expiresAt <= now) return false; pre.delete(id); sessions.set(session.jtiHash, { ...session, csrfTokenHash: null, revokedAt: null }); return true; },
  async logoutSession(id, hash, now, preId) { const row = sessions.get(id); if (!row || row.csrfTokenHash !== hash || row.revokedAt || row.expiresAt <= now) return false; row.revokedAt = now; row.csrfTokenHash = null; if (preId) pre.delete(preId); return true; },
  async logoutPre(id, hash, now) { const row = pre.get(id); if (!row || row.tokenHash !== hash || row.expiresAt <= now) return false; pre.delete(id); return true; },
};
const rateStore: RateLimitStore = {
  async withAccountLock(_key, action) { return action(); },
  async read() { return null; },
  async increment(_key, now, windowMs) { return { count: 1, expiresAt: new Date(now.getTime() + windowMs) }; },
};
const app = express();
app.use(express.json());
app.use("/api/v1/auth", createAuthRouter(store, config, rateStore));
app.get("/private", requireSession(store, config), requireRole("ADMIN", store), (_req, res) => res.json({ data: "allowed" }));
let writes = 0;
app.post("/private", requireSessionCsrf(store, config), requireSession(store, config), (_req, res) => { writes++; res.json({ data: "written" }); });
const server = createServer(app).listen(0);
after(() => server.close());

test("GET csrf issues a pre-auth challenge without caching", async () => {
  const address = server.address();
  assert(address && typeof address !== "string");
  const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/auth/csrf`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(response.headers.get("set-cookie") ?? "", /jp_csrf=.*HttpOnly.*Path=\/api\/v1.*SameSite=Lax/);
  assert.match((await response.json()).data.csrfToken, /^[a-f0-9]{64}$/);
});

const url = (path: string) => { const address = server.address(); assert(address && typeof address !== "string"); return `http://127.0.0.1:${address.port}${path}`; };
const csrf = async (cookie?: string) => {
  const response = await fetch(url("/api/v1/auth/csrf"), { headers: cookie ? { cookie } : {} });
  assert.equal(response.status, 200);
  return { token: (await response.json()).data.csrfToken as string, cookie: response.headers.get("set-cookie")?.split(";")[0] ?? cookie ?? "" };
};
const post = (route: string, cookie: string, token: string, body?: object, headers: Record<string, string> = {}) => fetch(url(`/api/v1/auth/${route}`), {
  method: "POST", headers: { origin: config.origin, cookie, "x-csrf-token": token, "content-type": "application/json", ...headers }, body: JSON.stringify(body ?? {}),
});

test("pre-auth challenge rotates and rejects a stale token", async () => {
  const first = await csrf();
  const rotated = await csrf(first.cookie);
  assert.equal(rotated.cookie, first.cookie);
  assert.notEqual(rotated.token, first.token);
  assert.equal((await post("logout", first.cookie, first.token)).status, 403);
  assert.equal((await post("logout", rotated.cookie, rotated.token)).status, 204);
});

test("register, login, session csrf, logout and replay", async () => {
  const challenge = await csrf();
  const body = { name: "Test Person", email: "person@example.test", password: "correct-password" };
  const registered = await post("register", challenge.cookie, challenge.token, body);
  assert.equal(registered.status, 201);
  assert.equal((await registered.json()).data.role, "MASYARAKAT");
  assert.equal((await post("login", challenge.cookie, challenge.token, { email: body.email, password: "wrong" })).status, 401);
  const login = await post("login", challenge.cookie, challenge.token, body);
  assert.equal(login.status, 200);
  const session = login.headers.get("set-cookie")!.split(";")[0];
  const profile = await fetch(url("/api/v1/auth/me"), { headers: { cookie: session } });
  assert.equal(profile.status, 200);
  assert.equal((await profile.json()).data.passwordHash, undefined);
  assert.equal((await post("logout", `${session}; ${challenge.cookie}`, challenge.token)).status, 403);
  const sessionChallenge = await csrf(session);
  assert.equal((await post("logout", session, sessionChallenge.token)).status, 204);
  assert.equal((await fetch(url("/api/v1/auth/me"), { headers: { cookie: session } })).status, 401);
});

test("register retains pre-auth token until login or rotation as specified", async () => {
  const challenge = await csrf();
  const suffix = randomBytes(6).toString("hex");
  for (const number of [1, 2]) {
    const result = await post("register", challenge.cookie, challenge.token, {
      name: "Fixture User", email: `contract-${suffix}-${number}@example.test`, password: "valid-password-123",
    });
    assert.equal(result.status, 201);
    assert.equal((await result.json()).data.role, "MASYARAKAT");
  }
});

test("consumed pre-auth challenge cannot be recreated by rotation", async () => {
  const challenge = await csrf();
  const user: UserRecord = { id: "race-user", name: "Race Test", email: "race@example.test", role: "MASYARAKAT", passwordHash: await argon2.hash("test-password") };
  users.set(user.id, user);
  const original = store.getPre;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let entered!: () => void;
  const seen = new Promise<void>(resolve => { entered = resolve; });
  let pauseOnce = true;
  store.getPre = async id => { const row = await original(id); if (pauseOnce) { pauseOnce = false; entered(); await gate; } return row; };
  try {
    const pending = fetch(url("/api/v1/auth/csrf"), { headers: { cookie: challenge.cookie } });
    await seen;
    assert.equal((await post("login", challenge.cookie, challenge.token, { email: user.email, password: "test-password" })).status, 200);
    release();
    const rotated = await pending;
    assert.equal(rotated.status, 200);
    assert.notEqual(rotated.headers.get("set-cookie")?.split(";")[0], challenge.cookie);
    assert.equal((await post("logout", challenge.cookie, challenge.token)).status, 403);
  } finally { release(); store.getPre = original; }
});

test("unrelated cookies do not break auth challenge", async () => {
  const challenge = await csrf();
  const response = await fetch(url("/api/v1/auth/csrf"), { headers: { cookie: `theme=dark; ${challenge.cookie}` } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie")?.split(";")[0], challenge.cookie);
});

test("origin and duplicate cookie fail closed", async () => {
  const challenge = await csrf();
  assert.equal((await post("logout", challenge.cookie, challenge.token, {}, { origin: "http://localhost:5173.attacker.test" })).status, 403);
  assert.equal((await post("logout", `${challenge.cookie}; ${challenge.cookie}`, challenge.token)).status, 403);
  assert.equal((await post("logout", challenge.cookie, challenge.token)).status, 204);
});

test("expired pre-auth challenge is rejected without creating an account", async () => {
  const challenge = await csrf();
  const key = createHash("sha256").update(challenge.cookie.slice("jp_csrf=".length)).digest("hex");
  const row = pre.get(key);
  assert(row);
  row.expiresAt = new Date(0);
  const before = users.size;
  const response = await post("register", challenge.cookie, challenge.token, { name: "Expired", email: "expired@example.test", password: "valid-password-123" });
  assert.equal(response.status, 403);
  assert.equal(users.size, before);
});

test("same-origin Referer works when Origin is absent", async () => {
  const challenge = await csrf();
  const response = await fetch(url("/api/v1/auth/logout"), {
    method: "POST", headers: { referer: `${config.origin}/form`, cookie: challenge.cookie, "x-csrf-token": challenge.token },
  });
  assert.equal(response.status, 204);
});

test("private write checks CSRF before authentication and makes no denied writes", async () => {
  const challenge = await csrf();
  const before = writes;
  const missing = await fetch(url("/private"), { method: "POST", headers: { origin: config.origin } });
  assert.equal(missing.status, 403);
  assert.equal((await missing.json()).error.code, "CSRF_INVALID");
  const unauthenticated = await fetch(url("/private"), { method: "POST", headers: { origin: config.origin, cookie: challenge.cookie, "x-csrf-token": challenge.token } });
  assert.equal(unauthenticated.status, 401);
  assert.equal(writes, before);
});

test("malformed signed-cookie algorithm is unauthenticated, not a database outage", async () => {
  const forged = `eyJhbGciOiJub25lIn0.e30.`;
  const response = await fetch(url("/api/v1/auth/me"), { headers: { cookie: `jp_session=${forged}` } });
  assert.equal(response.status, 401);
});

test("session lookup database outage fails closed", async () => {
  const user: UserRecord = { id: "outage-user", name: "Outage Test", email: "outage@example.test", role: "MASYARAKAT", passwordHash: await argon2.hash("test-password") };
  users.set(user.id, user);
  const challenge = await csrf();
  const login = await post("login", challenge.cookie, challenge.token, { email: user.email, password: "test-password" });
  assert.equal(login.status, 200);
  const session = login.headers.get("set-cookie")!.split(";")[0];
  const original = store.getSession;
  store.getSession = async () => { throw new Error("offline"); };
  try {
    const response = await fetch(url("/api/v1/auth/me"), { headers: { cookie: session } });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "DATABASE_UNAVAILABLE");
  } finally { store.getSession = original; }
});

test("active session rejects register and login with session CSRF", async () => {
  const user: UserRecord = { id: "active-user", name: "Active Test", email: "active@example.test", role: "MASYARAKAT", passwordHash: await argon2.hash("test-password") };
  users.set(user.id, user);
  const challenge = await csrf();
  const login = await post("login", challenge.cookie, challenge.token, { email: user.email, password: "test-password" });
  assert.equal(login.status, 200);
  const session = login.headers.get("set-cookie")!.split(";")[0];
  const challenge2 = await csrf(session);
  assert.equal((await post("register", session, challenge2.token, { name: "Other", email: "other@example.test", password: "test-password" })).status, 409);
  assert.equal((await post("login", session, challenge2.token, { email: user.email, password: "test-password" })).status, 409);
});

test("expired database session denies a still-signed JWT", async () => {
  const jti = randomBytes(32).toString("hex");
  const jwt = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setIssuer("jaga-parkir").setAudience("jaga-parkir-api").setSubject("expired-user").setJti(jti).setIssuedAt().setExpirationTime("15m").sign(config.secret);
  const key = createHash("sha256").update(jti).digest("hex");
  sessions.set(key, { jtiHash: key, userId: "expired-user", csrfTokenHash: null, expiresAt: new Date(0), revokedAt: null });
  try {
    assert.equal((await fetch(url("/api/v1/auth/me"), { headers: { cookie: `jp_session=${jwt}` } })).status, 401);
  } finally { sessions.delete(key); }
});

test("production config demands HTTPS and enables Secure cookies", () => {
  const secret = Buffer.from(Array.from({ length: 48 }, (_, i) => i + 1)).toString("base64url");
  assert.throws(() => requireAuthConfig({ JWT_SECRET: secret, NODE_ENV: "production", APP_ORIGIN: "http://example.test" }), /APP_ORIGIN/);
  assert.equal(requireAuthConfig({ JWT_SECRET: secret, NODE_ENV: "production", APP_ORIGIN: "https://example.test" }).secure, true);
});

test("role middleware rejects a valid non-admin session", async () => {
  const user: UserRecord = { id: "role-user", name: "Role Test", email: "role@example.test", role: "MASYARAKAT", passwordHash: await argon2.hash("test-password") };
  users.set(user.id, user);
  const challenge = await csrf();
  const login = await post("login", challenge.cookie, challenge.token, { email: user.email, password: "test-password" });
  assert.equal(login.status, 200);
  const session = login.headers.get("set-cookie")!.split(";")[0];
  assert.equal((await fetch(url("/private"), { headers: { cookie: session } })).status, 403);
});

test("session lifetime is 60 minutes (DEC-017)", async () => {
  const secret = "00112233445566778899aabbccddeeff".repeat(2);
  assert.equal(requireAuthConfig({ JWT_SECRET: secret, APP_ORIGIN: "http://localhost:5173", JWT_EXPIRES_IN: "60m" }).secret.length, 32);
  assert.throws(() => requireAuthConfig({ JWT_SECRET: secret, APP_ORIGIN: "http://localhost:5173", JWT_EXPIRES_IN: "15m" }), /JWT_EXPIRES_IN/);

  const user: UserRecord = { id: "ttl-user", name: "TTL Test", email: "ttl@example.test", role: "ADMIN", passwordHash: await argon2.hash("test-password") };
  users.set(user.id, user);
  const challenge = await csrf();
  const before = Date.now();
  const login = await post("login", challenge.cookie, challenge.token, { email: user.email, password: "test-password" });
  assert.equal(login.status, 200);

  // Cookie and body must both carry the 60 minute window, not the old 15 minute one.
  assert.match(login.headers.get("set-cookie") ?? "", /jp_session=.*Max-Age=3600/);
  const expiresAt = Date.parse((await login.json()).data.expiresAt as string);
  const minutes = (expiresAt - before) / 60_000;
  assert.ok(minutes > 59 && minutes < 61, `session should last about 60 minutes, got ${minutes}`);
});
