import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Router, type Request, type Response, type RequestHandler } from "express";
import { SignJWT, jwtVerify, errors } from "jose";
import argon2 from "argon2";
import { prismaAuthStore, type AuthStore, type PasswordResetStore, type SessionRecord, type UserRecord } from "./store";
import { prismaPasswordResetStore } from "./password-reset-store";
import { prismaRateLimitStore, rateKey, type RateLimitStore, type RateBucket } from "./rate-limit";
import { mailTransport } from "../../lib/mail";
import {
  FORGOT_EMAIL_LIMIT,
  FORGOT_EMAIL_WINDOW_MS,
  FORGOT_IP_LIMIT,
  FORGOT_IP_WINDOW_MS,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  RATE_LIMIT_WINDOW_MS,
  RESET_IP_LIMIT,
  RESET_IP_WINDOW_MS,
  RESET_TOKEN_TTL_MS,
  SESSION_COOKIE_MAX_AGE_SECONDS,
  SESSION_TOKEN_MAX_AGE,
  SESSION_TTL_MS,
  ERROR_CODES,
} from "../../constants/domain";

/**
 * A fixed, never-compared password used only to spend the same argon2 time on the
 * forgot-password path when an address does not exist. Keeping the work identical is what stops
 * response timing from revealing whether an account is registered.
 */
const DUMMY_PASSWORD_FOR_TIMING = "jaga-parkir-timing-equaliser-not-a-real-password";
export const RESET_INVALID_MESSAGE = "Tautan tidak valid atau sudah kedaluwarsa.";

/**
 * Sends the reset link. The raw token appears only in the link fragment, so it never reaches a
 * server access log or a Referer header. Nothing here logs the address, the body, or the token.
 */
async function sendResetMail(to: string, rawToken: string, origin: string): Promise<void> {
  const transport = await mailTransport();
  const link = `${origin}/atur-ulang-kata-sandi#token=${rawToken}`;
  const result = await transport.send({
    to,
    subject: "Atur ulang kata sandi Jaga Parkir",
    text: [
      "Seseorang meminta pengaturan ulang kata sandi untuk akun Jaga Parkir ini.",
      "",
      "Buka tautan berikut untuk membuat kata sandi baru. Tautan berlaku 30 menit dan hanya",
      "dapat dipakai sekali:",
      "",
      link,
      "",
      "Abaikan email ini jika Anda tidak meminta pengaturan ulang. Kata sandi lama tetap berlaku.",
      "",
      "Jaga Parkir - simulasi akademik, bukan layanan resmi Dishub.",
    ].join("\n"),
  });
  // Only the message id and outcome are logged.
  console.log(`[auth] reset mail ${result.delivered ? "terkirim" : "gagal"} via ${result.transport}: ${result.messageId}`);
}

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

export function createAuthRouter(store: AuthStore = prismaAuthStore, config: AuthConfig, rateStore: RateLimitStore = prismaRateLimitStore, resetStore: PasswordResetStore = prismaPasswordResetStore): Router {
  const router = Router();
  router.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
  const limited = (res: Response, bucket: RateBucket, now: Date) => {
    res.setHeader("Retry-After", String(Math.max(1, Math.ceil((bucket.expiresAt.getTime() - now.getTime()) / 1000))));
    error(res, 429, "RATE_LIMITED", "Terlalu banyak permintaan. Coba lagi nanti.");
  };
  async function reserveIp(req: Request, res: Response, domain: "login-ip" | "register-ip" | "csrf-ip" | "forgot-ip" | "reset-ip", windowMs: number, limit: number) {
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
  /**
   * POST /password/forgot
   *
   * Always answers 202 with the same body, whether or not the address is registered. Both branches
   * also perform one argon2 hash of equal cost so the response time does not reveal existence: the
   * hit path hashes nothing itself, so it borrows the same dummy work the miss path needs.
   * CSRF: required, same rule as register (pre-auth token, no session needed).
   */
  router.post("/password/forgot", handle(async (req, res) => {
    if (!await reserveIp(req, res, "forgot-ip", FORGOT_IP_WINDOW_MS, FORGOT_IP_LIMIT)) return;
    const ctx = await context(req, res); if (!ctx) return;
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      error(res, 422, "VALIDATION_ERROR", "Data tidak valid."); return;
    }
    // Per-address throttle on the HMAC of the address, so the bucket key is never a plain address.
    const emailKey = rateKey(config.secret, "forgot-email", email);
    const emailBucket = await rateStore.increment(emailKey, new Date(), FORGOT_EMAIL_WINDOW_MS, FORGOT_EMAIL_LIMIT);
    if (emailBucket.count > FORGOT_EMAIL_LIMIT) { limited(res, emailBucket, new Date()); return; }

    const now = new Date();
    const user = await store.findUser(email);
    // Equal-cost work on both branches: the miss path pays one argon2 hash, so the hit path pays
    // the same one before doing anything else. Without this the two branches differ by the cost of
    // a hash, which is measurable over the network.
    await argon2.hash(DUMMY_PASSWORD_FOR_TIMING);
    if (user) {
      // Everything that can fail only on the hit path is contained here. If it escaped, a 500 or
      // 503 would occur for a registered address and never for an unknown one, which is the same
      // account-enumeration leak the identical response body exists to prevent. A storage failure
      // therefore still answers 202; the operator sees the failure in the server log instead.
      try {
        const rawToken = token();
        await resetStore.createReset(digest(rawToken), user.id, new Date(now.getTime() + RESET_TOKEN_TTL_MS), now);
        // Fire-and-forget: mail latency must not enter the response time. The catch logs a fixed
        // string with no address and no token.
        void sendResetMail(user.email, rawToken, config.origin).catch(() => {
          console.error("[auth] Pengiriman email atur ulang gagal.");
        });
      } catch {
        console.error("[auth] Gagal membuat token atur ulang; periksa migrasi PasswordResetToken.");
      }
    }
    // Identical response on both branches: same status, same body, same headers.
    res.status(202).json({ data: { message: "Jika email terdaftar, tautan atur ulang kata sandi akan dikirim." } });
  }));

  /**
   * POST /password/reset
   *
   * One generic error for missing, expired, and already-used tokens, so the response cannot be
   * used to learn which of those applies.
   */
  router.post("/password/reset", handle(async (req, res) => {
    if (!await reserveIp(req, res, "reset-ip", RESET_IP_WINDOW_MS, RESET_IP_LIMIT)) return;
    const ctx = await context(req, res); if (!ctx) return;
    const rawTokenValue = req.body?.token;
    const newPassword = req.body?.newPassword;
    if (typeof rawTokenValue !== "string" || !/^[a-f0-9]{64}$/.test(rawTokenValue)
      || typeof newPassword !== "string"
      || newPassword.length < PASSWORD_MIN_LENGTH || newPassword.length > PASSWORD_MAX_LENGTH) {
      error(res, 422, "VALIDATION_ERROR", "Data tidak valid."); return;
    }

    const now = new Date();
    const tokenHash = digest(rawTokenValue);
    const row = await resetStore.findUsableReset(tokenHash, now);
    if (!row) { error(res, 400, ERROR_CODES.RESET_TOKEN_INVALID, RESET_INVALID_MESSAGE); return; }

    const passwordHash = await argon2.hash(newPassword);
    const done = await resetStore.completeReset(tokenHash, row.userId, passwordHash, now);
    // A concurrent submit of the same link loses here; it gets the same message as a stale token.
    if (!done) { error(res, 400, ERROR_CODES.RESET_TOKEN_INVALID, RESET_INVALID_MESSAGE); return; }
    // No session is created: the user signs in again with the new password.
    res.status(204).end();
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
