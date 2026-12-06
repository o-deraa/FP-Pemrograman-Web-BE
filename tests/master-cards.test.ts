import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createHarness } from "./support/master-http";
import { createMemoryStore } from "./support/memory-store";

const store = createMemoryStore();
const harness = createHarness(store);
after(() => harness.server.close());

const call = harness.call;
let admin: Awaited<ReturnType<typeof harness.session>>;

async function setUp() {
  admin ??= await harness.session("ADMIN");
  return admin;
}

const VALID = { cardNumber: "KTA-UJI-0001", validFrom: "2026-01-01", validUntil: "2027-12-31", status: "AKTIF" };

test("admin creates a KTA and exactly one audit row is written", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-C1" });
  const before = store.audits.length;

  const created = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token, body: VALID,
  });

  assert.equal(created.status, 201);
  assert.deepEqual(Object.keys(created.body.data).sort(), ["cardNumber", "id", "status", "validFrom", "validUntil"]);
  assert.equal(created.body.data.cardNumber, "KTA-UJI-0001", "the ADMIN response carries the full number");
  assert.equal(created.body.data.status, "AKTIF");
  assert.equal(created.body.data.validFrom, "2026-01-01", "format: date is YYYY-MM-DD");
  assert.equal(created.body.data.validUntil, "2027-12-31");

  assert.equal(store.audits.length, before + 1);
  const row = store.audits.at(-1)!;
  assert.equal(row.entityType, "AttendantCard");
  assert.equal(row.action, "CREATE");
  assert.equal(row.actorId, session.userId);
});

test("duplicate card number returns 409 without an audit row", async () => {
  const session = await setUp();
  const a = store.seedAttendant({ code: "JK-C2" });
  const b = store.seedAttendant({ code: "JK-C3" });

  const first = await call("POST", `/api/v1/attendants/${a.id}/cards`, {
    cookie: session.cookie, token: session.token, body: { ...VALID, cardNumber: "KTA-DUP-1" },
  });
  assert.equal(first.status, 201);

  const before = store.audits.length;
  const second = await call("POST", `/api/v1/attendants/${b.id}/cards`, {
    cookie: session.cookie, token: session.token, body: { ...VALID, cardNumber: "KTA-DUP-1" },
  });
  assert.equal(second.status, 409);
  assert.equal(second.body.error.code, "CONFLICT");
  assert.equal(store.audits.length, before);
});

test("a DICABUT card number cannot be reused", async () => {
  const session = await setUp();
  const first = store.seedAttendant({ code: "JK-C-REUSE-1" });
  const second = store.seedAttendant({ code: "JK-C-REUSE-2" });
  const cardNumber = "KTA-REUSE-REVOKED";

  const created = await call("POST", `/api/v1/attendants/${first.id}/cards`, {
    cookie: session.cookie, token: session.token, body: { ...VALID, cardNumber },
  });
  assert.equal(created.status, 201);

  const revoked = await call("PATCH", `/api/v1/attendants/${first.id}/cards/${created.body.data.id}`, {
    cookie: session.cookie, token: session.token, body: { status: "DICABUT" },
  });
  assert.equal(revoked.status, 200);
  assert.equal(revoked.body.data.status, "DICABUT");

  const before = store.audits.length;
  const reuse = await call("POST", `/api/v1/attendants/${second.id}/cards`, {
    cookie: session.cookie, token: session.token, body: { ...VALID, cardNumber },
  });
  assert.equal(reuse.status, 409, "a revoked number stays reserved globally");
  assert.equal(reuse.body.error.code, "CONFLICT");
  assert.equal(store.audits.length, before, "the rejected reuse writes no audit row");
});

test("cardNumber is trimmed, required, and limited to 64 characters", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-C-LEN" });

  for (const [label, cardNumber] of [
    ["empty", ""],
    ["whitespace only", "   "],
    ["65 characters", "K".repeat(65)],
  ] as const) {
    const response = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
      cookie: session.cookie, token: session.token,
      body: { ...VALID, cardNumber },
    });
    assert.equal(response.status, 422, label);
    assert.equal(response.body.error.code, "VALIDATION_ERROR");
  }

  const max = "K".repeat(64);
  const accepted = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token,
    body: { ...VALID, cardNumber: `  ${max}  ` },
  });
  assert.equal(accepted.status, 201, "64 characters after trim is accepted");
  assert.equal(accepted.body.data.cardNumber, max, "the stored value is trimmed");

  const duplicate = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token,
    body: { ...VALID, cardNumber: max },
  });
  assert.equal(duplicate.status, 409, "the global uniqueness rule still applies");
  assert.equal(duplicate.body.error.code, "CONFLICT");
});

test("invalid card period and impossible calendar dates are rejected", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-C4" });

  const reversed = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token,
    body: { ...VALID, cardNumber: "KTA-REV", validFrom: "2027-01-01", validUntil: "2026-01-01" },
  });
  assert.equal(reversed.status, 422);
  assert.match(reversed.body.error.message, /validFrom/);

  for (const bad of ["2026-02-30", "2026-13-01", "2026-1-1", "01-01-2026", "2026-01-01T00:00:00Z"]) {
    const response = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
      cookie: session.cookie, token: session.token,
      body: { ...VALID, cardNumber: `KTA-${bad}`, validFrom: bad },
    });
    assert.equal(response.status, 422, bad);
  }
});

test("unknown status, unknown field, and missing fields are rejected", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-C5" });

  const cases = [
    { ...VALID, cardNumber: "KTA-BAD-1", status: "HILANG" },
    { ...VALID, cardNumber: "KTA-BAD-2", issuedAt: "2026-01-01" },
    { validFrom: "2026-01-01", validUntil: "2027-12-31", status: "AKTIF" },
  ];
  for (const body of cases) {
    const response = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
      cookie: session.cookie, token: session.token, body,
    });
    assert.equal(response.status, 422, JSON.stringify(body));
    assert.equal(response.body.error.code, "VALIDATION_ERROR");
  }
});

test("status transitions follow the agreed matrix", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-C6" });
  const created = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token, body: { ...VALID, cardNumber: "KTA-TRANS" },
  });
  const cardId = created.body.data.id;

  const frozen = await call("PATCH", `/api/v1/attendants/${attendant.id}/cards/${cardId}`, {
    cookie: session.cookie, token: session.token, body: { status: "DIBEKUKAN" },
  });
  assert.equal(frozen.status, 200);
  assert.equal(frozen.body.data.status, "DIBEKUKAN");

  const reactivated = await call("PATCH", `/api/v1/attendants/${attendant.id}/cards/${cardId}`, {
    cookie: session.cookie, token: session.token, body: { status: "AKTIF" },
  });
  assert.equal(reactivated.status, 200, "DIBEKUKAN -> AKTIF is allowed");

  const revoked = await call("PATCH", `/api/v1/attendants/${attendant.id}/cards/${cardId}`, {
    cookie: session.cookie, token: session.token, body: { status: "DICABUT" },
  });
  assert.equal(revoked.status, 200);

  const before = store.audits.length;
  const reopened = await call("PATCH", `/api/v1/attendants/${attendant.id}/cards/${cardId}`, {
    cookie: session.cookie, token: session.token, body: { status: "AKTIF" },
  });
  assert.equal(reopened.status, 409);
  assert.equal(reopened.body.error.code, "INVALID_STATUS_TRANSITION");
  assert.equal(store.audits.length, before, "a rejected transition must not be audited");
});

test("validUntil cannot precede the stored validFrom", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-C7" });
  const created = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token,
    body: { ...VALID, cardNumber: "KTA-WIN", validFrom: "2026-06-01", validUntil: "2026-12-31" },
  });

  const tooEarly = await call("PATCH", `/api/v1/attendants/${attendant.id}/cards/${created.body.data.id}`, {
    cookie: session.cookie, token: session.token, body: { validUntil: "2026-05-31" },
  });
  assert.equal(tooEarly.status, 422);
});

test("missing KTA and missing attendant are 404", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-C8" });
  const created = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token, body: { ...VALID, cardNumber: "KTA-404" },
  });

  const missingCard = await call("PATCH", `/api/v1/attendants/${attendant.id}/cards/00000000-0000-4000-8000-000000000000`, {
    cookie: session.cookie, token: session.token, body: { status: "DIBEKUKAN" },
  });
  assert.equal(missingCard.status, 404);

  const otherAttendant = store.seedAttendant({ code: "JK-C9" });
  const mismatched = await call("PATCH", `/api/v1/attendants/${otherAttendant.id}/cards/${created.body.data.id}`, {
    cookie: session.cookie, token: session.token, body: { status: "DIBEKUKAN" },
  });
  assert.equal(mismatched.status, 404, "a card belonging to another attendant must not be reachable");

  const missingAttendant = await call("POST", "/api/v1/attendants/00000000-0000-4000-8000-000000000000/cards", {
    cookie: session.cookie, token: session.token, body: { ...VALID, cardNumber: "KTA-X" },
  });
  assert.equal(missingAttendant.status, 404);
});

test("card mutations require ADMIN, a session, and a valid CSRF token", async () => {
  const attendant = store.seedAttendant({ code: "JK-C10" });
  const path = `/api/v1/attendants/${attendant.id}/cards`;
  const body = { ...VALID, cardNumber: "KTA-AUTH" };

  const noSession = await call("POST", path, { body });
  assert.equal(noSession.status, 403);
  assert.equal(noSession.body.error.code, "CSRF_INVALID");

  const csrfOnly = await call("POST", path, { body });
  assert.equal(csrfOnly.status, 403);

  const challenge = harness.preAuth();
  const unauthenticated = await call("POST", path, { cookie: challenge.cookie, token: challenge.token, body });
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.body.error.code, "UNAUTHENTICATED");

  const citizen = await harness.session("MASYARAKAT");
  const forbidden = await call("POST", path, { cookie: citizen.cookie, token: citizen.token, body });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.body.error.code, "FORBIDDEN");
});

test("GET card history is ADMIN-only and returns the full number", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-C11", card: false });
  await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token, body: { ...VALID, cardNumber: "KTA-HIST-1" },
  });
  await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token,
    body: { ...VALID, cardNumber: "KTA-HIST-0", validFrom: "2025-01-01", validUntil: "2025-12-31" },
  });

  const path = `/api/v1/attendants/${attendant.id}/cards`;
  const history = await call("GET", path, { cookie: session.cookie });
  assert.equal(history.status, 200);
  assert.equal(history.body.data.length, 2);
  assert.equal(history.body.data[0].cardNumber, "KTA-HIST-1", "newest validUntil first");
  assert.equal(history.body.data[0].validFrom, "2026-01-01");
  assert.equal(history.body.data[0].validUntil, "2027-12-31");
  assert.deepEqual(Object.keys(history.body.data[0]).sort(), ["cardNumber", "id", "status", "validFrom", "validUntil"]);

  const noSession = await call("GET", path);
  assert.equal(noSession.status, 401);

  const citizen = await harness.session("MASYARAKAT");
  const forbidden = await call("GET", path, { cookie: citizen.cookie });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.body.error.code, "FORBIDDEN");

  const missing = await call("GET", "/api/v1/attendants/00000000-0000-4000-8000-000000000000/cards", {
    cookie: session.cookie,
  });
  assert.equal(missing.status, 404);
});

test("a PATCH that changes nothing returns 200 and writes no audit row", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-C14", card: false });
  const created = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token,
    body: { cardNumber: "KTA-NOOP", validFrom: "2026-01-01", validUntil: "2027-12-31", status: "AKTIF" },
  });
  const path = `/api/v1/attendants/${attendant.id}/cards/${created.body.data.id}`;

  const before = store.audits.length;
  const noop = await call("PATCH", path, {
    cookie: session.cookie, token: session.token,
    body: { status: "AKTIF", validUntil: "2027-12-31" },
  });
  assert.equal(noop.status, 200);
  assert.equal(noop.body.data.status, "AKTIF");
  assert.equal(noop.body.data.validUntil, "2027-12-31");
  assert.equal(store.audits.length, before, "echoing stored values must not create an audit row");
});

test("a PATCH that changes only validUntil is applied and audited", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-C15", card: false });
  const created = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token,
    body: { cardNumber: "KTA-EXT", validFrom: "2026-01-01", validUntil: "2027-12-31", status: "AKTIF" },
  });
  const path = `/api/v1/attendants/${attendant.id}/cards/${created.body.data.id}`;

  const before = store.audits.length;
  const extended = await call("PATCH", path, {
    cookie: session.cookie, token: session.token,
    body: { status: "AKTIF", validUntil: "2028-06-30" },
  });
  assert.equal(extended.status, 200, "an unchanged status must not block a legal field change");
  assert.equal(extended.body.data.status, "AKTIF");
  assert.equal(extended.body.data.validUntil, "2028-06-30");
  assert.equal(store.audits.length, before + 1);
  assert.equal(store.audits.at(-1)!.action, "UPDATE");
});

test("DICABUT is final: neither AKTIF nor DIBEKUKAN is reachable", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-C16", card: false });
  const created = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token,
    body: { cardNumber: "KTA-FINAL", validFrom: "2026-01-01", validUntil: "2027-12-31", status: "AKTIF" },
  });
  const path = `/api/v1/attendants/${attendant.id}/cards/${created.body.data.id}`;

  const revoked = await call("PATCH", path, {
    cookie: session.cookie, token: session.token, body: { status: "DICABUT" },
  });
  assert.equal(revoked.status, 200);

  const before = store.audits.length;
  for (const target of ["AKTIF", "DIBEKUKAN"] as const) {
    const rejected = await call("PATCH", path, {
      cookie: session.cookie, token: session.token, body: { status: target },
    });
    assert.equal(rejected.status, 409, target);
    assert.equal(rejected.body.error.code, "INVALID_STATUS_TRANSITION", target);
  }
  assert.equal(store.audits.length, before, "rejected transitions must not be audited");

  // The revocation itself remains in the history; it is never deleted.
  const history = await call("GET", `/api/v1/attendants/${attendant.id}/cards`, { cookie: session.cookie });
  assert.equal(history.body.data.length, 1);
  assert.equal(history.body.data[0].status, "DICABUT");
});

test("DIBEKUKAN can move directly to DICABUT", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-C17", card: false });
  const created = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token,
    body: { ...VALID, cardNumber: "KTA-FREEZE-REVOKE" },
  });
  const path = `/api/v1/attendants/${attendant.id}/cards/${created.body.data.id}`;

  const frozen = await call("PATCH", path, {
    cookie: session.cookie, token: session.token, body: { status: "DIBEKUKAN" },
  });
  assert.equal(frozen.status, 200);

  const before = store.audits.length;
  const revoked = await call("PATCH", path, {
    cookie: session.cookie, token: session.token, body: { status: "DICABUT" },
  });
  assert.equal(revoked.status, 200);
  assert.equal(revoked.body.data.status, "DICABUT");
  assert.equal(store.audits.length, before + 1);
});

test("an expired KTA keeps its AKTIF status instead of being auto-revoked", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-C18", card: false });
  const location = store.seedLocation({ name: "Lokasi KTA Kedaluwarsa" });

  const created = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token,
    body: { ...VALID, cardNumber: "KTA-EXPIRED-STATUS", validFrom: "2025-01-01", validUntil: "2025-06-30" },
  });
  const path = `/api/v1/attendants/${attendant.id}/cards`;

  // A placement outside the card window is rejected, but that must not mutate the card.
  const before = store.audits.length;
  const placement = await call("POST", `/api/v1/attendants/${attendant.id}/placements`, {
    cookie: session.cookie, token: session.token,
    body: { locationId: location.id, startAt: "2026-03-01T00:00:00Z" },
  });
  assert.equal(placement.status, 409);
  assert.equal(store.audits.length, before, "a rejected placement must not audit or mutate the card");

  const history = await call("GET", path, { cookie: session.cookie });
  assert.equal(history.status, 200);
  assert.equal(history.body.data[0].id, created.body.data.id);
  assert.equal(history.body.data[0].status, "AKTIF", "expiry is not a revocation");
});

test("public verification reflects card status and never exposes the full number", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-C12", card: false });
  const location = store.seedLocation({ name: "Lokasi Verifikasi" });

  const created = await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token,
    body: { ...VALID, cardNumber: "KTA-VERIFY-9", validFrom: "2026-01-01", validUntil: "2027-12-31" },
  });
  const cardId = created.body.data.id;
  await store.createPlacement(attendant.id, { locationId: location.id, startAt: new Date("2026-01-01T00:00:00Z") }, session.userId);

  const at = "2026-06-15T10:00:00Z";
  const active = await call("GET", `/api/v1/attendants/${attendant.id}/verification?locationId=${location.id}&at=${at}`);
  assert.equal(active.status, 200);
  assert.equal(active.body.data.result, "COCOK");
  assert.equal(active.body.data.card.cardNumberMasked, "****FY-9");
  assert.equal(active.body.data.card.validFrom, "2026-01-01");
  assert.equal(active.body.data.card.validUntil, "2027-12-31");
  assert.equal(JSON.stringify(active.body).includes("KTA-VERIFY-9"), false, "public payload must not carry the full number");
  assert.equal(
    Object.prototype.hasOwnProperty.call(active.body.data.placement, "locationName"),
    false,
    "the unused internal locationName must not leak into the public DTO",
  );

  // The public and ADMIN views of the same card must serialize dates identically.
  const adminHistory = await call("GET", `/api/v1/attendants/${attendant.id}/cards`, { cookie: session.cookie });
  assert.equal(adminHistory.body.data[0].validFrom, active.body.data.card.validFrom);
  assert.equal(adminHistory.body.data[0].validUntil, active.body.data.card.validUntil);

  for (const next of ["DIBEKUKAN", "DICABUT"] as const) {
    const patched = await call("PATCH", `/api/v1/attendants/${attendant.id}/cards/${cardId}`, {
      cookie: session.cookie, token: session.token, body: { status: next },
    });
    assert.equal(patched.status, 200);
    const verified = await call("GET", `/api/v1/attendants/${attendant.id}/verification?locationId=${location.id}&at=${at}`);
    assert.equal(verified.body.data.result, "KTA_TIDAK_AKTIF", next);
    if (next === "DIBEKUKAN") {
      await call("PATCH", `/api/v1/attendants/${attendant.id}/cards/${cardId}`, {
        cookie: session.cookie, token: session.token, body: { status: "AKTIF" },
      });
    }
  }
});

test("an expired card does not verify as COCOK", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-C13", card: false });
  const location = store.seedLocation({ name: "Lokasi Kedaluwarsa" });

  await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token,
    body: { ...VALID, cardNumber: "KTA-EXPIRED", validFrom: "2025-01-01", validUntil: "2025-06-30" },
  });
  await store.createPlacement(attendant.id, { locationId: location.id, startAt: new Date("2025-01-01T00:00:00Z") }, session.userId);

  const inside = await call("GET", `/api/v1/attendants/${attendant.id}/verification?locationId=${location.id}&at=2025-03-01T00:00:00Z`);
  assert.equal(inside.body.data.result, "COCOK", "valid on a historical date inside the card window");
  assert.equal(inside.body.data.card.validFrom, "2025-01-01");
  assert.equal(inside.body.data.card.validUntil, "2025-06-30");

  // The last validUntil calendar day stays valid through its final UTC second.
  const lastDay = await call("GET", `/api/v1/attendants/${attendant.id}/verification?locationId=${location.id}&at=2025-06-30T23:59:59Z`);
  assert.equal(lastDay.body.data.result, "COCOK", "validUntil is inclusive on the UTC calendar day");
  assert.equal(lastDay.body.data.card.validUntil, "2025-06-30");

  const afterExpiry = await call("GET", `/api/v1/attendants/${attendant.id}/verification?locationId=${location.id}&at=2025-07-01T00:00:00Z`);
  assert.equal(afterExpiry.body.data.result, "KTA_TIDAK_AKTIF");
});
