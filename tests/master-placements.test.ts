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

const at = (iso: string) => new Date(iso);

test("admin creates a placement and exactly one audit row is written", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-P1" });
  const location = store.seedLocation({ name: "Lokasi P1" });
  const before = store.audits.length;

  const created = await call("POST", `/api/v1/attendants/${attendant.id}/placements`, {
    cookie: session.cookie, token: session.token,
    body: { locationId: location.id, startAt: "2026-03-01T00:00:00Z" },
  });

  assert.equal(created.status, 201);
  assert.deepEqual(Object.keys(created.body.data).sort(), ["attendantId", "endAt", "id", "locationId", "startAt"]);
  assert.equal(created.body.data.endAt, null, "a new placement has no scheduled end");

  assert.equal(store.audits.length, before + 1);
  const row = store.audits.at(-1)!;
  assert.equal(row.entityType, "AttendantAssignment");
  assert.equal(row.action, "CREATE");
  assert.equal(row.actorId, session.userId);
});

test("an overlapping placement is rejected with 409 and no audit row", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-P2" });
  const location = store.seedLocation({ name: "Lokasi P2" });
  const path = `/api/v1/attendants/${attendant.id}/placements`;

  const first = await call("POST", path, {
    cookie: session.cookie, token: session.token,
    body: { locationId: location.id, startAt: "2026-03-01T00:00:00Z" },
  });
  assert.equal(first.status, 201);

  const before = store.audits.length;
  const overlapping = await call("POST", path, {
    cookie: session.cookie, token: session.token,
    body: { locationId: location.id, startAt: "2026-05-01T00:00:00Z" },
  });
  assert.equal(overlapping.status, 409);
  assert.equal(overlapping.body.error.code, "CONFLICT");
  assert.equal(store.audits.length, before);
});

test("an adjacent placement is accepted once the previous one has ended", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-P3" });
  const location = store.seedLocation({ name: "Lokasi P3" });
  const path = `/api/v1/attendants/${attendant.id}/placements`;

  const first = await call("POST", path, {
    cookie: session.cookie, token: session.token,
    body: { locationId: location.id, startAt: "2026-03-01T00:00:00Z" },
  });
  const firstId = first.body.data.id;

  const ended = await call("POST", `${path}/${firstId}/end`, {
    cookie: session.cookie, token: session.token, body: { endAt: "2026-04-01T00:00:00Z" },
  });
  assert.equal(ended.status, 200);
  assert.equal(ended.body.data.endAt, "2026-04-01T00:00:00.000Z");

  // Half-open intervals: starting exactly at the previous endAt does not overlap.
  const adjacent = await call("POST", path, {
    cookie: session.cookie, token: session.token,
    body: { locationId: location.id, startAt: "2026-04-01T00:00:00Z" },
  });
  assert.equal(adjacent.status, 201, "touching intervals must be accepted");
});

test("ending is idempotent when the requested endAt matches the stored one", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-P4" });
  const location = store.seedLocation({ name: "Lokasi P4" });
  const path = `/api/v1/attendants/${attendant.id}/placements`;

  const created = await call("POST", path, {
    cookie: session.cookie, token: session.token,
    body: { locationId: location.id, startAt: "2026-03-01T00:00:00Z" },
  });
  const placementId = created.body.data.id;

  const first = await call("POST", `${path}/${placementId}/end`, {
    cookie: session.cookie, token: session.token, body: { endAt: "2026-04-01T00:00:00Z" },
  });
  assert.equal(first.status, 200);

  const before = store.audits.length;
  const second = await call("POST", `${path}/${placementId}/end`, {
    cookie: session.cookie, token: session.token, body: { endAt: "2026-04-01T00:00:00Z" },
  });
  assert.equal(second.status, 200, "repeating the stored endAt is idempotent");
  assert.equal(second.body.data.endAt, "2026-04-01T00:00:00.000Z", "endAt must not move");
  assert.equal(store.audits.length, before, "an idempotent no-op must not write a second audit row");
});

test("a second end asking for a different endAt is rejected with 409", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-P4B" });
  const location = store.seedLocation({ name: "Lokasi P4B" });
  const path = `/api/v1/attendants/${attendant.id}/placements`;

  const created = await call("POST", path, {
    cookie: session.cookie, token: session.token,
    body: { locationId: location.id, startAt: "2026-03-01T00:00:00Z" },
  });
  const placementId = created.body.data.id;

  await call("POST", `${path}/${placementId}/end`, {
    cookie: session.cookie, token: session.token, body: { endAt: "2026-04-01T00:00:00Z" },
  });

  const before = store.audits.length;
  const conflicting = await call("POST", `${path}/${placementId}/end`, {
    cookie: session.cookie, token: session.token, body: { endAt: "2026-05-05T00:00:00Z" },
  });
  assert.equal(conflicting.status, 409);
  assert.equal(conflicting.body.error.code, "CONFLICT");
  assert.equal(store.audits.length, before, "a rejected end must not write an audit row");

  // The stored history is unchanged.
  const history = await call("GET", path, { cookie: session.cookie });
  assert.equal(history.body.data[0].endAt, "2026-04-01T00:00:00.000Z");
});

test("endAt must be later than startAt", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-P5" });
  const location = store.seedLocation({ name: "Lokasi P5" });
  const path = `/api/v1/attendants/${attendant.id}/placements`;

  const created = await call("POST", path, {
    cookie: session.cookie, token: session.token,
    body: { locationId: location.id, startAt: "2026-03-01T00:00:00Z" },
  });
  const placementId = created.body.data.id;

  for (const bad of ["2026-03-01T00:00:00Z", "2026-02-01T00:00:00Z"]) {
    const response = await call("POST", `${path}/${placementId}/end`, {
      cookie: session.cookie, token: session.token, body: { endAt: bad },
    });
    assert.equal(response.status, 422, bad);
    assert.equal(response.body.error.code, "VALIDATION_ERROR");
  }
});

test("an end on an already-ended placement follows the idempotency rule", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-P6" });
  const location = store.seedLocation({ name: "Lokasi P6" });
  const path = `/api/v1/attendants/${attendant.id}/placements`;

  const first = await call("POST", path, {
    cookie: session.cookie, token: session.token,
    body: { locationId: location.id, startAt: "2026-03-01T00:00:00Z" },
  });
  await call("POST", `${path}/${first.body.data.id}/end`, {
    cookie: session.cookie, token: session.token, body: { endAt: "2026-03-10T00:00:00Z" },
  });
  const second = await call("POST", path, {
    cookie: session.cookie, token: session.token,
    body: { locationId: location.id, startAt: "2026-03-10T00:00:00Z" },
  });
  assert.equal(second.status, 201);

  // Repeating the stored end is idempotent; asking for anything else is a conflict, so a
  // stored endAt can never be moved onto a later placement.
  const repeated = await call("POST", `${path}/${first.body.data.id}/end`, {
    cookie: session.cookie, token: session.token, body: { endAt: "2026-03-10T00:00:00Z" },
  });
  assert.equal(repeated.status, 200);
  assert.equal(repeated.body.data.endAt, "2026-03-10T00:00:00.000Z");

  const stretched = await call("POST", `${path}/${first.body.data.id}/end`, {
    cookie: session.cookie, token: session.token, body: { endAt: "2026-03-15T00:00:00Z" },
  });
  assert.equal(stretched.status, 409, "the stored endAt cannot be moved later");
});

test("ineligible profile or location is rejected with 409, unknown references with 404", async () => {
  const session = await setUp();
  const location = store.seedLocation({ name: "Lokasi Aktif P7" });
  const inactiveLocation = store.seedLocation({ name: "Lokasi Nonaktif P7", status: "NONAKTIF" });
  const inactiveAttendant = store.seedAttendant({ code: "JK-P7-OFF", isActive: false });
  const activeAttendant = store.seedAttendant({ code: "JK-P7-ON" });

  const inactiveProfile = await call("POST", `/api/v1/attendants/${inactiveAttendant.id}/placements`, {
    cookie: session.cookie, token: session.token,
    body: { locationId: location.id, startAt: "2026-03-01T00:00:00Z" },
  });
  assert.equal(inactiveProfile.status, 409);
  assert.equal(inactiveProfile.body.error.code, "CONFLICT");

  const inactivePlace = await call("POST", `/api/v1/attendants/${activeAttendant.id}/placements`, {
    cookie: session.cookie, token: session.token,
    body: { locationId: inactiveLocation.id, startAt: "2026-03-01T00:00:00Z" },
  });
  assert.equal(inactivePlace.status, 409);

  const unknownLocation = await call("POST", `/api/v1/attendants/${activeAttendant.id}/placements`, {
    cookie: session.cookie, token: session.token,
    body: { locationId: "00000000-0000-4000-8000-000000000000", startAt: "2026-03-01T00:00:00Z" },
  });
  assert.equal(unknownLocation.status, 404);

  const unknownAttendant = await call("POST", "/api/v1/attendants/00000000-0000-4000-8000-000000000000/placements", {
    cookie: session.cookie, token: session.token,
    body: { locationId: location.id, startAt: "2026-03-01T00:00:00Z" },
  });
  assert.equal(unknownAttendant.status, 404);
});

test("malformed placement bodies are rejected with 422", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-P8" });
  const location = store.seedLocation({ name: "Lokasi P8" });
  const path = `/api/v1/attendants/${attendant.id}/placements`;

  const cases = [
    { locationId: location.id },
    { startAt: "2026-03-01T00:00:00Z" },
    { locationId: "not-a-uuid", startAt: "2026-03-01T00:00:00Z" },
    { locationId: location.id, startAt: "bukan-tanggal" },
    { locationId: location.id, startAt: "2026-03-01T00:00:00Z", endAt: "2026-04-01T00:00:00Z" },
  ];
  for (const body of cases) {
    const response = await call("POST", path, { cookie: session.cookie, token: session.token, body });
    assert.equal(response.status, 422, JSON.stringify(body));
    assert.equal(response.body.error.code, "VALIDATION_ERROR");
  }
});

test("placement mutations require ADMIN, a session, and a valid CSRF token", async () => {
  const attendant = store.seedAttendant({ code: "JK-P9" });
  const location = store.seedLocation({ name: "Lokasi P9" });
  const path = `/api/v1/attendants/${attendant.id}/placements`;
  const body = { locationId: location.id, startAt: "2026-03-01T00:00:00Z" };

  const noSession = await call("POST", path, { body });
  assert.equal(noSession.status, 403);
  assert.equal(noSession.body.error.code, "CSRF_INVALID");

  const challenge = harness.preAuth();
  const unauthenticated = await call("POST", path, { cookie: challenge.cookie, token: challenge.token, body });
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.body.error.code, "UNAUTHENTICATED");

  const citizen = await harness.session("MASYARAKAT");
  const forbidden = await call("POST", path, { cookie: citizen.cookie, token: citizen.token, body });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.body.error.code, "FORBIDDEN");
});

test("GET placement history is ADMIN-only and keeps ended placements", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-P10" });
  const location = store.seedLocation({ name: "Lokasi P10" });
  const path = `/api/v1/attendants/${attendant.id}/placements`;

  const created = await call("POST", path, {
    cookie: session.cookie, token: session.token,
    body: { locationId: location.id, startAt: "2026-03-01T00:00:00Z" },
  });
  await call("POST", `${path}/${created.body.data.id}/end`, {
    cookie: session.cookie, token: session.token, body: { endAt: "2026-04-01T00:00:00Z" },
  });

  const history = await call("GET", path, { cookie: session.cookie });
  assert.equal(history.status, 200);
  assert.equal(history.body.data.length, 1, "an ended placement stays in the history");
  assert.equal(history.body.data[0].endAt, "2026-04-01T00:00:00.000Z");

  const noSession = await call("GET", path);
  assert.equal(noSession.status, 401);

  const citizen = await harness.session("MASYARAKAT");
  const forbidden = await call("GET", path, { cookie: citizen.cookie });
  assert.equal(forbidden.status, 403);

  const missing = await call("GET", "/api/v1/attendants/00000000-0000-4000-8000-000000000000/placements", {
    cookie: session.cookie,
  });
  assert.equal(missing.status, 404);
});

test("historical verification follows the placement period that applied at that date", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-P11" });
  const locationA = store.seedLocation({ name: "Lokasi Sebelas A" });
  const locationB = store.seedLocation({ name: "Lokasi Sebelas B" });
  const path = `/api/v1/attendants/${attendant.id}/placements`;

  await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token,
    body: { cardNumber: "KTA-P11", validFrom: "2026-01-01", validUntil: "2027-12-31", status: "AKTIF" },
  });

  const first = await call("POST", path, {
    cookie: session.cookie, token: session.token,
    body: { locationId: locationA.id, startAt: "2026-03-01T00:00:00Z" },
  });
  await call("POST", `${path}/${first.body.data.id}/end`, {
    cookie: session.cookie, token: session.token, body: { endAt: "2026-04-01T00:00:00Z" },
  });
  const second = await call("POST", path, {
    cookie: session.cookie, token: session.token,
    body: { locationId: locationB.id, startAt: "2026-04-01T00:00:00Z" },
  });
  assert.equal(second.status, 201);

  // Inside the first window at location A.
  const firstWindow = await call("GET", `/api/v1/attendants/${attendant.id}/verification?locationId=${locationA.id}&at=2026-03-15T00:00:00Z`);
  assert.equal(firstWindow.body.data.result, "COCOK");

  // Same date, but asked about location B: the attendant was recorded elsewhere then.
  const wrongLocation = await call("GET", `/api/v1/attendants/${attendant.id}/verification?locationId=${locationB.id}&at=2026-03-15T00:00:00Z`);
  assert.equal(wrongLocation.body.data.result, "TERDAFTAR_LOKASI_LAIN");

  // endAt is exclusive: at exactly 2026-04-01 the first placement is over and the second applies.
  const boundary = await call("GET", `/api/v1/attendants/${attendant.id}/verification?locationId=${locationB.id}&at=2026-04-01T00:00:00Z`);
  assert.equal(boundary.body.data.result, "COCOK");

  const boundaryA = await call("GET", `/api/v1/attendants/${attendant.id}/verification?locationId=${locationA.id}&at=2026-04-01T00:00:00Z`);
  assert.equal(boundaryA.body.data.result, "TERDAFTAR_LOKASI_LAIN");
});

test("placement is rejected when the attendant has no KTA, a non-AKTIF KTA, or an out-of-period KTA", async () => {
  const session = await setUp();
  const location = store.seedLocation({ name: "Lokasi KTA" });

  const cases: Array<{ code: string; card: Parameters<typeof store.seedAttendant>[0]["card"]; startAt: string }> = [
    { code: "JK-K0", card: false, startAt: "2026-03-01T00:00:00Z" },
    { code: "JK-K1", card: { status: "DIBEKUKAN" }, startAt: "2026-03-01T00:00:00Z" },
    { code: "JK-K2", card: { status: "DICABUT" }, startAt: "2026-03-01T00:00:00Z" },
    {
      code: "JK-K3",
      card: { validFrom: new Date(Date.UTC(2026, 5, 1)), validUntil: new Date(Date.UTC(2026, 11, 31)) },
      startAt: "2026-03-01T00:00:00Z",
    },
    {
      code: "JK-K4",
      card: { validFrom: new Date(Date.UTC(2025, 0, 1)), validUntil: new Date(Date.UTC(2025, 11, 31)) },
      startAt: "2026-03-01T00:00:00Z",
    },
  ];

  for (const testCase of cases) {
    const attendant = store.seedAttendant({ code: testCase.code, card: testCase.card });
    const before = store.audits.length;
    const response = await call("POST", `/api/v1/attendants/${attendant.id}/placements`, {
      cookie: session.cookie,
      token: session.token,
      body: { locationId: location.id, startAt: testCase.startAt },
    });
    assert.equal(response.status, 409, `${testCase.code} must be rejected`);
    assert.equal(response.body.error.code, "CONFLICT", testCase.code);
    assert.equal(store.audits.length, before, `${testCase.code} must not be audited`);
  }
});

test("placement is accepted when an AKTIF KTA is valid on the startAt calendar day", async () => {
  const session = await setUp();
  const location = store.seedLocation({ name: "Lokasi KTA Valid" });
  const attendant = store.seedAttendant({
    code: "JK-K5",
    card: { validFrom: new Date(Date.UTC(2026, 0, 1)), validUntil: new Date(Date.UTC(2026, 11, 31)) },
  });

  const before = store.audits.length;
  const response = await call("POST", `/api/v1/attendants/${attendant.id}/placements`, {
    cookie: session.cookie,
    token: session.token,
    body: { locationId: location.id, startAt: "2026-03-01T00:00:00Z" },
  });
  assert.equal(response.status, 201);
  assert.equal(store.audits.length, before + 1);
});

test("a KTA that expires later the same day still covers a placement starting that day", async () => {
  const session = await setUp();
  const location = store.seedLocation({ name: "Lokasi Batas" });
  const attendant = store.seedAttendant({
    code: "JK-K6",
    card: { validFrom: new Date(Date.UTC(2026, 0, 1)), validUntil: new Date(Date.UTC(2026, 2, 1)) },
  });

  // validUntil is a calendar day, inclusive: the card is still valid at 23:59 on 1 March,
  // and the placement does not have to end inside the card window.
  const response = await call("POST", `/api/v1/attendants/${attendant.id}/placements`, {
    cookie: session.cookie,
    token: session.token,
    body: { locationId: location.id, startAt: "2026-03-01T23:59:59Z" },
  });
  assert.equal(response.status, 201);

  const nextDay = store.seedAttendant({
    code: "JK-K7",
    card: { validFrom: new Date(Date.UTC(2026, 0, 1)), validUntil: new Date(Date.UTC(2026, 2, 1)) },
  });
  const afterExpiry = await call("POST", `/api/v1/attendants/${nextDay.id}/placements`, {
    cookie: session.cookie,
    token: session.token,
    body: { locationId: location.id, startAt: "2026-03-02T00:00:00Z" },
  });
  assert.equal(afterExpiry.status, 409, "the day after validUntil is outside the card window");
});

test("placement is rejected when the attendant has only a non-RESMI_AKTIF location option", async () => {
  const session = await setUp();
  const inactiveLocation = store.seedLocation({ name: "Lokasi P13 Nonaktif", status: "NONAKTIF" });
  const attendant = store.seedAttendant({ code: "JK-K8" });

  const response = await call("POST", `/api/v1/attendants/${attendant.id}/placements`, {
    cookie: session.cookie,
    token: session.token,
    body: { locationId: inactiveLocation.id, startAt: "2026-03-01T00:00:00Z" },
  });
  assert.equal(response.status, 409);
});

test("no public payload exposes private placement fields", async () => {
  const session = await setUp();
  const attendant = store.seedAttendant({ code: "JK-P12", card: false });
  const location = store.seedLocation({ name: "Lokasi P12" });

  await call("POST", `/api/v1/attendants/${attendant.id}/cards`, {
    cookie: session.cookie, token: session.token,
    body: { cardNumber: "KTA-PRIVATE-42", validFrom: "2026-01-01", validUntil: "2027-12-31", status: "AKTIF" },
  });
  await call("POST", `/api/v1/attendants/${attendant.id}/placements`, {
    cookie: session.cookie, token: session.token,
    body: { locationId: location.id, startAt: "2026-03-01T00:00:00Z" },
  });

  const verification = await call("GET", `/api/v1/attendants/${attendant.id}/verification?locationId=${location.id}&at=2026-03-15T00:00:00Z`);
  const serialized = JSON.stringify(verification.body);
  assert.equal(serialized.includes("KTA-PRIVATE-42"), false);
  // The public placement DTO matches the AttendantPlacement contract exactly: ids only,
  // no internal audit or profile fields.
  assert.deepEqual(
    Object.keys(verification.body.data.placement).sort(),
    ["attendantId", "endAt", "id", "locationId", "startAt"],
  );
  assert.match(verification.body.data.disclaimer, /SIMULASI/);
  assert.equal(/ilegal|liar/i.test(serialized), false, "neutral wording only");
});
