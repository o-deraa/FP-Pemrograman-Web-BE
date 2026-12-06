import express from "express";
import cors from "cors";
import { db } from "./lib/prisma";
import { ENV, requireAuthConfig, storageCredentialsConfigured } from "./config/env";
import { createAuthRouter } from "./modules/auth/routes";
import { prismaAuthStore } from "./modules/auth/store";
import { createMasterRouter } from "./modules/master";

export const app = express();
app.disable("x-powered-by");
if (ENV.trustedProxyCidrs.length) app.set("trust proxy", ENV.trustedProxyCidrs);
app.use(cors({ origin: ENV.corsOrigin }));
app.use(express.json({ limit: "100kb" }));

const authConfig = requireAuthConfig();
app.use("/api/v1/auth", createAuthRouter(prismaAuthStore, authConfig));
// Master data reads (P5B). Mounted as one line so the reports router owned by
// another member can be added without conflicts.
app.use("/api/v1", createMasterRouter({ authStore: prismaAuthStore, authConfig }));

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
