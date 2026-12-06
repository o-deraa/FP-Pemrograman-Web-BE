import { Router } from "express";
import { ok, readFailure } from "./respond";
import type { MasterStore } from "./store";

export function categoriesRouter(store: MasterStore): Router {
  const router = Router();

  // Public: drives the report-category dropdown for citizens and admins.
  // Inactive entries are included with isActive=false; callers must not offer them
  // in the citizen report form. Report creation must reject them server-side.
  router.get("/report-categories", async (_req, res) => {
    try {
      ok(res, await store.listCategories());
    } catch (cause) {
      readFailure(res, cause, "Data kategori belum bisa diakses.");
    }
  });

  return router;
}
