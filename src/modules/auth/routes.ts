import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Router, type Request, type Response, type RequestHandler } from "express";
import { SignJWT, jwtVerify, errors } from "jose";
import argon2 from "argon2";
import { prismaAuthStore, type AuthStore, type SessionRecord, type UserRecord } from "./store";
import { prismaRateLimitStore, rateKey, type RateLimitStore, type RateBucket } from "./rate-limit";
import {
  RATE_LIMIT_WINDOW_MS, SESSION_COOKIE_MAX_AGE_SECONDS, SESSION_TOKEN_MAX_AGE, SESSION_TTL_MS,
} from "../../constants/domain";

const token = () => randomBytes(32).toString("hex");
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const validToken = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
function matches(value: string, hash: string | null): boolean {
  return !!hash && /^[a-f0-9]{64}$/.test(hash) && timingSafeEqual(Buffer.from(digest(value), "hex"), Buffer.from(hash, "hex"));
}
const publicUser = ({ id, name, email, role }: UserRecord) => ({ id, name, email, role });
const error = (res: Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } });

export type AuthConfig = { secret: Uint8Array; origin: string; secure: boolean };
export function trustedOrigin(req: Request, origin: string): boolean {
  const raw = req.headers.origin ?? req.headers.referer;
  const header = req.headers.origin ? "origin" : "referer";
  if (req.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === header).length !== 1) return false;
  if (typeof raw !== "string" || raw === "null" || raw.includes(",")) return false;
  try {
    const url = new URL(raw);
    if (url.username || url.password || !["http:", "https:"].includes(url.protocol)) return false;
    if (req.headers.origin && (url.href !== `${origin}/` || raw !== origin)) return false;
    return url.origin === origin;
  } catch { return false; }
}
function cookies(req: Request): { session?: string; pre?: string; malformed: boolean } {
  const headers = req.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === "cookie");
  if (headers.length > 1) return { malformed: true };
  const result: { session?: string; pre?: string; malformed: boolean } = { malformed: false };
  if (!req.headers.cookie) return result;
  for (const piece of req.headers.cookie.split(";")) {
    const part = piece.trim();
    const name = part.split("=", 1)[0];
    if (name !== "jp_session" && name !== "jp_csrf") continue;
    const match = /^(jp_session|jp_csrf)=([A-Za-z0-9._-]+)$/.exec(part);
    if (!match) { result.malformed = true; return result; }
    const key = match[1] === "jp_session" ? "session" : "pre";
    if (result[key]) { result.malformed = true; return result; }
    result[key] = match[2];
  }
  return result;
}
function csrfHeader(req: Request): string | null {
  if (req.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === "x-csrf-token").length !== 1) return null;
  const value = req.headers["x-csrf-token"];
  return validToken(value) ? value : null;
}
function cookieHeader(name: string, value: string, config: AuthConfig, maxAge = SESSION_COOKIE_MAX_AGE_SECONDS) {
  return `${name}=${value}; HttpOnly; Path=/api/v1; SameSite=Lax; Max-Age=${maxAge}${config.secure ? "; Secure" : ""}`;
}
async function activeSession(value: string | undefined, store: AuthStore, config: AuthConfig): Promise<SessionRecord | null> {
  if (!value || value.length > 2048) return null;
  try {
    const { payload } = await jwtVerify(value, config.secret, { algorithms: ["HS256"], issuer: "jaga-parkir", audience: "jaga-parkir-api", maxTokenAge: SESSION_TOKEN_MAX_AGE });
    if (typeof payload.sub !== "string" || !validToken(payload.jti)) return null;
    const row = await store.getSession(digest(payload.jti));
    return row && row.userId === payload.sub && !row.revokedAt && row.expiresAt > new Date() ? row : null;
  } catch (cause) {
    if (cause instanceof errors.JOSEError) return null;
    throw cause;
  }
}

/**
 * Optional viewer for public endpoints: a missing, expired, or invalid session simply
 * means "anonymous" instead of an error. Infrastructure failures still throw, so a
 * database outage is never reported as a normal anonymous response.
 */
export async function resolveOptionalViewer(
  req: Request,
  store: AuthStore,
  config: AuthConfig,
): Promise<{ userId: string; role: "ADMIN" | "MASYARAKAT" } | null> {
  const parsed = cookies(req);
  if (parsed.malformed) return null;
  const session = await activeSession(parsed.session, store, config);
  if (!session) return null;
  const user = await store.getUser(session.userId);
  return user ? { userId: user.id, role: user.role } : null;
}

export function createAuthRouter(store: AuthStore = prismaAuthStore, config: AuthConfig, rateStore: RateLimitStore = prismaRateLimitStore): Router {
  const router = Router();
  router.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
  const limited = (res: Response, bucket: RateBucket, now: Date) => {
    res.setHeader("Retry-After", String(Math.max(1, Math.ceil((bucket.expiresAt.getTime() - now.getTime()) / 1000))));
    error(res, 429, "RATE_LIMITED", "Terlalu banyak permintaan. Coba lagi nanti.");
  };
  async function reserveIp(req: Request, res: Response, domain: "login-ip" | "register-ip" | "csrf-ip", windowMs: number, limit: number) {
    const now = new Date();
    const bucket = await rateStore.increment(rateKey(config.secret, domain, req.ip ?? ""), now, windowMs, limit);
    if (bucket.count <= limit) return true;
    limited(res, bucket, now);
    return false;
  }
  const handle = (fn: (req: Request, res: Response) => Promise<void>): RequestHandler => (req, res) => {
    void fn(req, res).catch(() => { if (!res.headersSent) error(res, 503, "DATABASE_UNAVAILABLE", "Layanan autentikasi tidak tersedia."); });
  };
  router.get("/csrf", handle(async (req, res) => {
    if (!await reserveIp(req, res, "csrf-ip", 60_000, 60)) return;
    const parsed = cookies(req);
    if (parsed.malformed) { error(res, 403, "CSRF_INVALID", "Cookie tidak valid."); return; }
    const session = await activeSession(parsed.session, store, config);
    const nextToken = token();
    if (session) {
      if (!await store.rotateSession(session.jtiHash, digest(nextToken), new Date())) { error(res, 503, "DATABASE_UNAVAILABLE", "Sesi berubah. Ulangi permintaan."); return; }
      res.json({ data: { csrfToken: nextToken } }); return;
    }
    let id = parsed.pre && validToken(parsed.pre) ? parsed.pre : token();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    if (parsed.pre && validToken(parsed.pre)) {
      const previous = await store.getPre(digest(id));
      if (!previous || previous.expiresAt <= new Date() || !await store.rotatePre(digest(id), digest(nextToken), expiresAt, new Date())) id = token();
      else {
        res.setHeader("Set-Cookie", [cookieHeader("jp_csrf", id, config), ...(parsed.session ? [cookieHeader("jp_session", "", config, 0)] : [])]);
        res.json({ data: { csrfToken: nextToken } }); return;
      }
    }
    await store.putPre(digest(id), digest(nextToken), expiresAt);
    res.setHeader("Set-Cookie", [cookieHeader("jp_csrf", id, config), ...(parsed.session ? [cookieHeader("jp_session", "", config, 0)] : [])]);
    res.json({ data: { csrfToken: nextToken } });
  }));
  async function context(req: Request, res: Response) {
    const parsed = cookies(req);
    const csrf = csrfHeader(req);
    if (parsed.malformed || !trustedOrigin(req, config.origin) || !csrf) { error(res, 403, "CSRF_INVALID", "CSRF tidak valid."); return null; }
    const session = await activeSession(parsed.session, store, config);
    const pre = parsed.pre && validToken(parsed.pre) ? await store.getPre(digest(parsed.pre)) : null;
    if (session) {
      if (!matches(csrf, session.csrfTokenHash)) { error(res, 403, "CSRF_INVALID", "CSRF tidak valid."); return null; }
    } else if (!pre || pre.expiresAt <= new Date() || !matches(csrf, pre.tokenHash)) {
      error(res, 403, "CSRF_INVALID", "CSRF tidak valid."); return null;
    }
    return { parsed, session, csrf };
  }
  router.post("/register", handle(async (req, res) => {
    if (!await reserveIp(req, res, "register-ip", 3_600_000, 5)) return;
    const ctx = await context(req, res); if (!ctx) return;
    if (ctx.session) { error(res, 409, "SESSION_ACTIVE", "Sesi masih aktif."); return; }
    const body = req.body;
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    if (name.length < 2 || name.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || typeof body?.password !== "string" || body.password.length < 8 || body.password.length > 128) {
      error(res, 422, "VALIDATION_ERROR", "Data pendaftaran tidak valid."); return;
    }
    const passwordHash = await argon2.hash(body.password);
    try {
      const user = await store.register(digest(ctx.parsed.pre!), digest(ctx.csrf), new Date(), { name, email, passwordHash });
      if (!user) { error(res, 403, "CSRF_INVALID", "CSRF tidak valid."); return; }
      res.status(201).json({ data: publicUser(user) });
    } catch (cause) {
      if (typeof cause === "object" && cause && "code" in cause && cause.code === "P2002") { error(res, 409, "CONFLICT", "Email sudah terdaftar."); return; }
      throw cause;
    }
  }));
  router.post("/login", handle(async (req, res) => {
    if (!await reserveIp(req, res, "login-ip", RATE_LIMIT_WINDOW_MS, 30)) return;
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const accountKey = email && email.length <= 254 ? rateKey(config.secret, "login-account", email) : null;
    const ctx = await context(req, res); if (!ctx) return;
    if (ctx.session) { error(res, 409, "SESSION_ACTIVE", "Sesi masih aktif."); return; }
    const password = req.body?.password;
    if (!email || email.length > 254 || typeof password !== "string" || password.length < 1 || password.length > 128) { error(res, 422, "VALIDATION_ERROR", "Data login tidak valid."); return; }
    const outcome = await rateStore.withAccountLock(accountKey!, async () => {
      const now = new Date();
      const existing = await rateStore.read(accountKey!, now);
      if (existing && existing.count >= 10) return { kind: "limited" as const, bucket: existing, now };
      const user = await store.findUser(email);
      const knownHash = "$argon2id$v=19$m=65536,t=3,p=4$MDEyMzQ1Njc4OWFiY2RlZg$wrYtLBO6WVEzsKzg56BzTeDGYOX4XjeG3kQttOkLw1M";
      if (!await argon2.verify(user?.passwordHash ?? knownHash, password) || !user) {
        const failedAt = new Date();
        const bucket = await rateStore.increment(accountKey!, failedAt, RATE_LIMIT_WINDOW_MS, 10);
        return bucket.count >= 10 ? { kind: "limited" as const, bucket, now: failedAt } : { kind: "invalid" as const };
      }
      const jti = token();
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
      if (!await store.login(digest(ctx.parsed.pre!), digest(ctx.csrf), new Date(), { jtiHash: digest(jti), userId: user.id, expiresAt })) {
        return { kind: "csrf" as const };
      }
      const jwt = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setIssuer("jaga-parkir").setAudience("jaga-parkir-api").setSubject(user.id).setJti(jti).setIssuedAt().setExpirationTime(Math.floor(expiresAt.getTime() / 1000)).sign(config.secret);
      return { kind: "success" as const, jwt, user, expiresAt };
    });
    if (outcome.kind === "limited") limited(res, outcome.bucket, outcome.now);
    else if (outcome.kind === "invalid") error(res, 401, "UNAUTHENTICATED", "Email atau kata sandi salah.");
    else if (outcome.kind === "csrf") error(res, 403, "CSRF_INVALID", "CSRF tidak valid.");
    else {
      res.setHeader("Set-Cookie", [cookieHeader("jp_session", outcome.jwt, config), cookieHeader("jp_csrf", "", config, 0)]);
      res.json({ data: { user: publicUser(outcome.user), expiresAt: outcome.expiresAt.toISOString() } });
    }
  }));
  router.post("/logout", handle(async (req, res) => {
    const ctx = await context(req, res); if (!ctx) return;
    const ok = ctx.session
      ? await store.logoutSession(ctx.session.jtiHash, digest(ctx.csrf), new Date(), validToken(ctx.parsed.pre) ? digest(ctx.parsed.pre) : undefined)
      : await store.logoutPre(digest(ctx.parsed.pre!), digest(ctx.csrf), new Date());
    if (!ok) { error(res, 403, "CSRF_INVALID", "CSRF tidak valid."); return; }
    res.setHeader("Set-Cookie", [cookieHeader("jp_session", "", config, 0), cookieHeader("jp_csrf", "", config, 0)]);
    res.status(204).end();
  }));
  router.get("/me", handle(async (req, res) => {
    const parsed = cookies(req);
    if (parsed.malformed) { error(res, 401, "UNAUTHENTICATED", "Sesi tidak valid."); return; }
    const session = await activeSession(parsed.session, store, config);
    const user = session ? await store.getUser(session.userId) : null;
    if (!user) { error(res, 401, "UNAUTHENTICATED", "Sesi tidak valid."); return; }
    res.json({ data: publicUser(user) });
  }));
  return router;
}

export function requireSessionCsrf(store: AuthStore, config: AuthConfig): RequestHandler {
  return (req, res, next) => { void (async () => {
    res.setHeader("Cache-Control", "no-store");
    const parsed = cookies(req);
    const csrf = csrfHeader(req);
    if (parsed.malformed || !trustedOrigin(req, config.origin) || !csrf) { error(res, 403, "CSRF_INVALID", "CSRF tidak valid."); return; }
    const session = await activeSession(parsed.session, store, config);
    if (session) {
      if (!matches(csrf, session.csrfTokenHash)) { error(res, 403, "CSRF_INVALID", "CSRF tidak valid."); return; }
    } else {
      const pre = parsed.pre && validToken(parsed.pre) ? await store.getPre(digest(parsed.pre)) : null;
      if (!pre || pre.expiresAt <= new Date() || !matches(csrf, pre.tokenHash)) { error(res, 403, "CSRF_INVALID", "CSRF tidak valid."); return; }
    }
    next();
  })().catch(() => { error(res, 503, "DATABASE_UNAVAILABLE", "Layanan autentikasi tidak tersedia."); }); };
}

export function requireSession(store: AuthStore, config: AuthConfig): RequestHandler {
  return (req, res, next) => { void (async () => {
    const parsed = cookies(req);
    const session = !parsed.malformed && await activeSession(parsed.session, store, config);
    if (!session) { error(res, 401, "UNAUTHENTICATED", "Sesi tidak valid."); return; }
    res.locals.authSession = session;
    next();
  })().catch(() => { error(res, 503, "DATABASE_UNAVAILABLE", "Layanan autentikasi tidak tersedia."); }); };
}
export function requireRole(role: "ADMIN" | "MASYARAKAT", store: AuthStore): RequestHandler {
  return (req, res, next) => { void (async () => {
    const session = res.locals.authSession as SessionRecord | undefined;
    if (!session) { error(res, 401, "UNAUTHENTICATED", "Sesi tidak valid."); return; }
    const user = await store.getUser(session.userId);
    if (!user || user.role !== role) { error(res, 403, "FORBIDDEN", "Akses ditolak."); return; }
    res.locals.authUser = publicUser(user); next();
  })().catch(() => { error(res, 503, "DATABASE_UNAVAILABLE", "Layanan autentikasi tidak tersedia."); }); };
}
