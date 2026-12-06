/**
 * Half-open interval arithmetic for attendant placements.
 *
 * Kept separate from Express and Prisma so the overlap rules can be unit-tested
 * directly. The interval is `[start, end)`, and a null `end` means "no scheduled end",
 * i.e. unbounded in the future.
 */

export type Interval = { startAt: Date; endAt: Date | null };

/** `null` end is treated as positive infinity. */
export function endOf(interval: Interval): number {
  return interval.endAt === null ? Number.POSITIVE_INFINITY : interval.endAt.getTime();
}

/**
 * Two half-open intervals overlap when each one starts before the other ends.
 *
 * Touching intervals do not overlap: [10:00, 11:00) and [11:00, 12:00) are adjacent,
 * which is the whole point of the half-open convention.
 */
export function overlaps(a: Interval, b: Interval): boolean {
  return a.startAt.getTime() < endOf(b) && b.startAt.getTime() < endOf(a);
}

export type OverlapInput = Interval & { id?: string };

/**
 * Finds the first interval that overlaps a candidate, ignoring any entry whose `id`
 * matches `excludingId` (used when re-checking an interval that is being shortened).
 */
export function findOverlap(
  candidate: Interval,
  existing: readonly OverlapInput[],
  excludingId?: string,
): OverlapInput | null {
  for (const other of existing) {
    if (excludingId !== undefined && other.id === excludingId) continue;
    if (overlaps(candidate, other)) return other;
  }
  return null;
}
