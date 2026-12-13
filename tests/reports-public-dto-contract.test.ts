/**
 * Public DTO contract lock. Pins the EXACT key set of every public report response so a new
 * field cannot reach an anonymous caller without a deliberate edit here.
 *
 * Three public surfaces are covered, matching the three public serializers in
 * `src/modules/reports/dto.ts`:
 *   - toPublicReportSummary  -> GET /reports (anonymous)
 *   - toPublicReportDetail   -> GET /reports/{id} (anonymous, published)
 *   - toPublicReportMarker   -> GET /map/reports (anonymous)
 *
 * The assertions are exact (`deepEqual` on a sorted array), so removing a key fails too.
 * If you are adding a public field on purpose: add it to the expected list below AND to the
 * matching schema in docs/openapi.yaml, otherwise the OpenAPI contract and the runtime
 * response disagree.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  toOwnerReportDetail,
  toOwnerReportSummary,
  toAdminReportDetail,
  toAdminReportSummary,
  toPublicReportDetail,
  toPublicReportMarker,
  toPublicReportSummary,
  type ReportRecord,
} from "../src/modules/reports/dto";

/** Full record with every optional field populated, so no key is missing for the wrong reason. */
function fullRecord(overrides: Partial<ReportRecord> = {}): ReportRecord {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    publicCode: "JP-2026-CONTRACT",
    reporterId: "22222222-2222-4222-8222-222222222222",
    categoryId: "33333333-3333-4333-8333-333333333333",
    parkingLocationId: "44444444-4444-4444-8444-444444444444",
    attendantId: "55555555-5555-4555-8555-555555555555",
    title: "Judul laporan kontrak",
    description: "Deskripsi mentah yang tidak boleh bocor ke publik.",
    latitude: -7.2575,
    longitude: 112.7521,
    locationSource: "MANUAL",
    locationNote: "Catatan lokasi privat",
    locationConfirmed: true,
    publishLocation: true,
    publicLocationApprovedAt: new Date("2026-12-10T00:00:00Z"),
    publicDescription: "Teks moderasi resmi.",
    occurredAt: new Date("2026-12-09T08:00:00Z"),
    status: "TERVERIFIKASI",
    rejectionReason: "DUPLIKAT",
    rejectionNote: "Catatan penolakan internal",
    duplicateOfReportId: "66666666-6666-4666-8666-666666666666",
    recurrenceOfReportId: null,
    resolvedAt: null,
    deletedAt: null,
    createdAt: new Date("2026-12-09T09:00:00Z"),
    updatedAt: new Date("2026-12-09T09:00:00Z"),
    evidence: [
      {
        id: "77777777-7777-4777-8777-777777777777",
        kind: "LAPORAN",
        storageKey: "reports/2026-12-09/private.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 2048,
        createdAt: new Date("2026-12-09T09:00:00Z"),
        signedUrl: "https://signed.invalid/private.jpg",
      },
    ],
    statusLogs: [
      {
        id: "88888888-8888-4888-8888-888888888888",
        reportId: "11111111-1111-4111-8111-111111111111",
        actorId: "99999999-9999-4999-8999-999999999999",
        fromStatus: "DITINJAU",
        toStatus: "TERVERIFIKASI",
        note: "Catatan admin internal",
        createdAt: new Date("2026-12-09T09:30:00Z"),
      },
    ],
    teamAssignments: [
      {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        reportId: "11111111-1111-4111-8111-111111111111",
        teamId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        status: "AKTIF",
        assignedAt: new Date("2026-12-09T10:00:00Z"),
        completedAt: null,
        note: "Catatan tim internal",
      },
    ],
    parkingLocation: {
      id: "44444444-4444-4444-8444-444444444444",
      name: "Titik Parkir Kontrak",
      status: "RESMI_AKTIF",
      latitude: -7.266,
      longitude: 112.724,
      isPublic: true,
    },
    ...overrides,
  };
}

const keysOf = (value: object) => Object.keys(value).sort();

// --- The three locks -------------------------------------------------------------

test("public report summary exposes exactly the contracted keys", () => {
  const actual = keysOf(toPublicReportSummary(fullRecord()));
  assert.deepEqual(actual, [
    "categoryId",
    "createdAt",
    "id",
    "location",
    "occurredAt",
    "parkingLocationId",
    "parkingLocationName",
    "publicCode",
    "publicationLabel",
    "status",
    "title",
    "view",
  ]);
});

test("public report detail exposes exactly the contracted keys", () => {
  const withPublicText = keysOf(toPublicReportDetail(fullRecord()));
  assert.deepEqual(withPublicText, [
    "categoryId",
    "createdAt",
    "id",
    "location",
    "occurredAt",
    "parkingLocationId",
    "parkingLocationName",
    "publicCode",
    "publicDescription",
    "publicationLabel",
    "status",
    "title",
    "view",
  ]);

  // Without moderated text the key is absent, not null: the omission is part of the contract.
  const withoutPublicText = keysOf(
    toPublicReportDetail(fullRecord({ publicDescription: null })),
  );
  assert.deepEqual(withoutPublicText, [
    "categoryId",
    "createdAt",
    "id",
    "location",
    "occurredAt",
    "parkingLocationId",
    "parkingLocationName",
    "publicCode",
    "publicationLabel",
    "status",
    "title",
    "view",
  ]);
});

test("public report marker exposes exactly the contracted keys", () => {
  const actual = keysOf(toPublicReportMarker(fullRecord()));
  assert.deepEqual(actual, [
    "categoryId",
    "id",
    "location",
    "occurredAt",
    "parkingLocationName",
    "parkingLocationId",
    "publicCode",
    "publicationLabel",
    "status",
    "title",
  ].sort());
});

// --- The regression this change exists for ---------------------------------------

test("no public response carries rejectionReason or duplicateOfReportId", () => {
  const record = fullRecord(); // rejectionReason and duplicateOfReportId are both set
  assert.ok(record.rejectionReason);
  assert.ok(record.duplicateOfReportId);

  for (const [label, payload] of [
    ["summary", toPublicReportSummary(record)],
    ["detail", toPublicReportDetail(record)],
    ["marker", toPublicReportMarker(record)],
  ] as const) {
    assert.equal("rejectionReason" in payload, false, `${label} must not expose rejectionReason`);
    assert.equal(
      "duplicateOfReportId" in payload,
      false,
      `${label} must not expose duplicateOfReportId`,
    );
  }
});

// --- Owner and admin must KEEP them ---------------------------------------------

test("owner and admin views still expose moderation outcome fields", () => {
  const record = fullRecord();
  for (const [label, payload] of [
    ["owner summary", toOwnerReportSummary(record)],
    ["owner detail", toOwnerReportDetail(record)],
    ["admin summary", toAdminReportSummary(record)],
    ["admin detail", toAdminReportDetail(record)],
  ] as const) {
    assert.equal(payload.rejectionReason, "DUPLIKAT", `${label} keeps rejectionReason`);
    assert.equal(
      payload.duplicateOfReportId,
      "66666666-6666-4666-8666-666666666666",
      `${label} keeps duplicateOfReportId`,
    );
  }
});

test("public responses still expose no reporter identity, evidence, or admin notes", () => {
  const record = fullRecord();
  for (const [label, payload] of [
    ["summary", toPublicReportSummary(record)],
    ["detail", toPublicReportDetail(record)],
    ["marker", toPublicReportMarker(record)],
  ] as const) {
    const serialized = JSON.stringify(payload);
    for (const forbidden of [
      record.reporterId,
      record.description,
      record.locationNote,
      record.rejectionNote,
      "storageKey",
      "signedUrl",
      "signed.invalid",
      "actorId",
      "Catatan admin internal",
      "Catatan tim internal",
      "Catatan penolakan internal",
    ]) {
      assert.equal(serialized.includes(forbidden), false, `${label} leaked: ${forbidden}`);
    }
  }
});

/**
 * A report published without a registered parking location must still carry a public point.
 *
 * Publication used to require a RESMI_AKTIF + isPublic location, so a citizen report created
 * with a manual pin but no location selection was published and then silently dropped from the
 * public map: the admin console showed the marker, the public map did not.
 */
test("public serializers fall back to the reporter's own point when no location is attached", () => {
  const record = fullRecord({
    parkingLocationId: null,
    parkingLocation: null,
    latitude: -7.2501,
    longitude: 112.7501,
  });

  for (const [label, payload] of [
    ["summary", toPublicReportSummary(record)],
    ["detail", toPublicReportDetail(record)],
    ["marker", toPublicReportMarker(record)],
  ] as const) {
    assert.deepEqual(
      (payload as { location?: { latitude: number; longitude: number } }).location,
      { latitude: -7.2501, longitude: 112.7501 },
      `${label} should publish the reporter's confirmed point`,
    );
    assert.equal(
      (payload as { parkingLocationName?: string | null }).parkingLocationName,
      null,
      `${label} must not invent a location name`,
    );
  }
});

test("an unpublished report still publishes no coordinates, even with a point but no location", () => {
  const record = fullRecord({
    parkingLocationId: null,
    parkingLocation: null,
    latitude: -7.2501,
    longitude: 112.7501,
    publishLocation: false,
    publicLocationApprovedAt: null,
  });

  // Summary/detail omit the key entirely; the marker keeps it as an explicit null.
  assert.equal((toPublicReportDetail(record) as { location?: unknown }).location, undefined);
  assert.equal((toPublicReportMarker(record) as { location?: unknown }).location, null);
});
