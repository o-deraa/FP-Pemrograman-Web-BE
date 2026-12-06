import assert from "node:assert/strict";
import { test } from "node:test";
import { endOf, findOverlap, overlaps } from "../src/modules/master/intervals";

const interval = (start: string, end: string | null) => ({
  startAt: new Date(start),
  endAt: end === null ? null : new Date(end),
});

test("touching half-open intervals do not overlap", () => {
  const first = interval("2026-03-01T00:00:00Z", "2026-04-01T00:00:00Z");
  const second = interval("2026-04-01T00:00:00Z", "2026-05-01T00:00:00Z");
  assert.equal(overlaps(first, second), false);
  assert.equal(overlaps(second, first), false);
});

test("a one-millisecond intersection still counts as an overlap", () => {
  const first = interval("2026-03-01T00:00:00Z", "2026-04-01T00:00:00Z");
  const second = interval("2026-03-31T23:59:59.999Z", "2026-05-01T00:00:00Z");
  assert.equal(overlaps(first, second), true);
});

test("an open-ended interval overlaps every later interval", () => {
  const open = interval("2026-03-01T00:00:00Z", null);
  assert.equal(overlaps(open, interval("2026-09-01T00:00:00Z", "2026-10-01T00:00:00Z")), true);
  assert.equal(overlaps(interval("2026-09-01T00:00:00Z", "2026-10-01T00:00:00Z"), open), true);
  assert.equal(endOf(open), Number.POSITIVE_INFINITY);
});

test("an interval entirely before an open-ended one does not overlap it", () => {
  const earlier = interval("2026-01-01T00:00:00Z", "2026-03-01T00:00:00Z");
  const open = interval("2026-03-01T00:00:00Z", null);
  assert.equal(overlaps(earlier, open), false);
});

test("findOverlap can exclude the record being shortened", () => {
  const existing = [
    { id: "a", ...interval("2026-03-01T00:00:00Z", "2026-04-01T00:00:00Z") },
    { id: "b", ...interval("2026-04-01T00:00:00Z", null) },
  ];
  const shortened = { ...interval("2026-03-01T00:00:00Z", "2026-04-01T00:00:00Z") };

  assert.equal(findOverlap(shortened, existing, "a"), null);
  assert.equal(findOverlap({ ...shortened, endAt: new Date("2026-04-02T00:00:00Z") }, existing, "a")?.id, "b");
});

/**
 * The real concurrency guarantee comes from `SELECT ... FOR UPDATE` on the ParkingAttendant
 * row inside the PostgreSQL transaction, which the in-memory fake cannot reproduce.
 *
 * This test is deliberately SKIPPED rather than marked as passing: writing it against the
 * shared Neon development database is not permitted, and an unexecuted test must never be
 * reported as proof that the race is handled.
 */
test(
  "two simultaneous placement creates for the same attendant cannot both commit (real PostgreSQL)",
  { skip: "requires an isolated PostgreSQL test database; no writes permitted on shared Neon development" },
  async () => {
    // Intended procedure once an isolated database is available:
    //   1. open two connections, both BEGIN;
    //   2. both POST /attendants/{id}/placements with overlapping startAt;
    //   3. assert exactly one 201 and one 409;
    //   4. assert one AttendantAssignment row and one AuditLog row.
    assert.fail("not executed");
  },
);
