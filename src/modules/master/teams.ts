import { Router, type RequestHandler } from "express";
import { ok, readFailure } from "./respond";
import type { MasterStore } from "./store";

/** Admin-only: team names and capacities drive assignment dropdowns. */
export function teamsRouter(store: MasterStore, session: RequestHandler, adminOnly: RequestHandler): Router {
  const router = Router();

  router.get("/teams", session, adminOnly, async (_req, res) => {
    try {
      ok(res, await store.listTeams());
    } catch (cause) {
      readFailure(res, cause, "Data tim belum bisa diakses.");
    }
  });

  return router;
}
