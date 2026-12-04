import "dotenv/config";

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

const nodeEnv = clean(process.env.NODE_ENV) ?? "development";

export const ENV = {
  nodeEnv,
  port: parsePort(process.env.PORT, 3000),
  corsOrigin: clean(process.env.CORS_ORIGIN) ?? "http://localhost:5173",
  enableDevEndpoints: nodeEnv !== "production" && parseBoolean(process.env.ENABLE_DEV_ENDPOINTS),
  runtimeDatabaseUrl: firstDefined(process.env.DATABASE_URL_POOLED, process.env.DATABASE_URL),
  directDatabaseUrl: firstDefined(process.env.DIRECT_URL, process.env.DATABASE_URL),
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
}
