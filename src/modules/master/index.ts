import { Router } from "express";
import type { AuthConfig } from "../auth/routes";
import { requireRole, requireSession } from "../auth/routes";
import type { AuthStore } from "../auth/store";
import { attendantsRouter } from "./attendants";
import { categoriesRouter } from "./categories";
import { locationsRouter } from "./locations";
import { prismaMasterStore } from "./prisma-store";
import type { MasterStore } from "./store";
import { teamsRouter } from "./teams";

export type MasterRouterDeps = {
  authStore: AuthStore;
  authConfig: AuthConfig;
  /** Override for tests; defaults to the Prisma-backed store. */
  store?: MasterStore;
};

/**
 * Single mount point for master-data reads, mounted at /api/v1.
 *
 * P5B exposes reads only. Every mutation route (POST/PATCH) belongs to P5C and is
 * intentionally absent here.
 */
export function createMasterRouter({ authStore, authConfig, store }: MasterRouterDeps): Router {
  const dataStore = store ?? prismaMasterStore;
  const router = Router();

  router.use(categoriesRouter(dataStore));
  router.use(locationsRouter(dataStore));
  router.use(attendantsRouter(dataStore));
  router.use(
    teamsRouter(dataStore, requireSession(authStore, authConfig), requireRole("ADMIN", authStore)),
  );

  return router;
}
