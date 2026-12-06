import { Router, type RequestHandler } from "express";
import { actorIdOf } from "./actor";
import {
  INT4_MAX,
  optionalBoolean,
  optionalInteger,
  optionalString,
  parseBody,
  requireAnyField,
  requireInteger,
  requireString,
} from "./body";
import {
  invalidBody,
  invalidQuery,
  ok,
  readFailure,
  unauthenticated,
  writeFailure,
} from "./respond";
import type { MasterStore } from "./store";
import { FIELD_LIMITS } from "./limits";
import { parseUuid, pathParam } from "./validate";

const CREATE_FIELDS = ["name", "maxActiveAssignments"] as const;
const PATCH_FIELDS = ["name", "isActive", "maxActiveAssignments"] as const;
const CAPACITY_RULE = { min: 1, max: INT4_MAX };

/**
 * Admin-only: team names and capacities drive assignment dropdowns.
 * `adminRead` is session + ADMIN; `adminWrite` adds CSRF for mutations.
 */
export function teamsRouter(
  store: MasterStore,
  adminRead: RequestHandler[],
  adminWrite: RequestHandler[],
): Router {
  const router = Router();

  router.get("/teams", ...adminRead, async (_req, res) => {
    try {
      ok(res, await store.listTeams());
    } catch (cause) {
      readFailure(res, cause, "Data tim belum bisa diakses.");
    }
  });

  router.post("/teams", ...adminWrite, async (req, res) => {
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
    const name = requireString(body.value, "name", FIELD_LIMITS.teamName);
    if (!name.ok) {
      invalidBody(res, name.message);
      return;
    }
    const capacity = requireInteger(body.value, "maxActiveAssignments", CAPACITY_RULE);
    if (!capacity.ok) {
      invalidBody(res, capacity.message);
      return;
    }

    try {
      const created = await store.createTeam(
        { name: name.value, maxActiveAssignments: capacity.value },
        actor,
      );
      res.status(201).json({ data: created });
    } catch (cause) {
      writeFailure(res, cause, "Data tim belum bisa disimpan.");
    }
  });

  router.patch("/teams/:id", ...adminWrite, async (req, res) => {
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
    const name = optionalString(body.value, "name", FIELD_LIMITS.teamName);
    if (!name.ok) {
      invalidBody(res, name.message);
      return;
    }
    const isActive = optionalBoolean(body.value, "isActive");
    if (!isActive.ok) {
      invalidBody(res, isActive.message);
      return;
    }
    const capacity = optionalInteger(body.value, "maxActiveAssignments", CAPACITY_RULE);
    if (!capacity.ok) {
      invalidBody(res, capacity.message);
      return;
    }

    try {
      ok(
        res,
        await store.updateTeam(
          id.value,
          { name: name.value, isActive: isActive.value, maxActiveAssignments: capacity.value },
          actor,
        ),
      );
    } catch (cause) {
      writeFailure(res, cause, "Data tim belum bisa diperbarui.");
    }
  });

  return router;
}
