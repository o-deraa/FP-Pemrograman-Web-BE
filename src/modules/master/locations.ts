import { Router } from "express";
import { LOCATION_STATUSES } from "../../constants/domain";
import { invalidQuery, notFound, ok, okPaged, readFailure } from "./respond";
import type { MasterStore } from "./store";
import { parseEnum, parsePagination, parseSearch, parseUuid, single } from "./validate";

export function locationsRouter(store: MasterStore): Router {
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

    try {
      const { rows, total } = await store.listLocations({
        search: parseSearch(search.value),
        status: parsedStatus.value,
        page: pagination.value.page,
        limit: pagination.value.limit,
      });
      okPaged(res, rows, pagination.value.page, pagination.value.limit, total);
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

    try {
      const location = await store.findLocation(id.value);
      if (!location) {
        notFound(res, "Lokasi tidak ditemukan.");
        return;
      }
      ok(res, location);
    } catch (cause) {
      readFailure(res, cause, "Data lokasi belum bisa diakses.");
    }
  });

  return router;
}
