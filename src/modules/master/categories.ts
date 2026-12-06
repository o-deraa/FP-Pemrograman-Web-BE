import { Router, type RequestHandler } from "express";
import { actorIdOf } from "./actor";
import { optionalBoolean, optionalString, parseBody, requireAnyField, requireString } from "./body";
import { invalidBody, invalidQuery, ok, readFailure, unauthenticated, writeFailure } from "./respond";
import { FIELD_LIMITS } from "./limits";
import type { MasterStore } from "./store";
import { parseUuid, pathParam } from "./validate";

const CREATE_FIELDS = ["name"] as const;
const PATCH_FIELDS = ["name", "isActive"] as const;

export function categoriesRouter(store: MasterStore, admin: RequestHandler[]): Router {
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

  router.post("/report-categories", ...admin, async (req, res) => {
    const actor = actorIdOf(res);
    if (!actor) {
      unauthenticated(res);
      return;
    }

    const body = parseBody(req.body, CREATE_FIELDS);
    if (!body.ok) {
      invalidBody(res, body.message);
      return;
    }
    const name = requireString(body.value, "name", FIELD_LIMITS.categoryName);
    if (!name.ok) {
      invalidBody(res, name.message);
      return;
    }

    try {
      res.status(201).json({ data: await store.createCategory({ name: name.value }, actor) });
    } catch (cause) {
      writeFailure(res, cause, "Data kategori belum bisa disimpan.");
    }
  });

  router.patch("/report-categories/:id", ...admin, async (req, res) => {
    const actor = actorIdOf(res);
    if (!actor) {
      unauthenticated(res);
      return;
    }

    const id = parseUuid(pathParam(req.params.id), "id");
    if (!id.ok) {
      invalidQuery(res, id.message);
      return;
    }
    const body = parseBody(req.body, PATCH_FIELDS);
    if (!body.ok) {
      invalidBody(res, body.message);
      return;
    }
    const anyField = requireAnyField(body.value, PATCH_FIELDS);
    if (!anyField.ok) {
      invalidBody(res, anyField.message);
      return;
    }
    const name = optionalString(body.value, "name", FIELD_LIMITS.categoryName);
    if (!name.ok) {
      invalidBody(res, name.message);
      return;
    }
    const isActive = optionalBoolean(body.value, "isActive");
    if (!isActive.ok) {
      invalidBody(res, isActive.message);
      return;
    }

    try {
      ok(res, await store.updateCategory(id.value, { name: name.value, isActive: isActive.value }, actor));
    } catch (cause) {
      writeFailure(res, cause, "Data kategori belum bisa diperbarui.");
    }
  });

  return router;
}
