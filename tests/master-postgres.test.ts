/**
 * Real PostgreSQL integration coverage for P5C-2.
 *
 * This suite is opt-in and refuses to run unless the caller explicitly confirms the
 * Neon testing branch. It is the only test file that writes to a database.
 *
 * Required environment:
 *   P5C2_TEST_DATABASE_URL  direct PostgreSQL URL for the testing branch
 *   P5C2_TEST_BRANCH_ID     expected Neon branch id (defence against fallback to dev)
 *   P5C2_ALLOW_DB_WRITES=1  explicit write permission
 *
 * Fixtures use run-scoped UUIDs and are removed by exact id, never by name prefix.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import pg from "pg";
import { db } from "../src/lib/prisma";
import { overlaps } from "../src/modules/master/intervals";
import { prismaMasterStore } from "../src/modules/master/prisma-store";
import { createHarness } from "./support/master-http";

const { Client } = pg;

const TEST_URL = process.env.P5C2_TEST_DATABASE_URL?.trim();
const EXPECTED_BRANCH = process.env.P5C2_TEST_BRANCH_ID?.trim();
const WRITE_PERMISSION = process.env.P5C2_ALLOW_DB_WRITES?.trim();
const OPT_IN_REQUESTED = Boolean(TEST_URL || EXPECTED_BRANCH || WRITE_PERMISSION);

if (!OPT_IN_REQUESTED) {
  test(
    "real PostgreSQL integration suite",
    {
      skip: "set P5C2_TEST_DATABASE_URL, P5C2_TEST_BRANCH_ID and P5C2_ALLOW_DB_WRITES=1 to run",
    },
    () => {},
  );
} else {
  const missing = [
    !TEST_URL ? "P5C2_TEST_DATABASE_URL" : null,
    !EXPECTED_BRANCH ? "P5C2_TEST_BRANCH_ID" : null,
    WRITE_PERMISSION !== "1" ? "P5C2_ALLOW_DB_WRITES=1" : null,
  ].filter((value): value is string => value !== null);

  if (missing.length > 0) {
    // A partial opt-in is a configuration error, not a reason to skip. Silently skipping
    // here would hide a typo or a missing variable when the suite was expected to run.
    throw new Error(
      `real PostgreSQL suite configuration is incomplete: ${missing.join(", ")}. ` +
        "Set all three variables together, or unset all three to skip the opt-in suite.",
    );
  }

  let testHost: string;
  try {
    testHost = new URL(TEST_URL!).hostname;
  } catch {
    throw new Error("P5C2_TEST_DATABASE_URL must be a valid PostgreSQL URL.");
  }
  if (testHost.includes("-pooler")) {
    throw new Error("P5C2_TEST_DATABASE_URL must use the direct Neon endpoint, not the pooler.");
  }

  const prisma = db();
  const prefix = `P5C2_TEST_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const tracked = {
    userId: "",
    attendantIds: new Set<string>(),
    cardIds: new Set<string>(),
    locationIds: new Set<string>(),
    teamIds: new Set<string>(),
    categoryIds: new Set<string>(),
    reportIds: new Set<string>(),
    assignmentIds: new Set<string>(),
  };

  let harness: ReturnType<typeof createHarness>;
  let adminSession: { userId: string; cookie: string; token: string };
  let baseline: Record<string, number> | undefined;

  const TABLES = [
    "User",
    "ReportCategory",
    "ParkingLocation",
    "ParkingAttendant",
    "AttendantCard",
    "AttendantAssignment",
    "Team",
    "Report",
    "ReportTeamAssignment",
    "AuditLog",
  ] as const;

  async function tableCounts(): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const table of TABLES) {
      const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
        `SELECT count(*)::int AS n FROM "${table}"`,
      );
      counts[table] = rows[0].n;
    }
    return counts;
  }

  async function openDirect() {
    const client = new Client({
      connectionString: TEST_URL,
      application_name: "p5c2-integration",
    });
    await client.connect();
    const { rows } = await client.query(
      "SELECT current_setting('neon.branch_id', true) AS branch_id",
    );
    if (rows[0]?.branch_id !== EXPECTED_BRANCH) {
      await client.end();
      throw new Error("refusing direct connection: branch id does not match the testing branch");
    }
    return client;
  }

  async function poll<T>(
    fn: () => Promise<T | null>,
    timeoutMs = 3_000,
    intervalMs = 25,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = await fn();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, intervalMs));
    }
    throw new Error("timed out waiting for PostgreSQL state");
  }

  const iso = (value: unknown) => new Date(value as string).toISOString();

  async function auditCount(entityType: string, entityId: string): Promise<number> {
    const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM "AuditLog" WHERE "entityType" = $1 AND "entityId" = $2`,
      entityType,
      entityId,
    );
    return rows[0].n;
  }

  async function auditCountForAttendantAssignment(attendantId: string): Promise<number> {
    const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM "AuditLog"
       WHERE "entityType" = 'AttendantAssignment'
         AND "detailJson"->'after'->>'attendantId' = $1`,
      attendantId,
    );
    return rows[0].n;
  }

  async function auditCountForCardNumber(cardNumber: string): Promise<number> {
    const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM "AuditLog"
       WHERE "entityType" = 'AttendantCard'
         AND "detailJson"->'after'->>'cardNumber' = $1`,
      cardNumber,
    );
    return rows[0].n;
  }

  async function fixtureLocation(label: string) {
    const row = await prisma.parkingLocation.create({
      data: {
        code: `${prefix}_LOC_${label}`,
        name: `${prefix} Lokasi ${label}`,
        latitude: -7.25,
        longitude: 112.75,
        status: "RESMI_AKTIF",
      },
    });
    tracked.locationIds.add(row.id);
    return row;
  }

  async function fixtureAttendant(
    label: string,
    options: {
      card?: boolean;
      cardStatus?: "AKTIF" | "DIBEKUKAN" | "DICABUT";
      validFrom?: Date;
      validUntil?: Date;
    } = {},
  ) {
    const attendant = await prisma.parkingAttendant.create({
      data: { code: `${prefix}_ATT_${label}`, name: `${prefix} Jukir ${label}` },
    });
    tracked.attendantIds.add(attendant.id);

    let card = null;
    if (options.card !== false) {
      card = await prisma.attendantCard.create({
        data: {
          attendantId: attendant.id,
          cardNumber: `${prefix}_KTA_${label}`,
          status: options.cardStatus ?? "AKTIF",
          validFrom: options.validFrom ?? new Date("2026-01-01T00:00:00Z"),
          validUntil: options.validUntil ?? new Date("2027-12-31T00:00:00Z"),
        },
      });
      tracked.cardIds.add(card.id);
    }
    return { attendant, card };
  }

  async function fixtureTeamAssignments(
    teamId: string,
    statuses: Array<"AKTIF" | "SELESAI" | "DIBATALKAN">,
  ) {
    const category = await prisma.reportCategory.create({
      data: { name: `${prefix}_KATEGORI_${randomUUID().slice(0, 6)}` },
    });
    tracked.categoryIds.add(category.id);

    for (let index = 0; index < statuses.length; index += 1) {
      const report = await prisma.report.create({
        data: {
          publicCode: `${prefix}_RPT_${index}_${randomUUID().slice(0, 6)}`,
          reporterId: tracked.userId,
          categoryId: category.id,
          title: `${prefix} Laporan ${index}`,
          description: "fixture",
          latitude: -7.25,
          longitude: 112.75,
          occurredAt: new Date("2026-06-01T00:00:00Z"),
        },
      });
      tracked.reportIds.add(report.id);
      await prisma.reportTeamAssignment.create({
        data: { reportId: report.id, teamId, status: statuses[index] },
      });
    }
  }

  async function waitForAuditInsert(client: InstanceType<typeof Client>) {
    return poll(async () => {
      const { rows } = await client.query(`
        SELECT pid
        FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock'
          AND query ILIKE '%INSERT INTO%'
          AND query ILIKE '%AuditLog%'
          AND pid <> pg_backend_pid()
        LIMIT 1
      `);
      return rows[0]?.pid ?? null;
    });
  }

  async function cleanup() {
    const attendantIds = [...tracked.attendantIds];
    const teamIds = [...tracked.teamIds];
    const reportIds = [...tracked.reportIds];
    const categoryIds = [...tracked.categoryIds];
    const locationIds = [...tracked.locationIds];
    const entityIds = [
      ...tracked.cardIds,
      ...tracked.assignmentIds,
      ...teamIds,
      ...reportIds,
      ...categoryIds,
      ...locationIds,
      ...attendantIds,
    ];

    const auditWhere = entityIds.length
      ? { OR: [{ actorId: tracked.userId }, { entityId: { in: entityIds } }] }
      : { actorId: tracked.userId };
    await prisma.auditLog.deleteMany({ where: auditWhere });

    await prisma.reportTeamAssignment.deleteMany({
      where: { OR: [{ teamId: { in: teamIds } }, { reportId: { in: reportIds } }] },
    });
    await prisma.report.deleteMany({
      where: { OR: [{ id: { in: reportIds } }, { reporterId: tracked.userId }] },
    });
    await prisma.attendantAssignment.deleteMany({
      where: { attendantId: { in: attendantIds } },
    });
    await prisma.attendantCard.deleteMany({
      where: { attendantId: { in: attendantIds } },
    });
    await prisma.parkingAttendant.deleteMany({ where: { id: { in: attendantIds } } });
    await prisma.parkingLocation.deleteMany({ where: { id: { in: locationIds } } });
    await prisma.team.deleteMany({ where: { id: { in: teamIds } } });
    await prisma.reportCategory.deleteMany({ where: { id: { in: categoryIds } } });
    await prisma.user.deleteMany({ where: { id: tracked.userId } });
  }

  before(async () => {
    const identity = await prisma.$queryRaw<Array<{ branch_id: string | null }>>`
      SELECT current_setting('neon.branch_id', true) AS branch_id
    `;
    assert.equal(
      identity[0]?.branch_id,
      EXPECTED_BRANCH,
      "refusing to write: the app DATABASE_URL is not the expected Neon testing branch",
    );

    baseline = await tableCounts();
    const admin = await prisma.user.create({
      data: {
        name: `${prefix} Admin`,
        email: `${prefix.toLowerCase()}@example.test`,
        passwordHash: "fixture-not-a-real-hash",
        role: "ADMIN",
      },
    });
    tracked.userId = admin.id;
    harness = createHarness(prismaMasterStore);
    adminSession = await harness.sessionFor(admin.id, "ADMIN");
  });

  after(async () => {
    if (harness) {
      await new Promise<void>((resolve, reject) => {
        harness.server.close(error => (error ? reject(error) : resolve()));
      });
    }

    let cleanupError: unknown;
    try {
      if (tracked.userId) await cleanup();
    } catch (error) {
      cleanupError = error;
      console.error("P5C2 cleanup failed; fixture ids:", JSON.stringify({
        userId: tracked.userId,
        attendantIds: [...tracked.attendantIds],
        cardIds: [...tracked.cardIds],
        locationIds: [...tracked.locationIds],
        teamIds: [...tracked.teamIds],
        categoryIds: [...tracked.categoryIds],
        reportIds: [...tracked.reportIds],
        assignmentIds: [...tracked.assignmentIds],
      }));
    }

    const finalCounts = baseline ? await tableCounts() : undefined;
    await prisma.$disconnect();
    if (cleanupError) throw cleanupError;
    if (baseline) {
      assert.deepEqual(finalCounts, baseline, "cleanup must restore the pre-run row counts");
    }
  });

  test("Test A: concurrent overlapping placement creates commit exactly one row", async () => {
    const { attendant } = await fixtureAttendant("A");
    const location = await fixtureLocation("A");

    const [first, second] = await Promise.all([
      harness.call("POST", `/api/v1/attendants/${attendant.id}/placements`, {
        cookie: adminSession.cookie,
        token: adminSession.token,
        body: { locationId: location.id, startAt: "2026-06-01T00:00:00Z" },
      }),
      harness.call("POST", `/api/v1/attendants/${attendant.id}/placements`, {
        cookie: adminSession.cookie,
        token: adminSession.token,
        body: { locationId: location.id, startAt: "2026-06-15T00:00:00Z" },
      }),
    ]);

    assert.deepEqual([first.status, second.status].sort(), [201, 409]);
    const conflict = first.status === 409 ? first : second;
    assert.equal(conflict.body.error.code, "CONFLICT");

    const rows = await prisma.attendantAssignment.findMany({
      where: { attendantId: attendant.id },
    });
    assert.equal(rows.length, 1, "exactly one assignment is committed");
    tracked.assignmentIds.add(rows[0].id);
    assert.equal(await auditCountForAttendantAssignment(attendant.id), 1);
  });

  test("Test B: independent transactions serialise on the attendant and location rows", async () => {
    const { attendant } = await fixtureAttendant("B1");
    const location = await fixtureLocation("B1");
    const blocker = await openDirect();
    const monitor = await openDirect();
    let observationError: unknown;
    let requests: Array<ReturnType<typeof harness.call>> = [];

    try {
      await blocker.query("BEGIN");
      await blocker.query(
        'SELECT id FROM "ParkingAttendant" WHERE id = $1 FOR UPDATE',
        [attendant.id],
      );
      const blockerPid = (await blocker.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;

      // The lock is already held, so both requests must wait instead of racing the
      // blocker to the row.
      requests = [
        harness.call("POST", `/api/v1/attendants/${attendant.id}/placements`, {
          cookie: adminSession.cookie,
          token: adminSession.token,
          body: { locationId: location.id, startAt: "2026-07-01T00:00:00Z" },
        }),
        harness.call("POST", `/api/v1/attendants/${attendant.id}/placements`, {
          cookie: adminSession.cookie,
          token: adminSession.token,
          body: { locationId: location.id, startAt: "2026-07-10T00:00:00Z" },
        }),
      ];

      const waiters = await poll(async () => {
        const { rows } = await monitor.query(`
          SELECT pid, wait_event_type, wait_event, query, pg_blocking_pids(pid) AS blockers
          FROM pg_stat_activity
          WHERE datname = current_database()
            AND wait_event_type = 'Lock'
            AND query ILIKE '%ParkingAttendant%'
            AND query ILIKE '%FOR UPDATE%'
        `);
        const blockersByPid = new Map<number, number[]>();
        for (const row of rows) blockersByPid.set(row.pid, row.blockers ?? []);

        // The first request waits on the blocker; the second waits on the first.
        // Walk the blocking graph so the whole queue is proven, not just the head.
        const waitsBehind = (pid: number): boolean => {
          const seen = new Set<number>();
          const stack = [pid];
          while (stack.length) {
            const current = stack.pop() as number;
            if (seen.has(current)) continue;
            seen.add(current);
            const currentBlockers = blockersByPid.get(current) ?? [];
            if (currentBlockers.includes(blockerPid)) return true;
            stack.push(...currentBlockers);
          }
          return false;
        };

        const matching = rows.filter(row => waitsBehind(row.pid));
        return matching.length >= 2 ? matching : null;
      });
      assert.ok(
        waiters.length >= 2,
        "both requests queue behind the blocker's attendant row lock",
      );
    } catch (error) {
      observationError = error;
    } finally {
      await blocker.query("ROLLBACK").catch(() => {});
    }

    const responses = await Promise.all(requests);
    await blocker.end();
    await monitor.end();
    if (observationError) throw observationError;

    assert.deepEqual(responses.map(response => response.status).sort(), [201, 409]);
    const rows = await prisma.attendantAssignment.findMany({ where: { attendantId: attendant.id } });
    assert.equal(rows.length, 1);
    tracked.assignmentIds.add(rows[0].id);
    assert.equal(await auditCountForAttendantAssignment(attendant.id), 1);

    // The location row is locked after the attendant row. Holding it forces the
    // request to wait while already holding the attendant lock.
    const secondCase = await fixtureAttendant("B2");
    const secondLocation = await fixtureLocation("B2");
    const locationBlocker = await openDirect();
    const secondMonitor = await openDirect();
    let locationError: unknown;
    let locationRequest: ReturnType<typeof harness.call> | undefined;

    try {
      await locationBlocker.query("BEGIN");
      await locationBlocker.query(
        'SELECT id FROM "ParkingLocation" WHERE id = $1 FOR UPDATE',
        [secondLocation.id],
      );
      const locationBlockerPid = (
        await locationBlocker.query("SELECT pg_backend_pid() AS pid")
      ).rows[0].pid;
      locationRequest = harness.call(
        "POST",
        `/api/v1/attendants/${secondCase.attendant.id}/placements`,
        {
          cookie: adminSession.cookie,
          token: adminSession.token,
          body: { locationId: secondLocation.id, startAt: "2026-08-01T00:00:00Z" },
        },
      );

      const waitingOnLocation = await poll(async () => {
        const { rows } = await secondMonitor.query(`
          SELECT pid, query, pg_blocking_pids(pid) AS blockers
          FROM pg_stat_activity
          WHERE datname = current_database()
            AND wait_event_type = 'Lock'
            AND query ILIKE '%ParkingLocation%'
            AND query ILIKE '%FOR UPDATE%'
        `);
        const matching = rows.filter(
          row => Array.isArray(row.blockers) && row.blockers.includes(locationBlockerPid),
        );
        return matching.length >= 1 ? matching : null;
      });
      assert.ok(waitingOnLocation.length >= 1, "the request waits on the location row");

      const probe = await openDirect();
      try {
        await assert.rejects(
          probe.query(
            'SELECT id FROM "ParkingAttendant" WHERE id = $1 FOR UPDATE NOWAIT',
            [secondCase.attendant.id],
          ),
          (error: unknown) => (error as { code?: string }).code === "55P03",
          "the request already holds the attendant row lock before waiting on the location",
        );
      } finally {
        await probe.end();
      }
    } catch (error) {
      locationError = error;
    } finally {
      await locationBlocker.query("ROLLBACK").catch(() => {});
    }

    const locationResponse = locationRequest ? await locationRequest : null;
    await locationBlocker.end();
    await secondMonitor.end();
    if (locationError) throw locationError;

    assert.equal(locationResponse?.status, 201);
    const secondRows = await prisma.attendantAssignment.findMany({
      where: { attendantId: secondCase.attendant.id },
    });
    assert.equal(secondRows.length, 1);
    tracked.assignmentIds.add(secondRows[0].id);
    assert.equal(await auditCountForAttendantAssignment(secondCase.attendant.id), 1);
  });

  test("Test C: an AuditLog write failure rolls back the card and placement", async () => {
    const cardCase = await fixtureAttendant("C1", { card: false });
    const cardNumber = `${prefix}_ROLLBACK_CARD`;
    const cardBlocker = await openDirect();
    const cardMonitor = await openDirect();
    let cardError: unknown;
    let cardRequest: ReturnType<typeof harness.call> | undefined;

    try {
      await cardBlocker.query("BEGIN");
      await cardBlocker.query('LOCK TABLE "AuditLog" IN ACCESS EXCLUSIVE MODE');
      cardRequest = harness.call("POST", `/api/v1/attendants/${cardCase.attendant.id}/cards`, {
        cookie: adminSession.cookie,
        token: adminSession.token,
        body: {
          cardNumber,
          validFrom: "2026-01-01",
          validUntil: "2027-12-31",
          status: "AKTIF",
        },
      });

      const pid = await waitForAuditInsert(cardMonitor);
      const canceled = await cardMonitor.query("SELECT pg_cancel_backend($1) AS ok", [pid]);
      assert.equal(canceled.rows[0].ok, true, "the blocked audit insert was cancelled");
    } catch (error) {
      cardError = error;
    } finally {
      await cardBlocker.query("ROLLBACK").catch(() => {});
    }

    const cardResponse = cardRequest ? await cardRequest : null;
    await cardBlocker.end();
    await cardMonitor.end();
    if (cardError) throw cardError;

    assert.equal(cardResponse?.status, 500, "the cancelled transaction is not reported as success");
    assert.equal(
      await prisma.attendantCard.count({ where: { cardNumber } }),
      0,
      "the card insert was rolled back",
    );
    assert.equal(await auditCountForCardNumber(cardNumber), 0, "no audit row was committed");

    const placementCase = await fixtureAttendant("C2");
    const placementLocation = await fixtureLocation("C2");
    const placementBlocker = await openDirect();
    const placementMonitor = await openDirect();
    let placementError: unknown;
    let placementRequest: ReturnType<typeof harness.call> | undefined;

    try {
      await placementBlocker.query("BEGIN");
      await placementBlocker.query('LOCK TABLE "AuditLog" IN ACCESS EXCLUSIVE MODE');
      placementRequest = harness.call(
        "POST",
        `/api/v1/attendants/${placementCase.attendant.id}/placements`,
        {
          cookie: adminSession.cookie,
          token: adminSession.token,
          body: { locationId: placementLocation.id, startAt: "2026-09-01T00:00:00Z" },
        },
      );

      const pid = await waitForAuditInsert(placementMonitor);
      const canceled = await placementMonitor.query("SELECT pg_cancel_backend($1) AS ok", [pid]);
      assert.equal(canceled.rows[0].ok, true, "the blocked audit insert was cancelled");
    } catch (error) {
      placementError = error;
    } finally {
      await placementBlocker.query("ROLLBACK").catch(() => {});
    }

    const placementResponse = placementRequest ? await placementRequest : null;
    await placementBlocker.end();
    await placementMonitor.end();
    if (placementError) throw placementError;

    assert.equal(placementResponse?.status, 500);
    assert.equal(
      await prisma.attendantAssignment.count({
        where: { attendantId: placementCase.attendant.id },
      }),
      0,
      "the assignment insert was rolled back",
    );
    assert.equal(
      await auditCountForAttendantAssignment(placementCase.attendant.id),
      0,
      "no assignment audit row was committed",
    );
  });

  test("Test D: ending a placement is idempotent and immutable", async () => {
    const { attendant } = await fixtureAttendant("D");
    const location = await fixtureLocation("D");
    const created = await harness.call(
      "POST",
      `/api/v1/attendants/${attendant.id}/placements`,
      {
        cookie: adminSession.cookie,
        token: adminSession.token,
        body: { locationId: location.id, startAt: "2026-01-01T00:00:00Z" },
      },
    );
    assert.equal(created.status, 201);
    const placementId = created.body.data.id;
    tracked.assignmentIds.add(placementId);

    const endAt = "2026-03-01T00:00:00Z";
    const ended = await harness.call(
      "POST",
      `/api/v1/attendants/${attendant.id}/placements/${placementId}/end`,
      {
        cookie: adminSession.cookie,
        token: adminSession.token,
        body: { endAt },
      },
    );
    assert.equal(ended.status, 200);
    assert.equal(iso(ended.body.data.endAt), iso(endAt));
    assert.equal(await auditCount("AttendantAssignment", placementId), 2);

    const repeated = await harness.call(
      "POST",
      `/api/v1/attendants/${attendant.id}/placements/${placementId}/end`,
      {
        cookie: adminSession.cookie,
        token: adminSession.token,
        body: { endAt },
      },
    );
    assert.equal(repeated.status, 200);
    assert.equal(iso(repeated.body.data.endAt), iso(endAt));
    assert.equal(await auditCount("AttendantAssignment", placementId), 2, "no second audit row");

    const different = await harness.call(
      "POST",
      `/api/v1/attendants/${attendant.id}/placements/${placementId}/end`,
      {
        cookie: adminSession.cookie,
        token: adminSession.token,
        body: { endAt: "2026-04-01T00:00:00Z" },
      },
    );
    assert.equal(different.status, 409);
    const stored = await prisma.attendantAssignment.findUnique({ where: { id: placementId } });
    assert.equal(iso(stored?.endAt), iso(endAt), "the stored endAt is unchanged");
    assert.equal(await auditCount("AttendantAssignment", placementId), 2);
  });

  test("activeAssignmentCount is derived from AKTIF report assignments in PostgreSQL", async () => {
    const createdTeam = await harness.call("POST", "/api/v1/teams", {
      cookie: adminSession.cookie,
      token: adminSession.token,
      body: { name: `${prefix} Tim Aktif`, maxActiveAssignments: 5 },
    });
    assert.equal(createdTeam.status, 201);
    const teamId = createdTeam.body.data.id;
    tracked.teamIds.add(teamId);

    await fixtureTeamAssignments(teamId, ["AKTIF", "AKTIF", "SELESAI", "DIBATALKAN"]);

    const listed = await harness.call("GET", "/api/v1/teams", {
      cookie: adminSession.cookie,
    });
    assert.equal(listed.status, 200);
    const team = listed.body.data.find((row: { id: string }) => row.id === teamId);
    assert.equal(team.activeAssignmentCount, 2, "SELESAI and DIBATALKAN are excluded");
    assert.equal(
      await prisma.reportTeamAssignment.count({ where: { teamId, status: "AKTIF" } }),
      2,
      "the API value matches the database aggregate",
    );

    const tooSmall = await harness.call("PATCH", `/api/v1/teams/${teamId}`, {
      cookie: adminSession.cookie,
      token: adminSession.token,
      body: { maxActiveAssignments: 1 },
    });
    assert.equal(tooSmall.status, 409);
    assert.equal(tooSmall.body.error.code, "TEAM_AT_CAPACITY");

    const fits = await harness.call("PATCH", `/api/v1/teams/${teamId}`, {
      cookie: adminSession.cookie,
      token: adminSession.token,
      body: { maxActiveAssignments: 2 },
    });
    assert.equal(fits.status, 200);
    assert.equal(fits.body.data.activeAssignmentCount, 2);
  });

  test("Test E: no overlapping history, orphan audit row, or partial rollback remains", async () => {
    for (const attendantId of tracked.attendantIds) {
      const rows = await prisma.attendantAssignment.findMany({ where: { attendantId } });
      for (let left = 0; left < rows.length; left += 1) {
        for (let right = left + 1; right < rows.length; right += 1) {
          assert.equal(
            overlaps(rows[left], rows[right]),
            false,
            `overlapping fixture rows for attendant ${attendantId}`,
          );
        }
      }
    }

    for (const table of ["AttendantCard", "AttendantAssignment", "Team"] as const) {
      const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
        `SELECT count(*)::int AS n
         FROM "AuditLog" a
         WHERE a."actorId" = $1
           AND a."entityType" = $2
           AND NOT EXISTS (SELECT 1 FROM "${table}" x WHERE x.id = a."entityId")`,
        tracked.userId,
        table,
      );
      assert.equal(rows[0].n, 0, `orphan audit rows for ${table}`);
    }

    assert.equal(
      await prisma.attendantCard.count({ where: { cardNumber: `${prefix}_ROLLBACK_CARD` } }),
      0,
      "the cancelled card insert left no row",
    );
    assert.equal(
      await prisma.attendantAssignment.count({
        where: { attendantId: { in: [...tracked.attendantIds] } },
      }),
      4,
      "only the four successful placements exist; both rollback attempts left nothing",
    );
    assert.equal(
      await prisma.attendantCard.count({
        where: { attendantId: { in: [...tracked.attendantIds] } },
      }),
      5,
      "five direct fixture cards exist; the cancelled API card does not",
    );
    assert.equal(
      await prisma.reportTeamAssignment.count({
        where: { teamId: { in: [...tracked.teamIds] } },
      }),
      4,
    );
    assert.equal(
      await prisma.reportTeamAssignment.count({
        where: { teamId: { in: [...tracked.teamIds] }, status: "AKTIF" },
      }),
      2,
    );
    assert.equal(
      await prisma.auditLog.count({ where: { actorId: tracked.userId } }),
      7,
      "five placement audits plus two team audits; rollback attempts wrote none",
    );
  });
}
