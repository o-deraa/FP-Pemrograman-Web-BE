import { db } from "../../lib/prisma";
import { auditData, auditedWork } from "./audit";
import { MasterConflict, MasterNotFound } from "./errors";
import type {
  AttendantPublicRecord,
  AttendantQuery,
  AttendantSummaryRecord,
  CategoryRecord,
  LocationQuery,
  LocationRecord,
  LocationSummaryRecord,
  MasterStore,
  TeamRecord,
} from "./store";

const LOCATION_SELECT = {
  id: true,
  code: true,
  name: true,
  status: true,
  sourceType: true,
  latitude: true,
  longitude: true,
  addressNote: true,
} as const;

const CATEGORY_SELECT = { id: true, name: true, isActive: true } as const;

const TEAM_SELECT = {
  id: true,
  name: true,
  isActive: true,
  maxActiveAssignments: true,
} as const;

/** Decimal columns are returned as Decimal; the contract exposes numbers. */
function toLocation(row: {
  id: string; code: string; name: string; status: string; sourceType: string;
  latitude: unknown; longitude: unknown; addressNote: string | null;
}): LocationRecord {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    status: row.status as LocationRecord["status"],
    sourceType: row.sourceType,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    addressNote: row.addressNote,
  };
}

/** A placement is active at `at` when startAt <= at < endAt (endAt null means open-ended). */
const activeAt = (at: Date) => ({
  startAt: { lte: at },
  OR: [{ endAt: null }, { endAt: { gt: at } }],
});

/** Tables that P5C-1 may lock. A closed union, so the table name is never user input. */
type LockableTable = "ReportCategory" | "ParkingLocation" | "ParkingAttendant" | "Team";

type RawClient = {
  $queryRawUnsafe: <T = unknown>(query: string, ...values: unknown[]) => Promise<T>;
};

/**
 * Takes a row-level write lock for the rest of the transaction.
 *
 * PostgreSQL has no row to lock when the id does not exist, so an empty result is the
 * "not found" signal. Because the row stays locked until commit, two concurrent PATCH
 * requests on the same entity are serialised: the second waits, then reads the state
 * the first one committed. That is what replaces an optimistic-locking version column.
 */
async function lockRow(
  tx: RawClient,
  table: LockableTable,
  id: string,
  notFoundMessage: string,
): Promise<void> {
  const rows = await tx.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT id FROM "${table}" WHERE id = $1 FOR UPDATE`,
    id,
  );
  if (rows.length === 0) throw new MasterNotFound(notFoundMessage);
}

const attendantPublicSelect = (now: Date) => ({
  id: true,
  code: true,
  name: true,
  isActive: true,
  sourceType: true,
  cards: { select: { status: true }, orderBy: { validUntil: "desc" as const }, take: 1 },
  assignments: {
    where: activeAt(now),
    select: { location: { select: { id: true, name: true, status: true } } },
  },
});

type AttendantPublicSource = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  sourceType: string;
  cards: Array<{ status: string }>;
  assignments: Array<{ location: { id: string; name: string; status: string } }>;
};

function toAttendantPublic(row: AttendantPublicSource): AttendantPublicRecord {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    isActive: row.isActive,
    sourceType: row.sourceType,
    cardStatus: (row.cards[0]?.status ?? null) as AttendantPublicRecord["cardStatus"],
    currentLocations: row.assignments.map(a => a.location as LocationSummaryRecord),
  };
}

export const prismaMasterStore: MasterStore = {
  async listCategories() {
    return db().reportCategory.findMany({
      select: { id: true, name: true, isActive: true },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    });
  },

  async listLocations({ search, status, page, limit }: LocationQuery) {
    const where = {
      ...(status ? { status } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: "insensitive" as const } },
              { code: { contains: search, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };
    const prisma = db();
    const [rows, total] = await Promise.all([
      prisma.parkingLocation.findMany({
        where,
        select: LOCATION_SELECT,
        orderBy: { code: "asc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.parkingLocation.count({ where }),
    ]);
    return { rows: rows.map(toLocation), total };
  },

  async findLocation(id: string) {
    const row = await db().parkingLocation.findUnique({ where: { id }, select: LOCATION_SELECT });
    return row ? toLocation(row) : null;
  },

  async listAttendants({ code, name, locationId, page, limit, at }: AttendantQuery) {
    const where = {
      ...(code ? { code: { contains: code, mode: "insensitive" as const } } : {}),
      ...(name ? { name: { contains: name, mode: "insensitive" as const } } : {}),
      ...(locationId ? { assignments: { some: { locationId, ...activeAt(at) } } } : {}),
    };
    const prisma = db();
    const [rows, total] = await Promise.all([
      prisma.parkingAttendant.findMany({
        where,
        select: {
          id: true,
          code: true,
          name: true,
          isActive: true,
          sourceType: true,
          cards: {
            select: { status: true },
            orderBy: { validUntil: "desc" },
            take: 1,
          },
          assignments: {
            where: activeAt(at),
            select: { location: { select: { id: true, name: true, status: true } } },
          },
        },
        orderBy: { code: "asc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.parkingAttendant.count({ where }),
    ]);
    const mapped: AttendantSummaryRecord[] = rows.map(row => ({
      id: row.id,
      code: row.code,
      name: row.name,
      isActive: row.isActive,
      sourceType: row.sourceType,
      cardStatus: row.cards[0]?.status ?? null,
      currentLocations: row.assignments.map(a => a.location as LocationSummaryRecord),
    }));
    return { rows: mapped, total };
  },

  async findAttendant(id: string) {
    const row = await db().parkingAttendant.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        name: true,
        isActive: true,
        sourceType: true,
        cards: {
          select: { cardNumber: true, status: true, validFrom: true, validUntil: true },
          orderBy: { validUntil: "desc" },
        },
        assignments: {
          select: {
            id: true,
            startAt: true,
            endAt: true,
            location: { select: { id: true, name: true, status: true } },
          },
          orderBy: { startAt: "desc" },
        },
      },
    });
    if (!row) return null;
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      isActive: row.isActive,
      sourceType: row.sourceType,
      cards: row.cards,
      assignments: row.assignments.map(a => ({
        id: a.id,
        startAt: a.startAt,
        endAt: a.endAt,
        location: a.location as LocationSummaryRecord,
      })),
    };
  },

  async listTeams(): Promise<TeamRecord[]> {
    return db().team.findMany({
      select: { id: true, name: true, isActive: true, maxActiveAssignments: true },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    });
  },

  // ------------------------------------------------------------- mutations

  async createCategory(input, actorId) {
    return db().$transaction(async tx =>
      auditedWork(
        () => tx.reportCategory.create({ data: { name: input.name }, select: CATEGORY_SELECT }),
        row =>
          tx.auditLog.create({
            data: auditData({
              actorId,
              entityType: "ReportCategory",
              entityId: row.id,
              action: "CREATE",
              before: null,
              after: row,
            }),
          }),
      ),
    );
  },

  async updateCategory(id, input, actorId) {
    return db().$transaction(async tx => {
      await lockRow(tx, "ReportCategory", id, "Kategori tidak ditemukan.");
      const before = await tx.reportCategory.findUnique({ where: { id }, select: CATEGORY_SELECT });
      if (!before) throw new MasterNotFound("Kategori tidak ditemukan.");

      const data: { name?: string; isActive?: boolean } = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.isActive !== undefined) data.isActive = input.isActive;

      return auditedWork(
        () => tx.reportCategory.update({ where: { id }, data, select: CATEGORY_SELECT }),
        row =>
          tx.auditLog.create({
            data: auditData({
              actorId,
              entityType: "ReportCategory",
              entityId: row.id,
              action: "UPDATE",
              before,
              after: row,
            }),
          }),
      );
    });
  },

  async createLocation(input, actorId) {
    return db().$transaction(async tx => {
      const created = await auditedWork(
        () =>
          tx.parkingLocation.create({
            data: {
              code: input.code,
              name: input.name,
              latitude: input.latitude,
              longitude: input.longitude,
              status: input.status,
            },
            select: LOCATION_SELECT,
          }),
        row => {
          const shaped = toLocation(row);
          return tx.auditLog.create({
            data: auditData({
              actorId,
              entityType: "ParkingLocation",
              entityId: shaped.id,
              action: "CREATE",
              before: null,
              after: shaped,
            }),
          });
        },
      );
      return toLocation(created);
    });
  },

  async updateLocation(id, input, actorId) {
    return db().$transaction(async tx => {
      await lockRow(tx, "ParkingLocation", id, "Lokasi tidak ditemukan.");
      const beforeRow = await tx.parkingLocation.findUnique({ where: { id }, select: LOCATION_SELECT });
      if (!beforeRow) throw new MasterNotFound("Lokasi tidak ditemukan.");
      const before = toLocation(beforeRow);

      const data: { name?: string; status?: LocationRecord["status"]; addressNote?: string | null } = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.status !== undefined) data.status = input.status;
      if (input.addressNote !== undefined) data.addressNote = input.addressNote;

      const updated = await auditedWork(
        () => tx.parkingLocation.update({ where: { id }, data, select: LOCATION_SELECT }),
        row => {
          const shaped = toLocation(row);
          return tx.auditLog.create({
            data: auditData({
              actorId,
              entityType: "ParkingLocation",
              entityId: shaped.id,
              action: "UPDATE",
              before,
              after: shaped,
            }),
          });
        },
      );
      return toLocation(updated);
    });
  },

  async createAttendant(input, actorId) {
    return db().$transaction(async tx => {
      const now = new Date();
      return auditedWork(
        async () => {
          const created = await tx.parkingAttendant.create({
            data: { code: input.code, name: input.name },
            select: { id: true },
          });
          const loaded = await tx.parkingAttendant.findUnique({
            where: { id: created.id },
            select: attendantPublicSelect(now),
          });
          if (!loaded) throw new MasterNotFound("Jukir tidak ditemukan.");
          return toAttendantPublic(loaded);
        },
        row =>
          tx.auditLog.create({
            data: auditData({
              actorId,
              entityType: "ParkingAttendant",
              entityId: row.id,
              action: "CREATE",
              before: null,
              after: row,
            }),
          }),
      );
    });
  },

  async updateAttendant(id, input, actorId) {
    return db().$transaction(async tx => {
      const now = new Date();
      await lockRow(tx, "ParkingAttendant", id, "Jukir tidak ditemukan.");
      const beforeRow = await tx.parkingAttendant.findUnique({
        where: { id },
        select: attendantPublicSelect(now),
      });
      if (!beforeRow) throw new MasterNotFound("Jukir tidak ditemukan.");
      const before = toAttendantPublic(beforeRow);

      const data: { name?: string; isActive?: boolean } = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.isActive !== undefined) data.isActive = input.isActive;

      return auditedWork(
        async () => {
          await tx.parkingAttendant.update({ where: { id }, data, select: { id: true } });
          const loaded = await tx.parkingAttendant.findUnique({
            where: { id },
            select: attendantPublicSelect(now),
          });
          if (!loaded) throw new MasterNotFound("Jukir tidak ditemukan.");
          return toAttendantPublic(loaded);
        },
        row =>
          tx.auditLog.create({
            data: auditData({
              actorId,
              entityType: "ParkingAttendant",
              entityId: row.id,
              action: "UPDATE",
              before,
              after: row,
            }),
          }),
      );
    });
  },

  async createTeam(input, actorId) {
    return db().$transaction(async tx =>
      auditedWork(
        () =>
          tx.team.create({
            data: { name: input.name, maxActiveAssignments: input.maxActiveAssignments },
            select: TEAM_SELECT,
          }),
        row =>
          tx.auditLog.create({
            data: auditData({
              actorId,
              entityType: "Team",
              entityId: row.id,
              action: "CREATE",
              before: null,
              after: row,
            }),
          }),
      ),
    );
  },

  async updateTeam(id, input, actorId) {
    return db().$transaction(async tx => {
      // Locking the team row serialises concurrent capacity edits. See the note in
      // docs: an assignment insert in the reports module does not take this lock,
      // so that path must also lock the team row to be fully race-free.
      await lockRow(tx, "Team", id, "Tim tidak ditemukan.");
      const before = await tx.team.findUnique({ where: { id }, select: TEAM_SELECT });
      if (!before) throw new MasterNotFound("Tim tidak ditemukan.");

      if (input.maxActiveAssignments !== undefined) {
        const activeCount = await tx.reportTeamAssignment.count({
          where: { teamId: id, status: "AKTIF" },
        });
        if (input.maxActiveAssignments < activeCount) {
          throw new MasterConflict(
            `Kapasitas tim tidak boleh lebih kecil dari jumlah penugasan aktif saat ini (${activeCount}).`,
            "TEAM_AT_CAPACITY",
          );
        }
      }

      const data: { name?: string; isActive?: boolean; maxActiveAssignments?: number } = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.isActive !== undefined) data.isActive = input.isActive;
      if (input.maxActiveAssignments !== undefined) data.maxActiveAssignments = input.maxActiveAssignments;

      return auditedWork(
        () => tx.team.update({ where: { id }, data, select: TEAM_SELECT }),
        row =>
          tx.auditLog.create({
            data: auditData({
              actorId,
              entityType: "Team",
              entityId: row.id,
              action: "UPDATE",
              before,
              after: row,
            }),
          }),
      );
    });
  },
};
