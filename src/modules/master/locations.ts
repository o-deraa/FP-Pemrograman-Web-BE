import { Router, type RequestHandler } from "express";
import { LOCATION_STATUSES } from "../../constants/domain";
import type { AuthConfig } from "../auth/routes";
import { resolveOptionalViewer } from "../auth/routes";
import type { AuthStore } from "../auth/store";
import { actorIdOf } from "./actor";
import {
  optionalBoolean,
  optionalEnum,
  optionalNullableString,
  optionalString,
  parseBody,
  requireAnyField,
  requireEnum,
  requireNumber,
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
import { FIELD_LIMITS } from "./limits";
import { isLocationPublic, toPublicLocationView } from "./public";
import { parseEnum, parsePagination, parseSearch, parseUuid, pathParam, single } from "./validate";

const CREATE_FIELDS = ["code", "name", "latitude", "longitude", "status"] as const;
const PATCH_FIELDS = ["name", "status", "addressNote", "isPublic"] as const;

/** `Decimal(10,7)` cannot store more than seven decimal places without rounding. */
const LATITUDE_RULE = { min: -90, max: 90, decimals: 7 };
const LONGITUDE_RULE = { min: -180, max: 180, decimals: 7 };

export type LocationsRouterDeps = {
  admin: RequestHandler[];
  authStore: AuthStore;
  authConfig: AuthConfig;
};

export function locationsRouter(store: MasterStore, deps: LocationsRouterDeps): Router {
  const { admin, authStore, authConfig } = deps;
  const router = Router();

  router.get("/parking-locations", async (req, res) => {
    const raw = req.query as Record<string, unknown>;

    const pagination = parsePagination(raw);
    if (!pagination.ok) {
      invalidQuery(res, pagination.message);
      return;
    }
    const search = single(raw, "search");
    if (!search.ok) {
      invalidQuery(res, search.message);
      return;
    }
    const status = single(raw, "status");
    if (!status.ok) {
      invalidQuery(res, status.message);
      return;
    }
    const parsedStatus = parseEnum(status.value, LOCATION_STATUSES, "status");
    if (!parsedStatus.ok) {
      invalidQuery(res, parsedStatus.message);
      return;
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
      const { rows, total } = await store.listLocations({
        search: parseSearch(search.value),
        status: parsedStatus.value,
        page: pagination.value.page,
        limit: pagination.value.limit,
        // Anonymous callers always get RESMI_AKTIF and published rows only; a status
        // query parameter cannot widen that.
        publicOnly: !adminViewer,
      });
      okPaged(
        res,
        adminViewer ? rows : rows.map(toPublicLocationView),
        pagination.value.page,
        pagination.value.limit,
        total,
      );
    } catch (cause) {
      readFailure(res, cause, "Data lokasi belum bisa diakses.");
    }
  });

  router.get("/parking-locations/:id", async (req, res) => {
    const id = parseUuid(req.params.id, "id");
    if (!id.ok) {
      invalidQuery(res, id.message);
      return;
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
      const location = await store.findLocation(id.value);
      // An unpublished or inactive location is indistinguishable from a missing one.
      if (!location || (!adminViewer && !isLocationPublic(location))) {
        notFound(res, "Lokasi tidak ditemukan.");
        return;
      }
      ok(res, adminViewer ? location : toPublicLocationView(location));
    } catch (cause) {
      readFailure(res, cause, "Data lokasi belum bisa diakses.");
    }
  });

  router.post("/parking-locations", ...admin, async (req, res) => {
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
    const code = requireString(body.value, "code", FIELD_LIMITS.locationCode);
    if (!code.ok) {
      invalidBody(res, code.message);
      return;
    }
    const name = requireString(body.value, "name", FIELD_LIMITS.locationName);
    if (!name.ok) {
      invalidBody(res, name.message);
      return;
    }
    const latitude = requireNumber(body.value, "latitude", LATITUDE_RULE);
    if (!latitude.ok) {
      invalidBody(res, latitude.message);
      return;
    }
    const longitude = requireNumber(body.value, "longitude", LONGITUDE_RULE);
    if (!longitude.ok) {
      invalidBody(res, longitude.message);
      return;
    }
    const status = requireEnum(body.value, "status", LOCATION_STATUSES);
    if (!status.ok) {
      invalidBody(res, status.message);
      return;
    }

    try {
      const created = await store.createLocation(
        {
          code: code.value,
          name: name.value,
          latitude: latitude.value,
          longitude: longitude.value,
          status: status.value,
        },
        actor,
      );
      res.status(201).json({ data: created });
    } catch (cause) {
      writeFailure(res, cause, "Data lokasi belum bisa disimpan.");
    }
  });

  router.patch("/parking-locations/:id", ...admin, async (req, res) => {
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
    const name = optionalString(body.value, "name", FIELD_LIMITS.locationName);
    if (!name.ok) {
      invalidBody(res, name.message);
      return;
    }
    const status = optionalEnum(body.value, "status", LOCATION_STATUSES);
    if (!status.ok) {
      invalidBody(res, status.message);
      return;
    }
    const addressNote = optionalNullableString(body.value, "addressNote", FIELD_LIMITS.locationAddressNote);
    if (!addressNote.ok) {
      invalidBody(res, addressNote.message);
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
        await store.updateLocation(
          id.value,
          { name: name.value, status: status.value, addressNote: addressNote.value, isPublic: isPublic.value },
          actor,
        ),
      );
    } catch (cause) {
      writeFailure(res, cause, "Data lokasi belum bisa diperbarui.");
    }
  });

  return router;
}
