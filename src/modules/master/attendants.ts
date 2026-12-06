import { Router, type RequestHandler } from "express";
import { actorIdOf } from "./actor";
import {
  optionalBoolean,
  optionalString,
  parseBody,
  requireAnyField,
  requireString,
} from "./body";
import {
  invalidBody,
  invalidQuery,
  notFound,
  ok,
  okPaged,
  readFailure,
  unauthenticated,
  writeFailure,
} from "./respond";
import type { MasterStore } from "./store";
import { formatDateOnly } from "./dates";
import { FIELD_LIMITS } from "./limits";
import { parseDateTime, parsePagination, parseSearch, parseUuid, pathParam, single } from "./validate";
import { SIMULATION_NOTE, verifyAttendant } from "./verification";

const CREATE_FIELDS = ["code", "name"] as const;
const PATCH_FIELDS = ["name", "isActive"] as const;

/** A placement is active at `at` on the half-open interval [startAt, endAt). */
const activeAt = (startAt: Date, endAt: Date | null, at: Date) =>
  startAt <= at && (endAt === null || endAt > at);

export function attendantsRouter(store: MasterStore, admin: RequestHandler[]): Router {
  const router = Router();

  router.get("/attendants", async (req, res) => {
    const raw = req.query as Record<string, unknown>;

    const pagination = parsePagination(raw);
    if (!pagination.ok) {
      invalidQuery(res, pagination.message);
      return;
    }
    const code = single(raw, "code");
    if (!code.ok) {
      invalidQuery(res, code.message);
      return;
    }
    const name = single(raw, "name");
    if (!name.ok) {
      invalidQuery(res, name.message);
      return;
    }
    const locationId = single(raw, "locationId");
    if (!locationId.ok) {
      invalidQuery(res, locationId.message);
      return;
    }
    let parsedLocationId: string | undefined;
    if (locationId.value !== undefined && locationId.value !== "") {
      const parsed = parseUuid(locationId.value, "locationId");
      if (!parsed.ok) {
        invalidQuery(res, parsed.message);
        return;
      }
      parsedLocationId = parsed.value;
    }

    try {
      const { rows, total } = await store.listAttendants({
        code: parseSearch(code.value),
        name: parseSearch(name.value),
        locationId: parsedLocationId,
        page: pagination.value.page,
        limit: pagination.value.limit,
        at: new Date(),
      });
      okPaged(res, rows, pagination.value.page, pagination.value.limit, total);
    } catch (cause) {
      readFailure(res, cause, "Data jukir belum bisa diakses.");
    }
  });

  router.get("/attendants/:id", async (req, res) => {
    const id = parseUuid(req.params.id, "id");
    if (!id.ok) {
      invalidQuery(res, id.message);
      return;
    }

    try {
      const attendant = await store.findAttendant(id.value);
      if (!attendant) {
        notFound(res, "Jukir tidak ditemukan.");
        return;
      }
      const now = new Date();
      // Same shape as the list endpoint: latest card status plus locations active now.
      // No card number, no personal data.
      ok(res, {
        id: attendant.id,
        code: attendant.code,
        name: attendant.name,
        isActive: attendant.isActive,
        sourceType: attendant.sourceType,
        cardStatus: attendant.cards[0]?.status ?? null,
        currentLocations: attendant.assignments
          .filter(a => activeAt(a.startAt, a.endAt, now))
          .map(a => a.location),
      });
    } catch (cause) {
      readFailure(res, cause, "Data jukir belum bisa diakses.");
    }
  });

  /**
   * Public administrative verification. An unknown but well-formed id returns 200 with
   * TIDAK_DITEMUKAN (D1); an unknown locationId returns 404 (D3); a malformed id is 400.
   * Card numbers are masked (D6).
   */
  router.get("/attendants/:id/verification", async (req, res) => {
    const raw = req.query as Record<string, unknown>;

    const id = parseUuid(req.params.id, "id");
    if (!id.ok) {
      invalidQuery(res, id.message);
      return;
    }
    const locationRaw = single(raw, "locationId");
    if (!locationRaw.ok) {
      invalidQuery(res, locationRaw.message);
      return;
    }
    const atValue = single(raw, "at");
    if (!atValue.ok) {
      invalidQuery(res, atValue.message);
      return;
    }
    const atRaw = parseDateTime(atValue.value, "at");
    if (!atRaw.ok) {
      invalidQuery(res, atRaw.message);
      return;
    }

    const locationRequested = locationRaw.value !== undefined && locationRaw.value !== "";
    let location: { id: string; name: string; status: "RESMI_AKTIF" | "NONAKTIF" | "MENUNGGU_VERIFIKASI" } | null = null;

    if (locationRequested) {
      const parsedLocationId = parseUuid(locationRaw.value, "locationId");
      if (!parsedLocationId.ok) {
        invalidQuery(res, parsedLocationId.message);
        return;
      }
      try {
        const found = await store.findLocation(parsedLocationId.value);
        if (!found) {
          notFound(res, "Lokasi tidak ditemukan.");
          return;
        }
        location = { id: found.id, name: found.name, status: found.status };
      } catch (cause) {
        readFailure(res, cause, "Data lokasi belum bisa diakses.");
        return;
      }
    }

    const at = atRaw.value ?? new Date();

    try {
      const attendant = await store.findAttendant(id.value);
      const outcome = verifyAttendant({ attendant, location, locationRequested, at });
      ok(res, {
        attendantId: id.value,
        locationId: location?.id ?? null,
        result: outcome.result,
        checkedAt: at.toISOString(),
        sourceType: attendant?.sourceType ?? "SIMULASI",
        note: outcome.note,
        disclaimer: SIMULATION_NOTE,
        card: outcome.card
          ? {
              cardNumberMasked: outcome.card.cardNumberMasked,
              status: outcome.card.status,
              validFrom: formatDateOnly(outcome.card.validFrom),
              validUntil: formatDateOnly(outcome.card.validUntil),
            }
          : null,
        placement: outcome.placement
          ? {
              id: outcome.placement.id,
              attendantId: id.value,
              locationId: outcome.placement.locationId,
              startAt: outcome.placement.startAt,
              endAt: outcome.placement.endAt,
            }
          : null,
      });
    } catch (cause) {
      readFailure(res, cause, "Data verifikasi jukir belum bisa diakses.");
    }
  });

  router.post("/attendants", ...admin, async (req, res) => {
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
    const code = requireString(body.value, "code", FIELD_LIMITS.attendantCode);
    if (!code.ok) {
      invalidBody(res, code.message);
      return;
    }
    const name = requireString(body.value, "name", FIELD_LIMITS.attendantName);
    if (!name.ok) {
      invalidBody(res, name.message);
      return;
    }

    try {
      const created = await store.createAttendant({ code: code.value, name: name.value }, actor);
      res.status(201).json({ data: created });
    } catch (cause) {
      writeFailure(res, cause, "Data jukir belum bisa disimpan.");
    }
  });

  router.patch("/attendants/:id", ...admin, async (req, res) => {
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
    const name = optionalString(body.value, "name", FIELD_LIMITS.attendantName);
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
      ok(res, await store.updateAttendant(id.value, { name: name.value, isActive: isActive.value }, actor));
    } catch (cause) {
      writeFailure(res, cause, "Data jukir belum bisa diperbarui.");
    }
  });

  return router;
}
