import { Router, type RequestHandler } from "express";
import type { AuthConfig } from "../auth/routes";
import { requireRole, requireSession, requireSessionCsrf } from "../auth/routes";
import type { AuthStore } from "../auth/store";
import type { RateLimitStore } from "../auth/rate-limit";
import { attendantsRouter } from "./attendants";
import { cardsRouter } from "./cards";
import { categoriesRouter } from "./categories";
import { locationsRouter } from "./locations";
import { placementsRouter } from "./placements";
import { prismaMasterStore } from "./prisma-store";
import type { MasterStore } from "./store";
import { teamsRouter } from "./teams";

export type MasterRouterDeps = {
  authStore: AuthStore;
  authConfig: AuthConfig;
  /** Override for tests; defaults to the Prisma-backed store. */
  store?: MasterStore;
  /** Override for tests; defaults to the shared Prisma rate-limit store. */
  rateStore?: RateLimitStore;
};

/**
 * Single mount point for master data, mounted at /api/v1.
 *
 * Reads (P5B) are public except `/teams`, which is admin-only. Every mutation
 * (P5C-1) requires an active session, a valid CSRF token, and the ADMIN role, in that
 * order: CSRF is checked before the session so a cross-origin request cannot probe
 * whether a session exists.
 */
export function createMasterRouter({ authStore, authConfig, store, rateStore }: MasterRouterDeps): Router {
  const dataStore = store ?? prismaMasterStore;
  const router = Router();

  const adminRead: RequestHandler[] = [
    requireSession(authStore, authConfig),
    requireRole("ADMIN", authStore),
  ];
  const adminWrite: RequestHandler[] = [requireSessionCsrf(authStore, authConfig), ...adminRead];

  router.use(categoriesRouter(dataStore, { admin: adminWrite, authStore, authConfig }));
  router.use(locationsRouter(dataStore, { admin: adminWrite, authStore, authConfig }));
  router.use(attendantsRouter(dataStore, { admin: adminWrite, authStore, authConfig, rateStore }));
  router.use(cardsRouter(dataStore, adminRead, adminWrite));
  router.use(placementsRouter(dataStore, adminRead, adminWrite));
  router.use(teamsRouter(dataStore, adminRead, adminWrite));

  return router;
}
