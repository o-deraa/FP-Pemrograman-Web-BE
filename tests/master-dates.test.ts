import assert from "node:assert/strict";
import { test } from "node:test";
import { adminCardResponse, formatDateOnly } from "../src/modules/master/dates";

test("formats the UTC calendar day as YYYY-MM-DD", () => {
  assert.equal(formatDateOnly(new Date("2026-06-30T00:00:00.000Z")), "2026-06-30");
  assert.equal(formatDateOnly(new Date("2026-06-30T23:59:59.999Z")), "2026-06-30");
  assert.equal(formatDateOnly(new Date("2026-07-01T00:00:00.000Z")), "2026-07-01");
});

test("uses UTC, not the local offset of the instant", () => {
  // 01:00 on 1 July at +02:00 is still 30 June in UTC.
  assert.equal(formatDateOnly(new Date("2026-07-01T01:00:00+02:00")), "2026-06-30");
  assert.equal(formatDateOnly(new Date("2026-06-30T23:00:00-02:00")), "2026-07-01");
});

test("admin card DTO keeps identity fields and converts both dates", () => {
  const response = adminCardResponse({
    id: "card-1",
    cardNumber: "KTA-UJI-1",
    status: "AKTIF",
    validFrom: new Date("2026-01-01T00:00:00Z"),
    validUntil: new Date("2027-12-31T00:00:00Z"),
  });

  assert.deepEqual(response, {
    id: "card-1",
    cardNumber: "KTA-UJI-1",
    status: "AKTIF",
    validFrom: "2026-01-01",
    validUntil: "2027-12-31",
  });
});
