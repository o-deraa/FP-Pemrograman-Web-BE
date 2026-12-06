/**
 * Length limits for master-data writes (P5C-1 hardening).
 *
 * One source of truth for the routes, so a route cannot drift from the documented
 * contract. These mirror the `maxLength` values in docs/openapi.yaml and the
 * `minLength` values that were already in the contract.
 *
 * The Prisma columns are `String` (PostgreSQL `text`), which has no length limit, so
 * these are a product rule enforced at the HTTP boundary, not a database constraint.
 * Existing data was audited before the limits were applied: the longest stored value
 * in the development database is 62 characters, well inside every limit.
 */
import type { StringRule } from "./body";

export const FIELD_LIMITS = {
  categoryName: { min: 1, max: 120 },
  locationName: { min: 1, max: 120 },
  locationCode: { min: 1, max: 64 },
  /** Empty string allowed: a cleared note, an explicit `null` is the preferred way. */
  locationAddressNote: { min: 0, max: 500 },
  attendantName: { min: 2, max: 120 },
  attendantCode: { min: 1, max: 64 },
  teamName: { min: 1, max: 120 },
  /** Unique globally. 64 is compatible with all audited existing card numbers. */
  cardNumber: { min: 1, max: 64 },
} as const satisfies Record<string, StringRule>;
