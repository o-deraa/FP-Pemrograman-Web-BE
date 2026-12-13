import { randomUUID } from "node:crypto";
import { MasterConflict, MasterNotFound, MasterValidation } from "../../src/modules/master/errors";
import { findOverlap } from "../../src/modules/master/intervals";
import { cardActiveAt } from "../../src/modules/master/verification";
import type {
  AttendantCardRecord,
  AttendantDetailRecord,
  AttendantPublicRecord,
  CardRecord,
  MasterStore,
  PlacementRecord,
  TeamRecord,
} from "../../src/modules/master/store";

export type AuditRow = {
  actorId: string;
  entityType: string;
  entityId: string;
  action: string;
  before: unknown;
  after: unknown;
};

type AttendantRow = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  sourceType: string;
  isPublic: boolean;
};

type CardRow = CardRecord & { attendantId: string };

type LocationRow = {
  id: string;
  name: string;
  status: "RESMI_AKTIF" | "NONAKTIF" | "MENUNGGU_VERIFIKASI";
  isPublic: boolean;
};

type SeedAttendantInput = Partial<AttendantRow> & {
  id?: string;
  /** A seeded KTA. Defaults to AKTIF from 2020-01-01 through 2030-12-31; `false` seeds none. */
  card?:
    | false
    | {
        cardNumber?: string;
        status?: CardRecord["status"];
        validFrom?: Date;
        validUntil?: Date;
      };
};

const TRANSITIONS: Record<string, readonly string[]> = {
  AKTIF: ["DIBEKUKAN", "DICABUT"],
  DIBEKUKAN: ["AKTIF", "DICABUT"],
  DICABUT: [],
};

/**
 * In-memory MasterStore that behaves like the Prisma implementation for cards,
 * placements, and the attendant detail read used by verification.
 *
 * The point is coherence: a card or placement created through one route is visible to
 * the verification route, so the integration between the two can be asserted without a
 * database. It intentionally does NOT model PostgreSQL concurrency; the real-database
 * concurrency test is marked skipped separately.
 */
export function createMemoryStore() {
  const attendants = new Map<string, AttendantRow>();
  const cards = new Map<string, CardRow>();
  const placements = new Map<string, PlacementRecord>();
  const locations = new Map<string, LocationRow>();
  const teams = new Map<string, TeamRecord>();
  const audits: AuditRow[] = [];

  const audit = (row: AuditRow) => audits.push(row);

  const requireAttendant = (id: string): AttendantRow => {
    const row = attendants.get(id);
    if (!row) throw new MasterNotFound("Jukir tidak ditemukan.");
    return row;
  };

  const cardsOf = (attendantId: string): CardRow[] =>
    [...cards.values()]
      .filter(row => row.attendantId === attendantId)
      .sort((a, b) => b.validUntil.getTime() - a.validUntil.getTime());

  const placementsOf = (attendantId: string): PlacementRecord[] =>
    [...placements.values()]
      .filter(row => row.attendantId === attendantId)
      .sort((a, b) => b.startAt.getTime() - a.startAt.getTime());

  const toPublicCard = (row: CardRow): AttendantCardRecord => ({
    cardNumber: row.cardNumber,
    status: row.status,
    validFrom: row.validFrom,
    validUntil: row.validUntil,
  });

  /** CardRecord view: drops the internal attendantId the DTO does not expose. */
  const stripAttendant = (row: CardRow): CardRecord => {
    const { attendantId: _ignored, ...rest } = row;
    return rest;
  };

  const store: MasterStore & {
    audits: AuditRow[];
    seedAttendant: (input: SeedAttendantInput) => AttendantRow;
    seedLocation: (input: Partial<LocationRow> & { id?: string }) => LocationRow;
  } = {
    audits,

    seedAttendant(input) {
      const row: AttendantRow = {
        id: input.id ?? randomUUID(),
        code: input.code ?? `JK-${attendants.size + 1}`,
        name: input.name ?? "Jukir Uji",
        isActive: input.isActive ?? true,
        sourceType: "SIMULASI",
        // Fixtures are published by default so the public reads in these tests are reachable.
        isPublic: input.isPublic ?? true,
      };
      attendants.set(row.id, row);

      // Placement creation now requires an AKTIF KTA valid on startAt, so the default
      // fixture provides one. Pass `card: false` to exercise the rejection paths.
      if (input.card !== false) {
        const spec = input.card ?? {};
        const card: CardRow = {
          id: randomUUID(),
          attendantId: row.id,
          cardNumber: spec.cardNumber ?? `KTA-${row.code}`,
          status: spec.status ?? "AKTIF",
          validFrom: spec.validFrom ?? new Date(Date.UTC(2020, 0, 1)),
          validUntil: spec.validUntil ?? new Date(Date.UTC(2030, 11, 31)),
        };
        cards.set(card.id, card);
      }
      return row;
    },

    seedLocation(input) {
      const row: LocationRow = {
        id: input.id ?? randomUUID(),
        name: input.name ?? "Lokasi Uji",
        status: input.status ?? "RESMI_AKTIF",
        isPublic: input.isPublic ?? true,
      };
      locations.set(row.id, row);
      return row;
    },

    // ---- reads the routes under test actually use
    async listCards(attendantId) {
      if (!attendants.has(attendantId)) return null;
      return cardsOf(attendantId).map(stripAttendant);
    },

    async listPlacements(attendantId) {
      if (!attendants.has(attendantId)) return null;
      return placementsOf(attendantId);
    },

    async findAttendant(id) {
      const row = attendants.get(id);
      if (!row) return null;
      const detail: AttendantDetailRecord = {
        id: row.id,
        code: row.code,
        name: row.name,
        isActive: row.isActive,
        sourceType: row.sourceType,
        isPublic: row.isPublic,
        cards: cardsOf(id).map(toPublicCard),
        assignments: placementsOf(id).map(placement => {
          const location = locations.get(placement.locationId);
          return {
            id: placement.id,
            startAt: placement.startAt,
            endAt: placement.endAt,
            location: {
              id: placement.locationId,
              name: location?.name ?? "Lokasi Uji",
              status: location?.status ?? "RESMI_AKTIF",
              isPublic: location?.isPublic ?? true,
            },
          };
        }),
      };
      return detail;
    },

    async findAttendantByCode(code) {
      const row = [...attendants.values()].find(candidate => candidate.code === code);
      return row ? this.findAttendant(row.id) : null;
    },

    async findLocation(id) {
      const row = locations.get(id);
      if (!row) return null;
      return {
        id: row.id,
        code: `LOC-${row.id.slice(0, 4)}`,
        name: row.name,
        status: row.status,
        sourceType: "SIMULASI",
        latitude: -6.2,
        longitude: 106.8,
        addressNote: null,
        isPublic: row.isPublic,
      };
    },

    async listTeams() {
      return [...teams.values()];
    },

    // ---- mutations under test
    async createCard(attendantId, input, actorId) {
      requireAttendant(attendantId);
      if ([...cards.values()].some(row => row.cardNumber === input.cardNumber)) {
        throw new MasterConflict("Nomor KTA sudah digunakan.");
      }
      const row: CardRow = {
        id: randomUUID(),
        attendantId,
        cardNumber: input.cardNumber,
        status: input.status,
        validFrom: input.validFrom,
        validUntil: input.validUntil,
      };
      cards.set(row.id, row);
      const { attendantId: _ignored, ...record } = row;
      audit({ actorId, entityType: "AttendantCard", entityId: row.id, action: "CREATE", before: null, after: record });
      return record;
    },

    async updateCard(attendantId, cardId, input, actorId) {
      requireAttendant(attendantId);
      const before = cards.get(cardId);
      if (!before || before.attendantId !== attendantId) throw new MasterNotFound("KTA tidak ditemukan.");

      if (input.status !== undefined && input.status !== before.status) {
        if (!TRANSITIONS[before.status].includes(input.status)) {
          throw new MasterConflict(
            `Transisi status KTA dari ${before.status} ke ${input.status} tidak diizinkan.`,
            "INVALID_STATUS_TRANSITION",
          );
        }
      }
      if (input.validUntil !== undefined && input.validUntil < before.validFrom) {
        throw new MasterValidation("validUntil tidak boleh lebih awal dari validFrom.");
      }

      // Only real changes are written and audited; echoing the stored values is a no-op.
      const nextStatus = input.status !== undefined && input.status !== before.status
        ? input.status
        : undefined;
      const nextValidUntil =
        input.validUntil !== undefined && input.validUntil.getTime() !== before.validUntil.getTime()
          ? input.validUntil
          : undefined;
      if (nextStatus === undefined && nextValidUntil === undefined) {
        return stripAttendant(before);
      }

      const after: CardRow = {
        ...before,
        ...(nextStatus !== undefined ? { status: nextStatus } : {}),
        ...(nextValidUntil !== undefined ? { validUntil: nextValidUntil } : {}),
      };
      cards.set(cardId, after);
      const { attendantId: _a, ...beforeRecord } = before;
      const { attendantId: _b, ...afterRecord } = after;
      audit({ actorId, entityType: "AttendantCard", entityId: cardId, action: "UPDATE", before: beforeRecord, after: afterRecord });
      return afterRecord;
    },

    async createPlacement(attendantId, input, actorId) {
      const attendant = requireAttendant(attendantId);
      if (!attendant.isActive) {
        throw new MasterConflict("Jukir tidak aktif sehingga tidak dapat ditempatkan.");
      }
      const location = locations.get(input.locationId);
      if (!location) throw new MasterNotFound("Lokasi tidak ditemukan.");
      if (location.status !== "RESMI_AKTIF") {
        throw new MasterConflict(
          `Lokasi ${location.name} tidak berstatus RESMI_AKTIF sehingga tidak dapat dipakai untuk penempatan.`,
        );
      }

      if (!cardsOf(attendantId).some(card => cardActiveAt(card, input.startAt))) {
        throw new MasterConflict(
          "Jukir tidak memiliki KTA AKTIF yang berlaku pada tanggal mulai penempatan.",
        );
      }

      const existing = placementsOf(attendantId);
      if (findOverlap({ startAt: input.startAt, endAt: null }, existing)) {
        throw new MasterConflict("Penempatan tumpang tindih dengan periode penempatan lain milik jukir ini.");
      }

      const row: PlacementRecord = {
        id: randomUUID(),
        attendantId,
        locationId: input.locationId,
        startAt: input.startAt,
        endAt: null,
      };
      placements.set(row.id, row);
      audit({ actorId, entityType: "AttendantAssignment", entityId: row.id, action: "CREATE", before: null, after: row });
      return row;
    },

    async endPlacement(attendantId, placementId, input, actorId) {
      requireAttendant(attendantId);
      const before = placements.get(placementId);
      if (!before || before.attendantId !== attendantId) throw new MasterNotFound("Penempatan tidak ditemukan.");

      // Idempotent only when the caller repeats the stored endAt; a different value is a
      // conflict because the stored history is final.
      if (before.endAt !== null) {
        if (before.endAt.getTime() === input.endAt.getTime()) return before;
        throw new MasterConflict("Penempatan sudah berakhir. endAt yang tersimpan tidak dapat diubah.");
      }

      if (input.endAt.getTime() <= before.startAt.getTime()) {
        throw new MasterValidation("endAt harus lebih akhir dari startAt.");
      }
      const shortened = { id: placementId, startAt: before.startAt, endAt: input.endAt };
      if (findOverlap(shortened, placementsOf(attendantId), placementId)) {
        throw new MasterConflict("endAt menghasilkan tumpang tindih dengan penempatan lain milik jukir ini.");
      }

      const after: PlacementRecord = { ...before, endAt: input.endAt };
      placements.set(placementId, after);
      audit({ actorId, entityType: "AttendantAssignment", entityId: placementId, action: "UPDATE", before, after });
      return after;
    },

    // ---- not exercised by these tests
    async listCategories() { return []; },
    async listLocations() { return { rows: [], total: 0 }; },
    async listAttendants() {
      const rows: AttendantPublicRecord[] = [...attendants.values()].map(row => ({
        id: row.id,
        code: row.code,
        name: row.name,
        isActive: row.isActive,
        sourceType: row.sourceType,
        isPublic: row.isPublic,
        cardStatus: cardsOf(row.id)[0]?.status ?? null,
        currentLocations: [],
      }));
      return { rows, total: rows.length };
    },
    async createCategory() { throw new Error("not used"); },
    async updateCategory() { throw new Error("not used"); },
    async createLocation() { throw new Error("not used"); },
    async updateLocation() { throw new Error("not used"); },
    async createAttendant() { throw new Error("not used"); },
    async updateAttendant() { throw new Error("not used"); },
    async createTeam() { throw new Error("not used"); },
    async updateTeam() { throw new Error("not used"); },
  };

  return store;
}

export type MemoryStore = ReturnType<typeof createMemoryStore>;
