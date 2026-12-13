import { db } from "../../lib/prisma";
import { auditData, auditedWork } from "./audit";
import { MasterConflict, MasterNotFound, MasterValidation } from "./errors";
import { findOverlap } from "./intervals";
import { cardActiveAt } from "./verification";
import type {
  AttendantPublicRecord,
  AttendantQuery,
  AttendantSummaryRecord,
  CardRecord,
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
  isPublic: true,
} as const;

const CATEGORY_SELECT = { id: true, name: true, isActive: true, isPublic: true } as const;

const TEAM_SELECT = {
  id: true,
  name: true,
  isActive: true,
  maxActiveAssignments: true,
} as const;

const CARD_SELECT = {
  id: true,
  cardNumber: true,
  status: true,
  validFrom: true,
  validUntil: true,
} as const;

const PLACEMENT_SELECT = {
  id: true,
  attendantId: true,
  locationId: true,
  startAt: true,
  endAt: true,
} as const;

/**
 * Allowed KTA status transitions, as agreed for P5C-2:
 * AKTIF -> DIBEKUKAN | DICABUT, and DIBEKUKAN -> AKTIF | DICABUT.
 * DICABUT is final, and no other move is permitted. Re-sending the current status is
 * not a transition and is treated as a no-op for that field.
 */
const CARD_TRANSITIONS: Record<string, readonly string[]> = {
  AKTIF: ["DIBEKUKAN", "DICABUT"],
  DIBEKUKAN: ["AKTIF", "DICABUT"],
  DICABUT: [],
};

/** Decimal columns are returned as Decimal; the contract exposes numbers. */
function toLocation(row: {
  id: string; code: string; name: string; status: string; sourceType: string;
  latitude: unknown; longitude: unknown; addressNote: string | null; isPublic: boolean;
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
    isPublic: row.isPublic,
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
  isPublic: true,
  cards: {
    select: { cardNumber: true, status: true, validFrom: true, validUntil: true },
    orderBy: { validUntil: "desc" as const },
    take: 1,
  },
  assignments: {
    where: activeAt(now),
    select: { location: { select: { id: true, name: true, status: true, isPublic: true } } },
  },
});

type AttendantPublicSource = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  sourceType: string;
  isPublic: boolean;
  cards: Array<{ cardNumber: string; status: string; validFrom: Date; validUntil: Date }>;
  assignments: Array<{ location: { id: string; name: string; status: string } }>;
};

function toAttendantPublic(row: AttendantPublicSource): AttendantPublicRecord {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    isActive: row.isActive,
    sourceType: row.sourceType,
    isPublic: row.isPublic,
    cardStatus: (row.cards[0]?.status ?? null) as AttendantPublicRecord["cardStatus"],
    currentLocations: row.assignments.map(a => a.location as LocationSummaryRecord),
  };
}

export const prismaMasterStore: MasterStore = {
  async listCategories({ publicOnly = false }: { publicOnly?: boolean } = {}) {
    return db().reportCategory.findMany({
      // Anonymous callers only see explicitly published categories, so QA/test fixtures
      // created by other teams never reach the public filter.
      where: publicOnly ? { isPublic: true } : undefined,
      select: CATEGORY_SELECT,
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    });
  },

  async listLocations({ search, status, page, limit, publicOnly }: LocationQuery) {
    const where = {
      // Anonymous callers never see MENUNGGU_VERIFIKASI or NONAKTIF, and never see rows
      // that were not explicitly published. A requested status is intersected with the
      // public rule rather than replacing it, so asking for a non-public status yields an
      // empty page instead of the active rows.
      ...(publicOnly
        ? status !== undefined && status !== "RESMI_AKTIF"
          ? { status: { in: [] as Array<LocationRecord["status"]> } }
          : { status: "RESMI_AKTIF" as const, isPublic: true }
        : status
          ? { status }
          : {}),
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

  async listAttendants({ code, name, kta, location, locationId, page, limit, at, publicOnly }: AttendantQuery) {
    const visibleLocation = publicOnly
      ? { locationId, location: { isPublic: true, status: "RESMI_AKTIF" as const } }
      : { locationId };
    const where = {
      ...(publicOnly ? { isPublic: true } : {}),
      ...(code ? { code: { contains: code, mode: "insensitive" as const } } : {}),
      ...(name ? { name: { contains: name, mode: "insensitive" as const } } : {}),
      ...(kta ? { cards: { some: { cardNumber: { contains: kta, mode: "insensitive" as const } } } } : {}),
      ...(locationId || location
        ? {
            assignments: {
              some: {
                ...activeAt(at),
                ...visibleLocation,
                ...(location
                  ? { location: { ...(visibleLocation.location ?? {}), name: { contains: location, mode: "insensitive" as const } } }
                  : {}),
              },
            },
          }
        : {}),
    };
    const prisma = db();
    const [rows, total] = await Promise.all([
      prisma.parkingAttendant.findMany({
        where,
        select: attendantPublicSelect(at),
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
      isPublic: row.isPublic,
      cardStatus: row.cards[0]?.status ?? null,
      ktaNumber: row.cards[0]?.cardNumber ?? null,
      validFrom: row.cards[0]?.validFrom ?? null,
      validUntil: row.cards[0]?.validUntil ?? null,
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
        isPublic: true,
        cards: {
          select: { cardNumber: true, status: true, validFrom: true, validUntil: true },
          orderBy: { validUntil: "desc" },
        },
        assignments: {
          select: {
            id: true,
            startAt: true,
            endAt: true,
            location: { select: { id: true, name: true, status: true, isPublic: true } },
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
      isPublic: row.isPublic,
      cards: row.cards,
      assignments: row.assignments.map(a => ({
        id: a.id,
        startAt: a.startAt,
        endAt: a.endAt,
        location: a.location as LocationSummaryRecord,
      })),
    };
  },

  /** Code lookup mirrors `findAttendant` so the public detail route can resolve `/juru-parkir/:code`. */
  async findAttendantByCode(code: string) {
    const row = await db().parkingAttendant.findUnique({ where: { code }, select: { id: true } });
    return row ? this.findAttendant(row.id) : null;
  },

  async listTeams(): Promise<TeamRecord[]> {
    const prisma = db();
    // One grouped query instead of one count per team: no N+1.
    const [teams, counts] = await Promise.all([
      prisma.team.findMany({
        select: { id: true, name: true, isActive: true, maxActiveAssignments: true },
        orderBy: [{ isActive: "desc" }, { name: "asc" }],
      }),
      prisma.reportTeamAssignment.groupBy({
        by: ["teamId"],
        where: { status: "AKTIF" },
        _count: { _all: true },
      }),
    ]);
    const byTeam = new Map(counts.map(row => [row.teamId, row._count._all]));
    return teams.map(team => ({ ...team, activeAssignmentCount: byTeam.get(team.id) ?? 0 }));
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

      const data: { name?: string; isActive?: boolean; isPublic?: boolean } = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.isActive !== undefined) data.isActive = input.isActive;
      if (input.isPublic !== undefined) data.isPublic = input.isPublic;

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

      const data: { name?: string; status?: LocationRecord["status"]; addressNote?: string | null; isPublic?: boolean } = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.status !== undefined) data.status = input.status;
      if (input.addressNote !== undefined) data.addressNote = input.addressNote;
      if (input.isPublic !== undefined) data.isPublic = input.isPublic;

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

      const data: { name?: string; isActive?: boolean; isPublic?: boolean } = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.isActive !== undefined) data.isActive = input.isActive;
      if (input.isPublic !== undefined) data.isPublic = input.isPublic;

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
    const created = await db().$transaction(async tx =>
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
    // A team that was just created cannot have assignments yet.
    return { ...created, activeAssignmentCount: 0 };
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
      ).then(async row => {
        // Read the derived count inside the same transaction, after the lock is held.
        const activeAssignmentCount = await tx.reportTeamAssignment.count({
          where: { teamId: id, status: "AKTIF" },
        });
        return { ...row, activeAssignmentCount };
      });
    });
  },

  // --------------------------------------------------------- KTA (cards)

  async listCards(attendantId) {
    const attendant = await db().parkingAttendant.findUnique({
      where: { id: attendantId },
      select: { id: true },
    });
    if (!attendant) return null;
    return db().attendantCard.findMany({
      where: { attendantId },
      select: CARD_SELECT,
      orderBy: [{ validUntil: "desc" }, { issuedAt: "desc" }],
    });
  },

  async createCard(attendantId, input, actorId) {
    return db().$transaction(async tx => {
      await lockRow(tx, "ParkingAttendant", attendantId, "Jukir tidak ditemukan.");
      const created = await auditedWork(
        () =>
          tx.attendantCard.create({
            data: {
              attendantId,
              cardNumber: input.cardNumber,
              status: input.status,
              validFrom: input.validFrom,
              validUntil: input.validUntil,
            },
            select: CARD_SELECT,
          }),
        row =>
          tx.auditLog.create({
            data: auditData({
              actorId,
              entityType: "AttendantCard",
              entityId: row.id,
              action: "CREATE",
              before: null,
              after: row,
            }),
          }),
      );
      return created;
    });
  },

  async updateCard(attendantId, cardId, input, actorId) {
    return db().$transaction(async tx => {
      // Locking the attendant serialises every card and placement write for that person.
      await lockRow(tx, "ParkingAttendant", attendantId, "Jukir tidak ditemukan.");
      const before = await tx.attendantCard.findFirst({
        where: { id: cardId, attendantId },
        select: CARD_SELECT,
      });
      if (!before) throw new MasterNotFound("KTA tidak ditemukan.");

      if (input.status !== undefined && input.status !== before.status) {
        if (!CARD_TRANSITIONS[before.status].includes(input.status)) {
          throw new MasterConflict(
            `Transisi status KTA dari ${before.status} ke ${input.status} tidak diizinkan.`,
            "INVALID_STATUS_TRANSITION",
          );
        }
      }

      if (input.validUntil !== undefined && input.validUntil < before.validFrom) {
        throw new MasterValidation("validUntil tidak boleh lebih awal dari validFrom.");
      }

      // Only genuinely changed fields are written; sending the stored value back is a
      // no-op and must not produce an audit row.
      const data: { status?: CardRecord["status"]; validUntil?: Date } = {};
      if (input.status !== undefined && input.status !== before.status) {
        data.status = input.status;
      }
      if (
        input.validUntil !== undefined &&
        input.validUntil.getTime() !== before.validUntil.getTime()
      ) {
        data.validUntil = input.validUntil;
      }
      if (data.status === undefined && data.validUntil === undefined) {
        return before;
      }

      return auditedWork(
        () => tx.attendantCard.update({ where: { id: cardId }, data, select: CARD_SELECT }),
        row =>
          tx.auditLog.create({
            data: auditData({
              actorId,
              entityType: "AttendantCard",
              entityId: row.id,
              action: "UPDATE",
              before,
              after: row,
            }),
          }),
      );
    });
  },

  // ---------------------------------------------------- placements

  async listPlacements(attendantId) {
    const attendant = await db().parkingAttendant.findUnique({
      where: { id: attendantId },
      select: { id: true },
    });
    if (!attendant) return null;
    return db().attendantAssignment.findMany({
      where: { attendantId },
      select: PLACEMENT_SELECT,
      orderBy: [{ startAt: "desc" }],
    });
  },

  async createPlacement(attendantId, input, actorId) {
    return db().$transaction(async tx => {
      // Lock order is always ParkingAttendant first, then ParkingLocation, then
      // AttendantAssignment. Every write path in this module follows that order.
      await lockRow(tx, "ParkingAttendant", attendantId, "Jukir tidak ditemukan.");
      const attendant = await tx.parkingAttendant.findUnique({
        where: { id: attendantId },
        select: { id: true, isActive: true },
      });
      if (!attendant) throw new MasterNotFound("Jukir tidak ditemukan.");
      if (!attendant.isActive) {
        throw new MasterConflict("Jukir tidak aktif sehingga tidak dapat ditempatkan.");
      }

      await lockRow(tx, "ParkingLocation", input.locationId, "Lokasi tidak ditemukan.");
      const location = await tx.parkingLocation.findUnique({
        where: { id: input.locationId },
        select: { id: true, status: true, name: true },
      });
      if (!location) throw new MasterNotFound("Lokasi tidak ditemukan.");
      if (location.status !== "RESMI_AKTIF") {
        throw new MasterConflict(
          `Lokasi ${location.name} tidak berstatus RESMI_AKTIF sehingga tidak dapat dipakai untuk penempatan.`,
        );
      }

      // The attendant must hold an AKTIF KTA valid on the calendar day the placement
      // starts. It does not have to cover the whole placement period, and validity is
      // inclusive on both ends of validFrom/validUntil.
      const cards = await tx.attendantCard.findMany({
        where: { attendantId },
        select: { cardNumber: true, status: true, validFrom: true, validUntil: true },
      });
      if (!cards.some(card => cardActiveAt(card, input.startAt))) {
        throw new MasterConflict(
          "Jukir tidak memiliki KTA AKTIF yang berlaku pada tanggal mulai penempatan.",
        );
      }

      // Read the set while holding the attendant lock, so a concurrent create for the
      // same attendant cannot commit between this check and the insert.
      const existing = await tx.attendantAssignment.findMany({
        where: { attendantId },
        select: { id: true, startAt: true, endAt: true },
      });
      const candidate = { startAt: input.startAt, endAt: null };
      if (findOverlap(candidate, existing)) {
        throw new MasterConflict(
          "Penempatan tumpang tindih dengan periode penempatan lain milik jukir ini.",
        );
      }

      return auditedWork(
        () =>
          tx.attendantAssignment.create({
            data: { attendantId, locationId: input.locationId, startAt: input.startAt },
            select: PLACEMENT_SELECT,
          }),
        row =>
          tx.auditLog.create({
            data: auditData({
              actorId,
              entityType: "AttendantAssignment",
              entityId: row.id,
              action: "CREATE",
              before: null,
              after: row,
            }),
          }),
      );
    });
  },

  async endPlacement(attendantId, placementId, input, actorId) {
    return db().$transaction(async tx => {
      await lockRow(tx, "ParkingAttendant", attendantId, "Jukir tidak ditemukan.");
      const before = await tx.attendantAssignment.findFirst({
        where: { id: placementId, attendantId },
        select: PLACEMENT_SELECT,
      });
      if (!before) throw new MasterNotFound("Penempatan tidak ditemukan.");

      // Idempotent only while the caller does not ask for a different end. Repeating the
      // stored endAt returns the record untouched and writes no second audit row; asking
      // for a different end is a conflict because the stored history is final.
      if (before.endAt !== null) {
        if (before.endAt.getTime() === input.endAt.getTime()) return before;
        throw new MasterConflict(
          "Penempatan sudah berakhir. endAt yang tersimpan tidak dapat diubah.",
        );
      }

      if (input.endAt.getTime() <= before.startAt.getTime()) {
        throw new MasterValidation("endAt harus lebih akhir dari startAt.");
      }

      // Shortening can still collide with a later placement, so re-check under the lock.
      const others = await tx.attendantAssignment.findMany({
        where: { attendantId },
        select: { id: true, startAt: true, endAt: true },
      });
      const shortened = { id: placementId, startAt: before.startAt, endAt: input.endAt };
      if (findOverlap(shortened, others, placementId)) {
        throw new MasterConflict(
          "endAt menghasilkan tumpang tindih dengan penempatan lain milik jukir ini.",
        );
      }

      return auditedWork(
        () =>
          tx.attendantAssignment.update({
            where: { id: placementId },
            data: { endAt: input.endAt },
            select: PLACEMENT_SELECT,
          }),
        row =>
          tx.auditLog.create({
            data: auditData({
              actorId,
              entityType: "AttendantAssignment",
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
