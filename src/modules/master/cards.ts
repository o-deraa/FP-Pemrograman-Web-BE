import { Router, type RequestHandler } from "express";
import { CARD_STATUSES } from "../../constants/domain";
import { actorIdOf } from "./actor";
import {
  optionalDateOnly,
  optionalEnum,
  parseBody,
  requireAnyField,
  requireDateOnly,
  requireEnum,
  requireString,
} from "./body";
import { adminCardResponse } from "./dates";
import { FIELD_LIMITS } from "./limits";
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

const CREATE_FIELDS = ["cardNumber", "validFrom", "validUntil", "status"] as const;
const PATCH_FIELDS = ["status", "validUntil"] as const;

/**
 * KTA history and mutations. Everything here is ADMIN-only; the public verification
 * endpoint in attendants.ts stays the only place a citizen sees card data, and there it
 * is masked.
 */
export function cardsRouter(
  store: MasterStore,
  adminRead: RequestHandler[],
  adminWrite: RequestHandler[],
): Router {
  const router = Router();

  router.get("/attendants/:id/cards", ...adminRead, async (req, res) => {
    const id = parseUuid(pathParam(req.params.id), "id");
    if (!id.ok) {
      invalidQuery(res, id.message);
      return;
    }
    try {
      const cards = await store.listCards(id.value);
      if (cards === null) {
        notFound(res, "Jukir tidak ditemukan.");
        return;
      }
      ok(res, cards.map(adminCardResponse));
    } catch (cause) {
      readFailure(res, cause, "Riwayat KTA belum bisa diakses.");
    }
  });

  router.post("/attendants/:id/cards", ...adminWrite, async (req, res) => {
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
    const cardNumber = requireString(body.value, "cardNumber", FIELD_LIMITS.cardNumber);
    if (!cardNumber.ok) {
      invalidBody(res, cardNumber.message);
      return;
    }
    const validFrom = requireDateOnly(body.value, "validFrom");
    if (!validFrom.ok) {
      invalidBody(res, validFrom.message);
      return;
    }
    const validUntil = requireDateOnly(body.value, "validUntil");
    if (!validUntil.ok) {
      invalidBody(res, validUntil.message);
      return;
    }
    const status = requireEnum(body.value, "status", CARD_STATUSES);
    if (!status.ok) {
      invalidBody(res, status.message);
      return;
    }
    // Both dates are known here, so the ordering rule is a plain 422 before any store call.
    if (validFrom.value > validUntil.value) {
      invalidBody(res, "validFrom tidak boleh lebih akhir dari validUntil.");
      return;
    }

    try {
      const created = await store.createCard(
        id.value,
        {
          cardNumber: cardNumber.value,
          validFrom: validFrom.value,
          validUntil: validUntil.value,
          status: status.value,
        },
        actor,
      );
      res.status(201).json({ data: adminCardResponse(created) });
    } catch (cause) {
      writeFailure(res, cause, "KTA belum bisa disimpan.");
    }
  });

  router.patch("/attendants/:id/cards/:cardId", ...adminWrite, async (req, res) => {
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
    const cardId = parseUuid(pathParam(req.params.cardId), "cardId");
    if (!cardId.ok) {
      invalidQuery(res, cardId.message);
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
    const status = optionalEnum(body.value, "status", CARD_STATUSES);
    if (!status.ok) {
      invalidBody(res, status.message);
      return;
    }
    const validUntil = optionalDateOnly(body.value, "validUntil");
    if (!validUntil.ok) {
      invalidBody(res, validUntil.message);
      return;
    }

    try {
      const updated = await store.updateCard(
        id.value,
        cardId.value,
        { status: status.value, validUntil: validUntil.value },
        actor,
      );
      ok(res, adminCardResponse(updated));
    } catch (cause) {
      writeFailure(res, cause, "KTA belum bisa diperbarui.");
    }
  });

  return router;
}
