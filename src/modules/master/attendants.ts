import { Router, type RequestHandler } from "express";
import type { AuthConfig } from "../auth/routes";
import { resolveOptionalViewer } from "../auth/routes";
import type { AuthStore } from "../auth/store";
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
  storeFailure,
  unauthenticated,
  writeFailure,
} from "./respond";
import type { MasterStore } from "./store";
import { formatDateOnly } from "./dates";
import { FIELD_LIMITS } from "./limits";
import { isLocationPublic, toPublicAttendantView } from "./public";
import type { RateLimitStore } from "../auth/rate-limit";
import { publicRateLimit } from "./rate-limit";
import { parseDateTime, parsePagination, parseSearch, parseUuid, pathParam, single } from "./validate";
import { SIMULATION_NOTE, verifyAttendant } from "./verification";

const CREATE_FIELDS = ["code", "name"] as const;
const PATCH_FIELDS = ["name", "isActive", "isPublic"] as const;

/** A placement is active at `at` on the half-open interval [startAt, endAt). */
const activeAt = (startAt: Date, endAt: Date | null, at: Date) =>
  startAt <= at && (endAt === null || endAt > at);

export type AttendantsRouterDeps = {
  admin: RequestHandler[];
  authStore: AuthStore;
  authConfig: AuthConfig;
  /** Override for tests; defaults to the shared Prisma bucket store. */
  rateStore?: RateLimitStore;
};

/** Public Jukir lookup limit: 30 requests per IP per minute. */
const PUBLIC_WINDOW_MS = 60_000;
const PUBLIC_LIMIT = 30;

export function attendantsRouter(store: MasterStore, deps: AttendantsRouterDeps): Router {
  const { admin, authStore, authConfig } = deps;
  const router = Router();
  const publicLimit = publicRateLimit(authConfig, {
    windowMs: PUBLIC_WINDOW_MS,
    limit: PUBLIC_LIMIT,
    store: deps.rateStore,
  });

  router.get("/attendants", publicLimit, async (req, res) => {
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
    const kta = single(raw, "kta");
    if (!kta.ok) {
      invalidQuery(res, kta.message);
      return;
    }
    const location = single(raw, "location");
    if (!location.ok) {
      invalidQuery(res, location.message);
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

    let adminViewer = false;
    try {
      const viewer = await resolveOptionalViewer(req, authStore, authConfig);
      adminViewer = viewer?.role === "ADMIN";
    } catch {
      storeFailure(res, "Layanan autentikasi tidak tersedia.");
      return;
    }

    try {
      const { rows, total } = await store.listAttendants({
        code: parseSearch(code.value),
        name: parseSearch(name.value),
        kta: parseSearch(kta.value),
        location: parseSearch(location.value),
        locationId: parsedLocationId,
        page: pagination.value.page,
        limit: pagination.value.limit,
        at: new Date(),
        // Anonymous callers only see published attendants placed at published locations.
        publicOnly: !adminViewer,
      });
      const data: unknown[] = adminViewer ? rows : rows.map(toPublicAttendantView);
      okPaged(res, data, pagination.value.page, pagination.value.limit, total);
    } catch (cause) {
      readFailure(res, cause, "Data jukir belum bisa diakses.");
    }
  });

  /** Public code lookup so `/juru-parkir/:code` can resolve without a UUID. */
  router.get("/attendants/code/:code", publicLimit, (req, res) => {
    void lookup(req, res, { byCode: true });
  });

  router.get("/attendants/:id", publicLimit, (req, res) => {
    void lookup(req, res, { byCode: false });
  });

  /**
   * One handler for both identifier forms. A path segment that is not a UUID is treated
   * as the public attendant code, which is what the public detail route passes.
   */
  async function lookup(req: import("express").Request, res: import("express").Response, opts: { byCode: boolean }) {
    const raw = pathParam(opts.byCode ? req.params.code : req.params.id) ?? "";
    if (opts.byCode) {
      if (raw.length === 0 || raw.length > 40 || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(raw)) {
        invalidQuery(res, "Format kode jukir tidak valid.");
        return;
      }
    }

    const parsedUuid = parseUuid(raw, "id");
    const byCode = opts.byCode || !parsedUuid.ok;

    let adminViewer = false;
    try {
      const viewer = await resolveOptionalViewer(req, authStore, authConfig);
      adminViewer = viewer?.role === "ADMIN";
    } catch {
      storeFailure(res, "Layanan autentikasi tidak tersedia.");
      return;
    }

    try {
      const attendant = byCode
        ? await store.findAttendantByCode(raw)
        : await store.findAttendant(parsedUuid.value);
      // A UUID that does not exist and a code that does not exist are the same 404.
      if (!attendant || (!adminViewer && !attendant.isPublic)) {
        notFound(res, "Jukir tidak ditemukan.");
        return;
      }
      if (adminViewer) {
        ok(res, attendant);
        return;
      }
      ok(res, toPublicAttendantView(attendant));
    } catch (cause) {
      readFailure(res, cause, "Data jukir belum bisa diakses.");
    }
  }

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

    // Verification is public, so unpublished rows are treated as unknown rather than
    // exposing their name or status to an anonymous caller.
    let adminViewer = false;
    try {
      const viewer = await resolveOptionalViewer(req, authStore, authConfig);
      adminViewer = viewer?.role === "ADMIN";
    } catch {
      storeFailure(res, "Layanan autentikasi tidak tersedia.");
      return;
    }

    if (locationRequested) {
      const parsedLocationId = parseUuid(locationRaw.value, "locationId");
      if (!parsedLocationId.ok) {
        invalidQuery(res, parsedLocationId.message);
        return;
      }
      try {
        const found = await store.findLocation(parsedLocationId.value);
        if (!found || (!adminViewer && !isLocationPublic(found))) {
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
      const found = await store.findAttendant(id.value);
      const attendant = found && (adminViewer || found.isPublic) ? found : null;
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
    const isPublic = optionalBoolean(body.value, "isPublic");
    if (!isPublic.ok) {
      invalidBody(res, isPublic.message);
      return;
    }

    try {
      ok(
        res,
        await store.updateAttendant(
          id.value,
          { name: name.value, isActive: isActive.value, isPublic: isPublic.value },
          actor,
        ),
      );
    } catch (cause) {
      writeFailure(res, cause, "Data jukir belum bisa diperbarui.");
    }
  });

  return router;
}
