import assert from "node:assert/strict";
import { test } from "node:test";
import type { AttendantDetailRecord } from "../src/modules/master/store";
import {
  SIMULATION_NOTE,
  cardActiveAt,
  maskCardNumber,
  placementActiveAt,
  verifyAttendant,
} from "../src/modules/master/verification";

const LOCATION_A = { id: "loc-a", name: "Pasar Baru", status: "RESMI_AKTIF" as const };
const LOCATION_B = { id: "loc-b", name: "Stasiun Kota", status: "RESMI_AKTIF" as const };
const LOCATION_OFF = { id: "loc-off", name: "Lokasi Nonaktif", status: "NONAKTIF" as const };

const AT = new Date("2026-06-15T10:00:00Z");

function attendant(overrides: Partial<AttendantDetailRecord> = {}): AttendantDetailRecord {
  return {
    id: "att-1",
    code: "JK-001",
    name: "Jukir Contoh",
    isActive: true,
    sourceType: "SIMULASI",
    cards: [{ cardNumber: "KTA-2026-0001", status: "AKTIF", validFrom: new Date("2026-01-01T00:00:00Z"), validUntil: new Date("2027-12-31T00:00:00Z") }],
    assignments: [{ id: "pl-1", startAt: new Date("2026-01-01T00:00:00Z"), endAt: null, location: LOCATION_A }],
    ...overrides,
  };
}

const verify = (input: Parameters<typeof verifyAttendant>[0]) => verifyAttendant(input);

test("COCOK when card and placement match the requested location and time", () => {
  const outcome = verify({ attendant: attendant(), location: LOCATION_A, locationRequested: true, at: AT });
  assert.equal(outcome.result, "COCOK");
  assert.equal(outcome.placement?.locationId, LOCATION_A.id);
});

test("TIDAK_DITEMUKAN for an unknown attendant, without implying wrongdoing", () => {
  const outcome = verify({ attendant: null, location: LOCATION_A, locationRequested: true, at: AT });
  assert.equal(outcome.result, "TIDAK_DITEMUKAN");
  assert.equal(outcome.card, null);
  assert.equal(/ilegal|melanggar|kriminal/i.test(outcome.note), false);
});

test("DATA_TIDAK_MEMADAI when the profile is inactive, not reported as an expired card", () => {
  const outcome = verify({ attendant: attendant({ isActive: false }), location: LOCATION_A, locationRequested: true, at: AT });
  assert.equal(outcome.result, "DATA_TIDAK_MEMADAI");
  assert.match(outcome.note, /tidak aktif/);
  assert.equal(/KTA (dicabut|kedaluwarsa)/i.test(outcome.note), false);
});

test("DATA_TIDAK_MEMADAI when the attendant has no card at all", () => {
  const outcome = verify({ attendant: attendant({ cards: [] }), location: LOCATION_A, locationRequested: true, at: AT });
  assert.equal(outcome.result, "DATA_TIDAK_MEMADAI");
  assert.equal(outcome.card, null);
});

test("KTA_TIDAK_AKTIF for suspended, revoked and out-of-window cards", () => {
  const variants = [
    { cardNumber: "KTA-1", status: "DIBEKUKAN" as const, validFrom: new Date("2026-01-01T00:00:00Z"), validUntil: new Date("2027-12-31T00:00:00Z") },
    { cardNumber: "KTA-2", status: "DICABUT" as const, validFrom: new Date("2026-01-01T00:00:00Z"), validUntil: new Date("2027-12-31T00:00:00Z") },
    { cardNumber: "KTA-3", status: "AKTIF" as const, validFrom: new Date("2025-01-01T00:00:00Z"), validUntil: new Date("2025-12-31T00:00:00Z") },
    { cardNumber: "KTA-4", status: "AKTIF" as const, validFrom: new Date("2027-01-01T00:00:00Z"), validUntil: new Date("2028-12-31T00:00:00Z") },
  ];
  for (const card of variants) {
    const outcome = verify({ attendant: attendant({ cards: [card] }), location: LOCATION_A, locationRequested: true, at: AT });
    assert.equal(outcome.result, "KTA_TIDAK_AKTIF", card.cardNumber);
  }
});

test("LOKASI_BELUM_DIPILIH never produces COCOK without a selected location", () => {
  const outcome = verify({ attendant: attendant(), location: null, locationRequested: false, at: AT });
  assert.equal(outcome.result, "LOKASI_BELUM_DIPILIH");
  assert.notEqual(outcome.result, "COCOK");
  assert.equal(outcome.placement, null);
});

test("LOKASI_TIDAK_AKTIF for a location that is not RESMI_AKTIF", () => {
  const outcome = verify({ attendant: attendant(), location: LOCATION_OFF, locationRequested: true, at: AT });
  assert.equal(outcome.result, "LOKASI_TIDAK_AKTIF");
});

test("TERDAFTAR_LOKASI_LAIN when the placement is at another location at that time", () => {
  const outcome = verify({ attendant: attendant(), location: LOCATION_B, locationRequested: true, at: AT });
  assert.equal(outcome.result, "TERDAFTAR_LOKASI_LAIN");
  assert.equal(outcome.placement?.locationId, LOCATION_A.id);
});

test("DATA_TIDAK_MEMADAI when no placement covers the requested instant", () => {
  const cards = [{ cardNumber: "KTA-2026-0001", status: "AKTIF" as const, validFrom: new Date("2024-01-01T00:00:00Z"), validUntil: new Date("2028-12-31T00:00:00Z") }];
  const placements = [{ id: "pl-1", startAt: new Date("2026-01-01T00:00:00Z"), endAt: null, location: LOCATION_A }];
  const outcome = verify({ attendant: attendant({ cards, assignments: placements }), location: LOCATION_A, locationRequested: true, at: new Date("2025-06-01T00:00:00Z") });
  assert.equal(outcome.result, "DATA_TIDAK_MEMADAI");
  assert.equal(outcome.card?.cardNumberMasked, "****0001", "the valid card is still reported");
});

test("card validity is inclusive of both calendar dates and ignores the time of day", () => {
  const card = { cardNumber: "KTA-9", status: "AKTIF" as const, validFrom: new Date("2026-06-15T00:00:00Z"), validUntil: new Date("2026-06-15T00:00:00Z") };
  assert.equal(cardActiveAt(card, new Date("2026-06-15T00:00:00Z")), true);
  assert.equal(cardActiveAt(card, new Date("2026-06-15T23:59:59Z")), true, "still valid at the end of validUntil");
  assert.equal(cardActiveAt(card, new Date("2026-06-14T23:59:59Z")), false);
  assert.equal(cardActiveAt(card, new Date("2026-06-16T00:00:01Z")), false);
});

test("placement intervals are half-open: start inclusive, end exclusive", () => {
  const placement = { id: "pl", startAt: new Date("2026-06-01T00:00:00Z"), endAt: new Date("2026-06-10T00:00:00Z"), location: LOCATION_A };
  assert.equal(placementActiveAt(placement, new Date("2026-06-01T00:00:00Z")), true);
  assert.equal(placementActiveAt(placement, new Date("2026-06-09T23:59:59Z")), true);
  assert.equal(placementActiveAt(placement, new Date("2026-06-10T00:00:00Z")), false);
  assert.equal(placementActiveAt(placement, new Date("2026-05-31T23:59:59Z")), false);
  assert.equal(placementActiveAt({ ...placement, endAt: null }, new Date("2030-01-01T00:00:00Z")), true);
});

test("verification uses the card that is valid at the requested instant", () => {
  const cards = [
    { cardNumber: "KTA-NEW", status: "AKTIF" as const, validFrom: new Date("2027-01-01T00:00:00Z"), validUntil: new Date("2028-12-31T00:00:00Z") },
    { cardNumber: "KTA-OLD", status: "DICABUT" as const, validFrom: new Date("2024-01-01T00:00:00Z"), validUntil: new Date("2025-12-31T00:00:00Z") },
  ];
  const outcome = verify({ attendant: attendant({ cards }), location: LOCATION_A, locationRequested: true, at: AT });
  assert.equal(outcome.result, "KTA_TIDAK_AKTIF");
});

test("card numbers are masked for public responses", () => {
  assert.equal(maskCardNumber("KTA-2026-0001"), "****0001");
  assert.equal(maskCardNumber("1234"), "****");
  assert.equal(maskCardNumber("123"), "****");
  const outcome = verify({ attendant: attendant(), location: LOCATION_A, locationRequested: true, at: AT });
  assert.equal(outcome.card?.cardNumberMasked, "****0001");
  assert.equal(JSON.stringify(outcome).includes("KTA-2026-0001"), false);
});

test("no result note asserts that a person is acting unlawfully", () => {
  const outcomes = [
    verify({ attendant: null, location: LOCATION_A, locationRequested: true, at: AT }),
    verify({ attendant: attendant({ isActive: false }), location: LOCATION_A, locationRequested: true, at: AT }),
    verify({ attendant: attendant({ cards: [] }), location: LOCATION_A, locationRequested: true, at: AT }),
    verify({ attendant: attendant(), location: LOCATION_B, locationRequested: true, at: AT }),
    verify({ attendant: attendant(), location: LOCATION_OFF, locationRequested: true, at: AT }),
    verify({ attendant: attendant(), location: null, locationRequested: false, at: AT }),
    verify({ attendant: attendant(), location: LOCATION_A, locationRequested: true, at: new Date("2020-01-01T00:00:00Z") }),
  ];
  for (const outcome of outcomes) {
    assert.equal(/ilegal|liar|kriminal|melanggar/i.test(outcome.note), false, outcome.result);
  }
  assert.match(SIMULATION_NOTE, /SIMULASI/);
});

test("the decision table yields exactly one of the seven documented results", () => {
  const allowed = new Set(["COCOK", "TERDAFTAR_LOKASI_LAIN", "KTA_TIDAK_AKTIF", "LOKASI_TIDAK_AKTIF", "LOKASI_BELUM_DIPILIH", "DATA_TIDAK_MEMADAI", "TIDAK_DITEMUKAN"]);
  const cases = [
    verify({ attendant: null, location: LOCATION_A, locationRequested: true, at: AT }),
    verify({ attendant: attendant({ isActive: false }), location: LOCATION_A, locationRequested: true, at: AT }),
    verify({ attendant: attendant({ cards: [] }), location: LOCATION_A, locationRequested: true, at: AT }),
    verify({ attendant: attendant(), location: LOCATION_A, locationRequested: true, at: AT }),
    verify({ attendant: attendant(), location: LOCATION_B, locationRequested: true, at: AT }),
    verify({ attendant: attendant(), location: LOCATION_OFF, locationRequested: true, at: AT }),
    verify({ attendant: attendant(), location: null, locationRequested: false, at: AT }),
  ];
  for (const outcome of cases) assert.equal(allowed.has(outcome.result), true, outcome.result);
});
