import { Router } from "express";
import type { AuthConfig } from "../auth/routes";
import type { AuthStore } from "../auth/store";
import { prismaReportsStore } from "./prisma-store";
import { reportsRouter, type EvidenceUrlSigner } from "./routes";
import type { ReportsStore } from "./store";

export type ReportsRouterDeps = {
  authStore: AuthStore;
  authConfig: AuthConfig;
  /** Override untuk pengujian terisolasi; default menggunakan PrismaReportsStore. */
  store?: ReportsStore;
  /** Override pembuat signed URL bukti privat untuk pengujian. */
  signUrl?: EvidenceUrlSigner;
};

/**
 * Single mount point untuk modul laporan, peta monitoring, dan dashboard (dipasang di /api/v1).
 */
export function createReportsRouter({
  authStore,
  authConfig,
  store,
  signUrl,
}: ReportsRouterDeps): Router {
  const dataStore = store ?? prismaReportsStore;
  const router = Router();
  router.use(reportsRouter(dataStore, authStore, authConfig, signUrl));
  return router;
}