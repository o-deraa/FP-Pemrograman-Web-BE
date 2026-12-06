/**
 * AuditLog writing for master-data mutations (P5C-1).
 *
 * The contract for every administrative mutation is: the entity change and exactly
 * one AuditLog row are committed together, or neither is. `auditedWork` enforces the
 * ordering - entity write first, audit second - and the caller supplies a client
 * obtained from `$transaction`, so a throw from either step aborts the transaction.
 */

export type AuditAction = "CREATE" | "UPDATE";

export type AuditEntityType =
  | "ReportCategory"
  | "ParkingLocation"
  | "ParkingAttendant"
  | "Team"
  | "AttendantCard"
  | "AttendantAssignment";

export type AuditEntry = {
  actorId: string;
  entityType: AuditEntityType;
  entityId: string;
  action: AuditAction;
  /** Snapshot before the change; null for CREATE. */
  before: unknown;
  /** Snapshot after the change. */
  after: unknown;
};

/**
 * Builds the row payload for `auditLog.create`.
 *
 * Only the fields needed to reconstruct what changed are stored. Credentials, tokens,
 * and connection details never reach this function because callers pass entity
 * snapshots, not request bodies.
 */
export function auditData(entry: AuditEntry) {
  return {
    actorId: entry.actorId,
    entityType: entry.entityType,
    entityId: entry.entityId,
    action: entry.action,
    detailJson: {
      before: entry.before ?? null,
      after: entry.after ?? null,
    },
  };
}

/**
 * Runs `work`, then `audit` with its result. If either throws, the rejection propagates
 * so the surrounding transaction rolls back both the entity change and the audit row.
 */
export async function auditedWork<T>(
  work: () => Promise<T>,
  audit: (result: T) => Promise<unknown>,
): Promise<T> {
  const result = await work();
  await audit(result);
  return result;
}
