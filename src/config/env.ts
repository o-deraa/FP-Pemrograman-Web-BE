import "dotenv/config";
import { isIP } from "node:net";

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function firstDefined(...values: Array<string | undefined>): string | undefined {
  return values.map(clean).find((value) => value !== undefined);
}

function parseBoolean(value: string | undefined, fallback = false): boolean {
  const normalized = clean(value)?.toLowerCase();
  if (normalized === undefined) return fallback;
  return normalized === "true" || normalized === "1" || normalized === "yes";
}

function parsePort(value: string | undefined, fallback: number): number {
  const port = Number(clean(value) ?? fallback);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT harus berupa angka 1-65535.");
  }
  return port;
}

export function trustedProxyCidrs(value: string | undefined): string[] {
  if (!clean(value)) return [];
  return value!.split(",").map(part => part.trim()).map(cidr => {
    const [address, prefix, extra] = cidr.split("/");
    const family = isIP(address);
    const max = family === 4 ? 32 : family === 6 ? 128 : -1;
    if (extra !== undefined || max < 0 || prefix === undefined || !/^\d+$/.test(prefix) || Number(prefix) > max) {
      throw new Error("TRUSTED_PROXY_CIDRS harus daftar CIDR IP tepercaya yang spesifik.");
    }
    if (Number(prefix) === 0) throw new Error("TRUSTED_PROXY_CIDRS tidak boleh mencakup seluruh internet.");
    return cidr;
  });
}

const nodeEnv = clean(process.env.NODE_ENV) ?? "development";

/**
 * Mail configuration. Names only in docs. Values are validated here at startup so a broken SMTP
 * setup fails on boot rather than silently dropping password-reset links at request time.
 */
const mailTransportName = clean(process.env.MAIL_TRANSPORT) ?? "file";
if (mailTransportName !== "file" && mailTransportName !== "smtp") {
  throw new Error('MAIL_TRANSPORT harus "file" atau "smtp".');
}
if (mailTransportName === "smtp") {
  const required = ["MAIL_HOST", "MAIL_PORT", "MAIL_USER", "MAIL_PASSWORD", "MAIL_FROM"] as const;
  const missing = required.filter((key) => !clean(process.env[key]));
  if (missing.length > 0) {
    throw new Error(`MAIL_TRANSPORT=smtp membutuhkan: ${missing.join(", ")}.`);
  }
  if (!/^\d+$/.test(clean(process.env.MAIL_PORT)!)) {
    throw new Error("MAIL_PORT harus berupa angka.");
  }
}
// Writing reset links to local disk is a development convenience, never a production behaviour.
if (mailTransportName === "file" && nodeEnv === "production") {
  throw new Error('MAIL_TRANSPORT="file" tidak diizinkan saat NODE_ENV=production. Gunakan smtp.');
}

export const ENV = {
  nodeEnv,
  port: parsePort(process.env.PORT, 3000),
  corsOrigin: clean(process.env.CORS_ORIGIN) ?? "http://localhost:5173",
  trustedProxyCidrs: trustedProxyCidrs(process.env.TRUSTED_PROXY_CIDRS),
  enableDevEndpoints: nodeEnv !== "production" && parseBoolean(process.env.ENABLE_DEV_ENDPOINTS),
  runtimeDatabaseUrl: firstDefined(process.env.DATABASE_URL_POOLED, process.env.DATABASE_URL),
  directDatabaseUrl: firstDefined(process.env.DIRECT_URL, process.env.DATABASE_URL),
  mail: {
    transport: mailTransportName as "file" | "smtp",
    smtp: {
      host: clean(process.env.MAIL_HOST),
      port: clean(process.env.MAIL_PORT) ? Number(clean(process.env.MAIL_PORT)) : undefined,
      user: clean(process.env.MAIL_USER),
      password: clean(process.env.MAIL_PASSWORD),
      from: clean(process.env.MAIL_FROM),
    },
  },
  storage: {
    endpoint: firstDefined(process.env.STORAGE_S3_ENDPOINT, process.env.AWS_ENDPOINT_URL_S3, process.env.AWS_ENDPOINT_URL),
    region: firstDefined(process.env.STORAGE_S3_REGION, process.env.AWS_REGION),
    bucket: firstDefined(process.env.STORAGE_S3_BUCKET, process.env.S3_BUCKET, process.env.AWS_S3_BUCKET),
    accessKeyId: firstDefined(process.env.STORAGE_S3_ACCESS_KEY_ID, process.env.AWS_ACCESS_KEY_ID),
    secretAccessKey: firstDefined(process.env.STORAGE_S3_SECRET_ACCESS_KEY, process.env.AWS_SECRET_ACCESS_KEY),
  },
} as const;

export function requireRuntimeDatabaseUrl(): string {
  if (!ENV.runtimeDatabaseUrl) {
    throw new Error("DATABASE_URL atau DATABASE_URL_POOLED belum diatur di backend/.env");
  }
  return ENV.runtimeDatabaseUrl;
}

export function requireDirectDatabaseUrl(): string {
  if (!ENV.directDatabaseUrl) {
    throw new Error("DIRECT_URL atau DATABASE_URL belum diatur untuk Prisma CLI");
  }
  return ENV.directDatabaseUrl;
}

export function storageCredentialsConfigured(): boolean {
  return Object.values(ENV.storage).every(Boolean);
}

export function requireStorageConfig() {
  const { endpoint, region, bucket, accessKeyId, secretAccessKey } = ENV.storage;
  if (!endpoint || !region || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error("Lengkapi STORAGE_S3_* (atau alias AWS_*/S3_BUCKET) di backend/.env sesuai Neon Connect > Storage");
  }
  if (!endpoint.startsWith("https://")) throw new Error("STORAGE_S3_ENDPOINT harus HTTPS");
  return { endpoint, region, bucket, accessKeyId, secretAccessKey };
}

export function validateBootstrapConfig(): void {
  requireRuntimeDatabaseUrl();
  requireAuthConfig();
}

export function requireAuthConfig(values: { JWT_SECRET?: string; APP_ORIGIN?: string; NODE_ENV?: string; JWT_EXPIRES_IN?: string } = process.env) {
  const raw = clean(values.JWT_SECRET);
  const secret = raw && /^[a-fA-F0-9]{64,}$/.test(raw) && raw.length % 2 === 0
    ? Buffer.from(raw, "hex")
    : raw && /^[A-Za-z0-9_-]+={0,2}$/.test(raw) && raw.length % 4 !== 1
      ? Buffer.from(raw, "base64url") : Buffer.alloc(0);
  if (secret.length < 32 || !secret.some(byte => byte !== secret[0])) throw new Error("JWT_SECRET harus berupa minimal 32 byte acak dalam hex/base64url.");
  if (values.JWT_EXPIRES_IN && values.JWT_EXPIRES_IN !== "60m") throw new Error("JWT_EXPIRES_IN harus 60m.");
  const origin = clean(values.APP_ORIGIN) ?? (values.NODE_ENV === "production" ? undefined : "http://localhost:5173");
  if (!origin) throw new Error("APP_ORIGIN harus diatur pada production.");
  let parsed: URL;
  try { parsed = new URL(origin); } catch { throw new Error("APP_ORIGIN tidak valid."); }
  if (!(["http:", "https:"].includes(parsed.protocol)) || parsed.origin !== origin || parsed.username || parsed.password || (values.NODE_ENV === "production" && parsed.protocol !== "https:")) throw new Error("APP_ORIGIN harus origin HTTPS yang tepat pada production.");
  return { secret, origin, secure: parsed.protocol === "https:" && values.NODE_ENV === "production" };
}
