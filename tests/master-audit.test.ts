import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { auditData, auditedWork, type AuditEntry } from "../src/modules/master/audit";

/**
 * A stand-in for `prisma.$transaction`.
 *
 * It reproduces the one property the audit design depends on: writes made inside the
 * callback are only published when the callback resolves. If anything throws, the
 * staging map is discarded, which is what PostgreSQL does on rollback.
 *
 * This proves the ordering and abort behaviour of our own code. It does not prove
 * PostgreSQL's rollback semantics - that guarantee comes from Prisma and is documented,
 * not re-tested here, because no isolated database is available in this environment.
 */
class FakeTransactionalStore {
  private committed = new Map<string, unknown>();
  private stagedAudits: AuditRow[] = [];

  readonly audits: AuditRow[] = [];
  auditShouldFail = false;

  rows(): Map<string, unknown> {
    return new Map(this.committed);
  }

  async $transaction<T>(fn: (tx: FakeTx) => Promise<T>): Promise<T> {
    const staging = new Map(this.committed);
    const auditBuffer: AuditRow[] = [];

    const tx: FakeTx = {
      write: (id, row) => {
        staging.set(id, row);
      },
      audit: (row) => {
        if (this.auditShouldFail) throw new Error("audit insert failed");
        auditBuffer.push(row);
      },
    };

    const result = await fn(tx);

    // Commit only after the callback resolved cleanly.
    this.committed = staging;
    this.stagedAudits.push(...auditBuffer);
    this.audits.push(...auditBuffer);
    return result;
  }
}

type AuditRow = {
  entityType: string;
  entityId: string;
  action: string;
  before: unknown;
  after: unknown;
};

type FakeTx = {
  write: (id: string, row: unknown) => void;
  audit: (row: AuditRow) => void;
};

async function createCategory(tx: FakeTx, name: string) {
  return auditedWork(
    async () => {
      const row = { id: randomUUID(), name, isActive: true };
      tx.write(row.id, row);
      return row;
    },
    row => {
      tx.audit({ entityType: "ReportCategory", entityId: row.id, action: "CREATE", before: null, after: row });
      return Promise.resolve();
    },
  );
}

test("a successful mutation commits the row together with one audit record", async () => {
  const db = new FakeTransactionalStore();
  const created = await db.$transaction(tx => createCategory(tx, "Kategori Sukses"));

  assert.equal(db.rows().size, 1);
  assert.equal(db.rows().get(created.id) !== undefined, true);
  assert.equal(db.audits.length, 1);
  assert.equal(db.audits[0].action, "CREATE");
  assert.equal(db.audits[0].entityType, "ReportCategory");
  assert.equal(db.audits[0].before, null);
});

test("a failing audit write rolls the entity change back", async () => {
  const db = new FakeTransactionalStore();
  db.auditShouldFail = true;

  await assert.rejects(
    () => db.$transaction(tx => createCategory(tx, "Kategori Gagal")),
    /audit insert failed/,
  );

  assert.equal(db.rows().size, 0, "the entity write must not survive a failed audit");
  assert.equal(db.audits.length, 0, "no audit row is committed");
});

test("a failing entity write leaves no audit record", async () => {
  const db = new FakeTransactionalStore();

  await assert.rejects(
    () =>
      db.$transaction(async tx =>
        auditedWork(
          async () => {
            throw new Error("entity write failed");
          },
          () => {
            tx.audit({ entityType: "Team", entityId: "x", action: "CREATE", before: null, after: null });
            return Promise.resolve();
          },
        ),
      ),
    /entity write failed/,
  );

  assert.equal(db.rows().size, 0);
  assert.equal(db.audits.length, 0);
});

test("auditedWork returns the entity result unchanged", async () => {
  const db = new FakeTransactionalStore();
  const created = await db.$transaction(tx => createCategory(tx, "Kategori Hasil"));
  assert.equal(created.name, "Kategori Hasil");
  assert.equal(typeof created.id, "string");
});

test("audit payload carries before and after and no credentials", () => {
  const entry: AuditEntry = {
    actorId: randomUUID(),
    entityType: "ParkingAttendant",
    entityId: randomUUID(),
    action: "UPDATE",
    before: { id: "a", name: "Lama", isActive: true },
    after: { id: "a", name: "Baru", isActive: false },
  };

  const data = auditData(entry);

  assert.equal(data.actorId, entry.actorId);
  assert.equal(data.entityType, "ParkingAttendant");
  assert.equal(data.entityId, entry.entityId);
  assert.equal(data.action, "UPDATE");
  assert.deepEqual(data.detailJson.before, { id: "a", name: "Lama", isActive: true });
  assert.deepEqual(data.detailJson.after, { id: "a", name: "Baru", isActive: false });

  const serialized = JSON.stringify(data);
  for (const forbidden of ["passwordHash", "password", "token", "secret", "jwt", "csrf", "postgresql://"]) {
    assert.equal(serialized.toLowerCase().includes(forbidden), false, forbidden);
  }
});

test("a create audit records a null before snapshot", () => {
  const data = auditData({
    actorId: randomUUID(),
    entityType: "Team",
    entityId: randomUUID(),
    action: "CREATE",
    before: undefined,
    after: { id: "t", name: "Tim" },
  });
  assert.equal(data.detailJson.before, null);
  assert.deepEqual(data.detailJson.after, { id: "t", name: "Tim" });
});

/**
 * KTA and placement mutations go through the same `auditedWork` helper inside a single
 * `$transaction`, so the abort behaviour is identical to the cases above. These two
 * cases pin the new entity types and keep the guarantee visible for the endpoints that
 * depend on it.
 *
 * What this proves: our own ordering and abort logic. Real PostgreSQL rollback for KTA
 * and placements is covered separately by the opt-in `master-postgres.test.ts` suite.
 */
for (const entityType of ["AttendantCard", "AttendantAssignment"] as const) {
  test(`${entityType}: a failing audit write rolls the mutation back`, async () => {
    const db = new FakeTransactionalStore();
    db.auditShouldFail = true;

    await assert.rejects(
      () =>
        db.$transaction(async tx =>
          auditedWork(
            async () => {
              const row = { id: randomUUID(), status: "AKTIF" };
              tx.write(row.id, row);
              return row;
            },
            row => {
              const data = auditData({
                actorId: randomUUID(),
                entityType,
                entityId: row.id,
                action: "CREATE",
                before: null,
                after: row,
              });
              tx.audit({
                entityType: data.entityType,
                entityId: data.entityId,
                action: data.action,
                before: null,
                after: row,
              });
              return Promise.resolve();
            },
          ),
        ),
      /audit insert failed/,
    );

    assert.equal(db.rows().size, 0, "the entity write must not survive a failed audit");
    assert.equal(db.audits.length, 0, "no audit row is committed");
  });
}
