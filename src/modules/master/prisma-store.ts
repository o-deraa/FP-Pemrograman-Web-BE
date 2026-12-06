import { db } from "../../lib/prisma";
import type {
  AttendantQuery,
  AttendantSummaryRecord,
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
};
