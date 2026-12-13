import express, { type Express } from "express";
import cors from "cors";
import { db } from "./lib/prisma";
import { ENV, storageCredentialsConfigured } from "./config/env";
import type { AuthConfig } from "./modules/auth/routes";
import { createAuthRouter } from "./modules/auth/routes";
import type { RateLimitStore } from "./modules/auth/rate-limit";
import type { AuthStore } from "./modules/auth/store";
import { createMasterRouter } from "./modules/master";
import type { MasterStore } from "./modules/master/store";
import { createReportsRouter } from "./modules/reports";
import type { EvidenceUrlSigner } from "./modules/reports/routes";
import type { ReportsStore } from "./modules/reports/store";

/**
 * Dependencies for the Express application.
 *
 * Auth is mandatory because every router needs the session, CSRF, and role
 * middleware. The stores are optional overrides: production omits them so each
 * module falls back to its Prisma implementation, while tests inject isolated
 * doubles. Injection lives here rather than inside the modules, so no module
 * needs to know about the test harness.
 */
export type AppDependencies = {
  authStore: AuthStore;
  authConfig: AuthConfig;
  /** Override untuk pengujian; default memakai store rate limit Prisma. */
  rateLimitStore?: RateLimitStore;
  /** Override untuk pengujian; default memakai PrismaMasterStore. */
  masterStore?: MasterStore;
  /** Override untuk pengujian; default memakai PrismaReportsStore. */
  reportsStore?: ReportsStore;
  /** Override pembuat signed URL bukti privat untuk pengujian. */
  signUrl?: EvidenceUrlSigner;
};

/**
 * Builds the Express application without binding a port, so tests can exercise
 * the real middleware chain through `createServer`.
 */
export function createApp({
  authStore,
  authConfig,
  rateLimitStore,
  masterStore,
  reportsStore,
  signUrl,
}: AppDependencies): Express {
  const app = express();
  app.disable("x-powered-by");
  if (ENV.trustedProxyCidrs.length) app.set("trust proxy", ENV.trustedProxyCidrs);
  app.use(cors({ origin: ENV.corsOrigin }));
  app.use(express.json({ limit: "100kb" }));

  app.use("/api/v1/auth", createAuthRouter(authStore, authConfig, rateLimitStore));
  // Master data reads (P5B) and admin CRUD (P5C-1/P5C-2).
  app.use("/api/v1", createMasterRouter({ authStore, authConfig, store: masterStore, rateStore: rateLimitStore }));
  // Reports, monitoring maps, and dashboard aggregates (P5E). Registered before the
  // 404 handler so its routes are reachable. Multipart bodies are parsed by the
  // module's own busboy handler, so express.json above leaves them untouched.
  app.use("/api/v1", createReportsRouter({ authStore, authConfig, store: reportsStore, signUrl }));

  app.get("/api/v1/health", (_req, res) => {
    res.json({ data: { status: "OK", timestamp: new Date().toISOString() } });
  });

  // DEVELOPMENT ONLY: requires NODE_ENV !== production and ENABLE_DEV_ENDPOINTS=true.
  if (ENV.enableDevEndpoints) {
    app.get("/api/v1/dev/neon-status", async (_req, res) => {
      try {
        await db().$queryRaw`SELECT 1`;
        const configured = storageCredentialsConfigured();
        res.json({ data: { database: "CONNECTED", storageCredentialsConfigured: configured, note: "Tes storage sebenarnya: npm run neon:smoke" } });
      } catch {
        res.status(503).json({ error: { code: "DATABASE_UNAVAILABLE", message: "Neon belum dapat dihubungi. Periksa DATABASE_URL/DATABASE_URL_POOLED dan migrasi." } });
      }
    });
  }

  app.use((_req, res) => res.status(404).json({ error: { code: "NOT_FOUND", message: "Endpoint belum tersedia" } }));

  return app;
}
