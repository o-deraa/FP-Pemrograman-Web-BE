import { Router, type RequestHandler } from "express";
import { actorIdOf } from "./actor";
import {
  optionalDateOnly,
  parseBody,
  requireAnyField,
  requireDateTime,
} from "./body";
import {
  invalidBody,
  invalidQuery,
  notFound,
  ok,
  readFailure,
  unauthenticated,
  writeFailure,
} from "./respond";
import type { MasterStore } from "./store";
import { parseUuid, pathParam } from "./validate";

const CREATE_FIELDS = ["locationId", "startAt"] as const;
const END_FIELDS = ["endAt"] as const;

/**
 * Placement history and mutations. ADMIN-only.
 *
 * Placement intervals are half-open [startAt, endAt); a null endAt means the placement
 * has no scheduled end yet. Overlap checks run inside the transaction that locks the
 * attendant row, so two concurrent creates for the same person cannot both pass.
 */
export function placementsRouter(
  store: MasterStore,
  adminRead: RequestHandler[],
  adminWrite: RequestHandler[],
): Router {
  const router = Router();

  router.get("/attendants/:id/placements", ...adminRead, async (req, res) => {
    const id = parseUuid(pathParam(req.params.id), "id");
    if (!id.ok) {
      invalidQuery(res, id.message);
      return;
    }
    try {
      const placements = await store.listPlacements(id.value);
      if (placements === null) {
        notFound(res, "Jukir tidak ditemukan.");
        return;
      }
      ok(res, placements);
    } catch (cause) {
      readFailure(res, cause, "Riwayat penempatan belum bisa diakses.");
    }
  });

  router.post("/attendants/:id/placements", ...adminWrite, async (req, res) => {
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

    const body = parseBody(req.body, CREATE_FIELDS);
    if (!body.ok) {
      invalidBody(res, body.message);
      return;
    }
    const locationIdRaw = body.value.locationId;
    if (typeof locationIdRaw !== "string") {
      invalidBody(res, 'Field "locationId" wajib diisi.');
      return;
    }
    const locationId = parseUuid(locationIdRaw, "locationId");
    if (!locationId.ok) {
      invalidBody(res, locationId.message);
      return;
    }
    const startAt = requireDateTime(body.value, "startAt");
    if (!startAt.ok) {
      invalidBody(res, startAt.message);
      return;
    }

    try {
      const created = await store.createPlacement(
        id.value,
        { locationId: locationId.value, startAt: startAt.value },
        actor,
      );
      res.status(201).json({ data: created });
    } catch (cause) {
      writeFailure(res, cause, "Penempatan belum bisa disimpan.");
    }
  });

  router.post("/attendants/:id/placements/:placementId/end", ...adminWrite, async (req, res) => {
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
    const placementId = parseUuid(pathParam(req.params.placementId), "placementId");
    if (!placementId.ok) {
      invalidQuery(res, placementId.message);
      return;
    }

    const body = parseBody(req.body, END_FIELDS);
    if (!body.ok) {
      invalidBody(res, body.message);
      return;
    }
    const anyField = requireAnyField(body.value, END_FIELDS);
    if (!anyField.ok) {
      invalidBody(res, anyField.message);
      return;
    }
    const endAt = requireDateTime(body.value, "endAt");
    if (!endAt.ok) {
      invalidBody(res, endAt.message);
      return;
    }

    try {
      // Idempotent by contract: ending an already-ended placement returns it unchanged.
      const ended = await store.endPlacement(
        id.value,
        placementId.value,
        { endAt: endAt.value },
        actor,
      );
      ok(res, ended);
    } catch (cause) {
      writeFailure(res, cause, "Penempatan belum bisa diakhiri.");
    }
  });

  return router;
}
