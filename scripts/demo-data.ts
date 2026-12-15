import { createHash } from "node:crypto";
import type { Prisma } from "../src/generated/prisma/client";
import type { RejectionReason, ReportStatus } from "../src/generated/prisma/enums";

/** Only this Neon target may be rebuilt. Keep in sync with the guard in prisma/seed.ts. */
export const TARGET = {
  project: "falling-pine-56793455",
  branch: "br-summer-feather-biw5tzqf",
  database: "neondb",
} as const;

/** Fixed seed: the same run always produces the same rows, keys and images. */
export const SEED = 20261214;

/** Fixed clock. All timestamps sit before this instant, so occurredAt is never in the future. */
export const NOW = new Date("2026-12-13T23:00:00.000Z");

/** One transaction truncates exactly these tables. Schema and migrations are never touched. */
export const TRUNCATE_TABLES = [
  "ReportEvidence", "EnforcementAction", "ReportStatusLog", "ReportTeamAssignment",
  "Report", "AttendantAssignment", "AttendantCard", "ParkingAttendant",
  "ParkingLocation", "ReportCategory", "Team", "AuditLog",
  "AuthSession", "PreAuthCsrf", "RateLimitBucket", "User",
] as const;

const id = (key: string) => {
  const h = createHash("sha256").update(`jaga-parkir-demo:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STATUS_ORDER: readonly ReportStatus[] = [
  "DIAJUKAN", "DITINJAU", "TERVERIFIKASI", "DITUGASKAN",
  "DITINDAKLANJUTI", "SELESAI", "DITOLAK",
];
export const STATUS_QUOTA: Record<ReportStatus, number> = {
  DIAJUKAN: 8, DITINJAU: 6, TERVERIFIKASI: 10, DITUGASKAN: 6,
  DITINDAKLANJUTI: 6, SELESAI: 12, DITOLAK: 8,
};

const USERS = [
  { key: "admin-1", name: "Adi Nugroho", email: "admin@jagaparkir.test", role: "ADMIN" },
  { key: "admin-2", name: "Sari Wulandari", email: "admin2@jagaparkir.test", role: "ADMIN" },
  { key: "admin-3", name: "Bagus Prasetyo", email: "admin3@jagaparkir.test", role: "ADMIN" },
  ...[
    "Rina Kartika", "Dwi Santoso", "Yusuf Maulana", "Intan Permata", "Hendra Wijaya",
    "Maya Anggraini", "Fajar Ramadhan", "Nur Aisyah", "Rizky Pratama", "Wulan Safitri",
  ].map((name, n) => ({
    key: `warga-${n + 1}`, name, email: `warga${n + 1}@jagaparkir.test`, role: "MASYARAKAT" as const,
  })),
] as const;

const CATEGORIES = [
  "Parkir menghalangi akses", "Tarif tidak sesuai ketentuan", "Pungutan tanpa karcis",
  "Juru parkir tanpa KTA", "Parkir di trotoar", "Kendaraan ditinggal tanpa pengawasan",
  "Parkir di badan jalan",
] as const;

const LOCATIONS = [
  { name: "Jl. Tunjungan", area: "sisi timur, dekat halte", lat: -7.2575, lon: 112.738 },
  { name: "Jl. Basuki Rahmat", area: "sisi utara, dekat persimpangan", lat: -7.2595, lon: 112.7405 },
  { name: "Jl. Darmo", area: "sisi barat, sepanjang jalur lambat", lat: -7.2895, lon: 112.74 },
  { name: "Jl. Kertajaya", area: "sisi selatan, dekat area publik", lat: -7.2705, lon: 112.7555 },
  { name: "Stasiun Gubeng", area: "area luar sisi utara", lat: -7.265, lon: 112.752 },
  { name: "Pasar Atom", area: "area luar sisi timur", lat: -7.234, lon: 112.738 },
  { name: "Jl. Diponegoro", area: "sisi utara, dekat jalur pejalan kaki", lat: -7.285, lon: 112.745 },
  { name: "Jl. Raya Darmo Permai", area: "sisi timur, dekat bahu jalan", lat: -7.2955, lon: 112.73 },
  { name: "Jl. A. Yani", area: "sisi barat, sepanjang jalur lambat", lat: -7.315, lon: 112.735 },
  { name: "Jl. Gajah Mada", area: "sisi timur, dekat jalur pejalan kaki", lat: -7.24, lon: 112.735 },
  { name: "Jl. Pahlawan", area: "sisi utara, dekat area terbuka", lat: -7.242, lon: 112.737 },
  { name: "Jl. Kutai", area: "sisi selatan, dekat jalur lambat", lat: -7.278, lon: 112.746 },
] as const;

const ATTENDANT_NAMES = [
  "Andik Firmansyah", "Bambang Setiawan", "Cecep Hidayat", "Darmawan Saputra", "Eko Kurniawan",
  "Fuad Hidayatullah", "Gunawan Wibisono", "Haryanto Susilo", "Irfan Maulana", "Joko Susanto",
  "Kurnia Sandi", "Lutfi Hakim", "Muhammad Ridwan", "Nanang Supriyanto", "Oki Setiawan",
  "Purnomo Adi", "Qomarudin Hasyim", "Rahmat Sulaiman", "Slamet Budiono", "Taufik Ismail",
  "Umar Faruq", "Vendy Kurniawan", "Wahyu Saputra", "Yanto Purnomo",
] as const;

const CATEGORY_TITLES: Record<string, string> = {
  "Parkir menghalangi akses": "Parkir diduga menghalangi akses di",
  "Tarif tidak sesuai ketentuan": "Tarif parkir diduga tidak sesuai ketentuan di",
  "Pungutan tanpa karcis": "Dugaan pungutan tanpa karcis di",
  "Juru parkir tanpa KTA": "Dugaan juru parkir tanpa KTA di",
  "Parkir di trotoar": "Kendaraan diduga parkir di trotoar",
  "Kendaraan ditinggal tanpa pengawasan": "Kendaraan ditinggal tanpa pengawasan di",
  "Parkir di badan jalan": "Kendaraan diduga parkir di badan jalan",
};

const DETAILS: Record<string, readonly string[]> = {
  "Parkir menghalangi akses": [
    "Beberapa kendaraan berhenti pada jalur masuk sehingga pejalan kaki harus memutar.",
    "Akses menuju area publik tampak sempit karena kendaraan berhenti di mulut jalan.",
    "Menurut pelapor, kendaraan bermotor berhenti di jalur keluar dan membuat antrean.",
  ],
  "Tarif tidak sesuai ketentuan": [
    "Disebutkan tarif yang diminta lebih tinggi daripada ketentuan yang biasa berlaku.",
    "Pelapor menyampaikan tarif yang disebutkan tidak sesuai dengan papan informasi.",
    "Tarif yang dilaporkan berbeda antara pengguna sepeda motor dan kendaraan lain.",
  ],
  "Pungutan tanpa karcis": [
    "Pelapor menyampaikan pungutan dilakukan tanpa menyerahkan karcis.",
    "Menurut pelapor, pembayaran dilakukan tanpa bukti karcis atau catatan resmi.",
    "Dilaporkan ada permintaan uang tanpa karcis kepada pengguna parkir.",
  ],
  "Juru parkir tanpa KTA": [
    "Petugas yang mengatur kendaraan tidak memperlihatkan tanda anggota saat diminta.",
    "Pelapor tidak melihat kartu tanda anggota yang biasa dipakai petugas.",
    "Pelapor menyebut petugas di lokasi tidak memakai tanda pengenal yang terlihat.",
  ],
  "Parkir di trotoar": [
    "Kendaraan berhenti di atas trotoar dan menutup jalur pejalan kaki.",
    "Menurut pelapor, trotoar dipakai sebagai tempat parkir pada jam sibuk.",
    "Pejalan kaki terpaksa turun ke badan jalan karena trotoar terhalang.",
  ],
  "Kendaraan ditinggal tanpa pengawasan": [
    "Kendaraan dilihat terparkir tanpa ada petugas yang mengawasi selama pengamatan.",
    "Menurut pelapor, tidak ada petugas di sekitar kendaraan yang ditinggal.",
    "Pelapor melaporkan kendaraan ditinggal dalam waktu lama tanpa pengawasan.",
  ],
  "Parkir di badan jalan": [
    "Kendaraan berhenti pada badan jalan dan mengurangi ruang lajur.",
    "Menurut pelapor, kendaraan berhenti di bahu jalan pada jam ramai.",
    "Laporan menyebut kendaraan berhenti di lajur lambat sehingga arus melambat.",
  ],
};

const OPENERS = [
  "Menurut pelapor, kejadian terlihat saat melintas di lokasi.",
  "Pelapor melaporkan kejadian yang dilihat langsung dari jalan.",
  "Laporan disusun berdasarkan pengamatan singkat di lokasi.",
] as const;

const CLOSERS = [
  "Pelapor tidak menyebutkan identitas petugas yang ada di lokasi.",
  "Pelapor tidak mencatat nomor kendaraan yang terlihat.",
  "Tidak ada pihak yang disebutkan namanya dalam laporan.",
  "Pelapor tidak mengambil keterangan dari pihak lain di lokasi.",
] as const;

const HANDLING_NOTES = [
  "Tim lapangan mencatat kondisi lokasi dan menyampaikan arahan penataan kepada pengelola setempat.",
  "Tim meninjau titik laporan dan mendokumentasikan kondisi jalur pada kunjungan berikutnya.",
  "Tim melakukan pemeriksaan ulang lokasi dan mencatat hasilnya untuk peninjauan admin.",
] as const;

const RESOLUTION_NOTES = [
  "Penataan kawasan dilakukan bersama pengelola setempat. Lokasi dipantau kembali pada hari berikutnya.",
  "Kendaraan pada titik laporan diarahkan ke area parkir terdekat, lalu jalur diperiksa kembali.",
  "Penataan dilakukan pada jam kunjungan dan hasilnya dicatat untuk pemantauan lanjutan.",
] as const;

const REJECTION_TEXT: Record<string, string> = {
  DUPLIKAT: "laporan ini dinilai sebagai duplikat dari laporan lain pada kejadian yang sama",
  BUKTI_TIDAK_MEMADAI: "bukti yang dilampirkan belum memadai untuk peninjauan",
  BUKAN_PELANGGARAN: "uraian yang dilaporkan tidak termasuk objek penanganan",
  DI_LUAR_CAKUPAN: "lokasi kejadian berada di luar cakupan layanan",
  LAINNYA: "laporan tidak dapat ditindaklanjuti sesuai ketentuan penanganan",
};

const NON_DUPLICATE_REASONS = [
  "BUKTI_TIDAK_MEMADAI", "BUKAN_PELANGGARAN", "DI_LUAR_CAKUPAN",
  "LAINNYA", "BUKTI_TIDAK_MEMADAI",
] as const;

const LOG_MINUTES = [30, 120, 300, 420, 600, 780] as const;

export type DemoReport = Prisma.ReportCreateManyInput & {
  id: string;
  publicCode: string;
  reporterId: string;
  categoryId: string;
  parkingLocationId: string;
  status: ReportStatus;
  occurredAt: Date;
  createdAt: Date;
  updatedAt: Date;
  resolvedAt: Date | null;
  rejectionReason: RejectionReason | null;
  rejectionNote: string | null;
  duplicateOfReportId: string | null;
  recurrenceOfReportId: string | null;
  publishLocation: boolean;
};

export type DemoEvidence = {
  row: Prisma.ReportEvidenceCreateManyInput & { storageKey: string; sizeBytes: number };
  reportKey: string;
  kind: "LAPORAN" | "TINDAK_LANJUT";
};

export type DemoDataset = {
  users: Prisma.UserCreateManyInput[];
  categories: Prisma.ReportCategoryCreateManyInput[];
  locations: Prisma.ParkingLocationCreateManyInput[];
  teams: Prisma.TeamCreateManyInput[];
  attendants: Prisma.ParkingAttendantCreateManyInput[];
  cards: Prisma.AttendantCardCreateManyInput[];
  placements: Prisma.AttendantAssignmentCreateManyInput[];
  reports: DemoReport[];
  logs: Prisma.ReportStatusLogCreateManyInput[];
  assignments: Prisma.ReportTeamAssignmentCreateManyInput[];
  evidence: DemoEvidence[];
  enforcement: Prisma.EnforcementActionCreateManyInput[];
  /** Every object that must exist in the private bucket after the build. */
  objectKeys: string[];
  accounts: Array<{ email: string; role: "ADMIN" | "MASYARAKAT" }>;
};

export function buildDemoDataset(input: {
  passwordHash: string;
  now?: Date;
}): DemoDataset {
  const now = input.now ?? NOW;
  const hash = input.passwordHash;
  const random = rng(SEED);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const minutesFrom = (base: Date, minutes: number) => new Date(base.getTime() + minutes * 60_000);

  const users: Prisma.UserCreateManyInput[] = USERS.map(u => ({
    id: id(`user-${u.key}`), name: u.name, email: u.email,
    passwordHash: hash, role: u.role, createdAt: new Date("2026-03-02T01:00:00.000Z"),
  }));

  const categories: Prisma.ReportCategoryCreateManyInput[] = [
    ...CATEGORIES.map((name, n) => ({
      id: id(`category-${n + 1}`), name, isActive: true, isPublic: true,
      createdAt: new Date("2026-03-01T00:00:00.000Z"),
    })),
    {
      id: id("category-8"), name: "Lainnya (tidak dipakai lagi)", isActive: false,
      isPublic: false, createdAt: new Date("2026-03-01T00:00:00.000Z"),
    },
  ];

  const locations: Prisma.ParkingLocationCreateManyInput[] = LOCATIONS.map((l, n) => {
    const waiting = n >= 10;
    return {
      id: id(`location-${n + 1}`), code: `LP-${String(n + 1).padStart(3, "0")}`,
      name: l.name, addressNote: `Segmen jalan ${l.area}.`,
      latitude: l.lat, longitude: l.lon,
      status: waiting ? "MENUNGGU_VERIFIKASI" : "RESMI_AKTIF",
      sourceType: "SIMULASI", isPublic: !waiting,
      createdAt: new Date("2026-03-05T00:00:00.000Z"),
    };
  });

  const teams: Prisma.TeamCreateManyInput[] = [
    { id: id("team-1"), name: "Tim Lapangan Utara", maxActiveAssignments: 3, isActive: true },
    { id: id("team-2"), name: "Tim Lapangan Selatan", maxActiveAssignments: 4, isActive: true },
    { id: id("team-3"), name: "Tim Lapangan Timur", maxActiveAssignments: 5, isActive: true },
    { id: id("team-4"), name: "Tim Lapangan Barat", maxActiveAssignments: 4, isActive: true },
  ];

  const attendants: Prisma.ParkingAttendantCreateManyInput[] = ATTENDANT_NAMES.map((name, n) => ({
    id: id(`attendant-${n + 1}`), code: `JKR-${String(n + 1).padStart(4, "0")}`,
    name, isActive: true, sourceType: "SIMULASI", isPublic: true,
    createdAt: new Date("2026-03-10T00:00:00.000Z"),
  }));

  // Card numbers are unique in the schema, so a duplicated card number is not representable.
  // Expired cards keep status AKTIF and carry a past validUntil, as the domain reads both.
  const expired = new Set([4, 9, 15, 21]);
  const cards: Prisma.AttendantCardCreateManyInput[] = ATTENDANT_NAMES.map((_, n) => {
    const i = n + 1;
    return {
      id: id(`card-${i}`), attendantId: id(`attendant-${i}`),
      cardNumber: `KTA-JKR-${String(i).padStart(4, "0")}`,
      status: i === 13 ? "DIBEKUKAN" : "AKTIF",
      validFrom: new Date("2026-01-01T00:00:00.000Z"),
      validUntil: expired.has(i)
        ? new Date("2026-09-30T00:00:00.000Z")
        : new Date("2027-12-31T00:00:00.000Z"),
      issuedAt: new Date("2026-01-01T00:00:00.000Z"),
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    };
  });

  const placements: Prisma.AttendantAssignmentCreateManyInput[] = [];
  for (let i = 1; i <= 24; i++) {
    if (i <= 6) {
      placements.push({
        id: id(`placement-history-${i}`), attendantId: id(`attendant-${i}`),
        locationId: id(`location-${11 + (i % 2)}`),
        startAt: new Date("2025-03-01T00:00:00.000Z"),
        endAt: new Date("2026-02-28T00:00:00.000Z"),
        createdAt: new Date("2025-03-01T00:00:00.000Z"),
      });
    }
    placements.push({
      id: id(`placement-${i}`), attendantId: id(`attendant-${i}`),
      locationId: id(`location-${((i - 1) % 12) + 1}`),
      startAt: new Date("2026-03-01T00:00:00.000Z"), endAt: null,
      createdAt: new Date("2026-03-01T00:00:00.000Z"),
    });
  }

  const plan: ReportStatus[] = [];
  for (const status of STATUS_ORDER) {
    for (let n = 0; n < STATUS_QUOTA[status]; n++) plan.push(status);
  }

  const reports: DemoReport[] = [];
  const reporterOf = (i: number) => id(`user-warga-${((i - 1) % 10) + 1}`);
  const categoryOf = (i: number) => id(`category-${((i - 1) % 7) + 1}`);
  const locationOf = (i: number) => id(`location-${((i - 1) % 10) + 1}`);

  for (let i = 1; i <= 56; i++) {
    const status = plan[i - 1];
    const category = CATEGORIES[(i - 1) % 7];
    const location = LOCATIONS[(i - 1) % 10];
    const occurredAt = minutesFrom(
      new Date("2026-10-15T01:00:00.000Z"),
      (i - 1) * 25 * 60 + Math.floor(random() * 6) * 60,
    );
    const createdAt = minutesFrom(occurredAt, 25);
    const eligible = status === "TERVERIFIKASI" || status === "DITUGASKAN"
      || status === "DITINDAKLANJUTI" || status === "SELESAI";
    const lastLogMinutes = status === "SELESAI" ? LOG_MINUTES[5]
      : status === "DITINDAKLANJUTI" ? LOG_MINUTES[4]
      : status === "DITUGASKAN" ? LOG_MINUTES[3]
      : status === "TERVERIFIKASI" ? LOG_MINUTES[2]
      : status === "DITINJAU" || status === "DITOLAK" ? LOG_MINUTES[2]
      : LOG_MINUTES[0];

    const hour = occurredAt.getUTCHours();
    const when = hour < 10 ? "pagi" : hour < 15 ? "siang" : hour < 18 ? "sore" : "malam";
    const description = [
      `${OPENERS[(i - 1) % OPENERS.length]} Kejadian terjadi pada ${when} hari.`,
      pick(DETAILS[category]),
      `Lokasi yang dilaporkan berada di ${location.name}, ${location.area}.`,
      pick(CLOSERS),
    ].join(" ");
    const published = eligible && i % 2 === 0;

    reports.push({
      id: id(`report-${i}`), publicCode: `JP-2026-${String(i).padStart(4, "0")}`,
      reporterId: reporterOf(i), categoryId: categoryOf(i), parkingLocationId: locationOf(i),
      attendantId: null, title: `${CATEGORY_TITLES[category]} ${location.name}`,
      description, latitude: location.lat, longitude: location.lon,
      locationSource: "MANUAL", locationNote: "Koordinat dikonfirmasi pelapor pada peta.",
      locationConfirmed: true,
      publishLocation: published,
      publicLocationApprovedAt: published ? minutesFrom(occurredAt, LOG_MINUTES[2]) : null,
      publicDescription: published
        ? `Dugaan ${category.toLowerCase()} di ${location.name}. Titik lokasi telah disetujui untuk ditampilkan.`
        : null,
      occurredAt, status, rejectionReason: null, rejectionNote: null,
      duplicateOfReportId: null, recurrenceOfReportId: null,
      resolvedAt: status === "SELESAI" ? minutesFrom(occurredAt, LOG_MINUTES[5]) : null,
      deletedAt: null, createdAt,
      updatedAt: minutesFrom(occurredAt, lastLogMinutes),
    });
  }

  // Rejected reports: three DUPLIKAT pointing at eligible canonicals, five with other reasons.
  const rejected = reports.filter(r => r.status === "DITOLAK");
  const canonicals = reports.filter(r =>
    r.status === "TERVERIFIKASI" || r.status === "DITUGASKAN" ||
    r.status === "DITINDAKLANJUTI" || r.status === "SELESAI");
  for (let n = 0; n < rejected.length; n++) {
    const report = rejected[n];
    if (n < 3) {
      const canonical = canonicals[(n * 7) % canonicals.length];
      report.rejectionReason = "DUPLIKAT";
      report.duplicateOfReportId = canonical.id;
      report.rejectionNote = `Laporan ditolak karena dinilai sebagai duplikat dari ${canonical.publicCode} pada kejadian yang sama.`;
    } else {
      const reason = NON_DUPLICATE_REASONS[n - 3];
      report.rejectionReason = reason;
      report.rejectionNote = `Laporan ditolak: ${REJECTION_TEXT[reason]}.`;
    }
  }

  // Recurrence: two separate reports for the same location, not marked as duplicates.
  const samePlace = reports
    .filter(r => r.parkingLocationId === locationOf(1) && r.status !== "DITOLAK")
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  if (samePlace.length < 2) throw new Error("butuh dua laporan pada lokasi yang sama untuk rekurensi");
  samePlace[1].recurrenceOfReportId = samePlace[0].id;
  samePlace[1].description = `${samePlace[1].description} Pelapor menyebut kejadian serupa pernah dilaporkan pada lokasi yang sama.`;

  const logs: Prisma.ReportStatusLogCreateManyInput[] = [];
  const assignments: Prisma.ReportTeamAssignmentCreateManyInput[] = [];
  const evidence: DemoEvidence[] = [];
  const enforcement: Prisma.EnforcementActionCreateManyInput[] = [];
  const teamIds = [teams[0].id!, teams[1].id!, teams[2].id!, teams[3].id!];
  const activeReports = reports.filter(r => r.status === "DITUGASKAN" || r.status === "DITINDAKLANJUTI");
  const sequenceOf = (report: DemoReport) => Number(report.publicCode.slice(-4));

  for (const report of reports) {
    const chain: ReportStatus[] = report.status === "DITOLAK"
      ? ["DIAJUKAN", "DITINJAU", "DITOLAK"]
      : STATUS_ORDER.slice(0, STATUS_ORDER.indexOf(report.status) + 1);
    for (let j = 0; j < chain.length; j++) {
      const to = chain[j];
      const note = to === "DIAJUKAN" ? "Laporan diterima dari pelapor."
        : to === "DITINJAU" ? "Laporan masuk antrean peninjauan admin."
        : to === "TERVERIFIKASI" ? "Laporan diverifikasi berdasarkan uraian dan foto yang dilampirkan."
        : to === "DITUGASKAN" ? "Laporan ditugaskan ke tim lapangan."
        : to === "DITINDAKLANJUTI" ? pick(HANDLING_NOTES)
        : to === "SELESAI" ? pick(RESOLUTION_NOTES)
        : report.rejectionNote ?? "Laporan ditolak.";
      logs.push({
        id: id(`log-${report.publicCode}-${j}`), reportId: report.id,
        actorId: j === 0 ? report.reporterId : users[0].id!,
        fromStatus: j === 0 ? null : chain[j - 1], toStatus: to,
        note, createdAt: minutesFrom(report.occurredAt, LOG_MINUTES[j]),
      });
    }

    if (report.status === "DITUGASKAN" || report.status === "DITINDAKLANJUTI" || report.status === "SELESAI") {
      const teamId = report.status === "SELESAI"
        ? teamIds[(sequenceOf(report) - 1) % 4]
        : teamIds[activeReports.indexOf(report) % 4];
      assignments.push({
        id: id(`assignment-${report.publicCode}`), reportId: report.id, teamId,
        status: report.status === "SELESAI" ? "SELESAI" : "AKTIF",
        assignedAt: minutesFrom(report.occurredAt, LOG_MINUTES[3]),
        completedAt: report.status === "SELESAI" ? report.resolvedAt : null,
        note: report.status === "SELESAI" ? "Penugasan selesai dan hasil dicatat." : "Penugasan aktif di lapangan.",
      });
    }

    const photoCount = report.status === "SELESAI" ? 1 + (sequenceOf(report) % 2) : 1 + (sequenceOf(report) % 3);
    const day = report.occurredAt.toISOString().slice(0, 10);
    for (let n = 0; n < photoCount; n++) {
      const storageKey = `reports/${day}/${id(`evidence-${report.publicCode}-${n}`)}.jpg`;
      evidence.push({
        row: {
          id: id(`evidence-row-${report.publicCode}-${n}`), reportId: report.id,
          kind: "LAPORAN", storageKey, mimeType: "image/jpeg",
          sizeBytes: 0, createdAt: report.createdAt,
        },
        reportKey: report.publicCode, kind: "LAPORAN",
      });
    }
    if (report.status === "SELESAI") {
      const resolvedAt = report.resolvedAt as Date;
      const storageKey = `enforcement/${resolvedAt.toISOString().slice(0, 10)}/${id(`enforcement-${report.publicCode}`)}.jpg`;
      evidence.push({
        row: {
          id: id(`evidence-row-tindak-${report.publicCode}`), reportId: report.id,
          kind: "TINDAK_LANJUT", storageKey, mimeType: "image/jpeg",
          sizeBytes: 0, createdAt: resolvedAt,
        },
        reportKey: report.publicCode, kind: "TINDAK_LANJUT",
      });
      enforcement.push({
        id: id(`enforcement-${report.publicCode}`), reportId: report.id,
        summary: pick(RESOLUTION_NOTES), evidenceStorageKey: storageKey,
        performedAt: resolvedAt,
      });
    }
  }

  for (const report of reports) {
    if (report.occurredAt > now) throw new Error("occurredAt melewati batas waktu tetap");
  }

  return {
    users, categories, locations, teams, attendants, cards, placements,
    reports, logs, assignments, evidence, enforcement,
    objectKeys: evidence.map(e => e.row.storageKey),
    accounts: USERS.map(u => ({ email: u.email, role: u.role })),
  };
}
