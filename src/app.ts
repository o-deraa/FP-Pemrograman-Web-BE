import express from "express";
import cors from "cors";
import { db } from "./lib/prisma";

export const app = express();
app.disable("x-powered-by");
app.use(cors({ origin: process.env.CORS_ORIGIN || "http://localhost:5173" }));
app.use(express.json({ limit: "100kb" }));

app.get("/api/v1/health", (_req, res) => {
  res.json({ data: { status: "OK", timestamp: new Date().toISOString() } });
});

// DEVELOPMENT ONLY: database connectivity, no credentials or raw errors exposed.
if (process.env.NODE_ENV !== "production") {
  app.get("/api/v1/dev/neon-status", async (_req, res) => {
    try {
      await db().$queryRaw`SELECT 1`;
      const configured = Boolean(
        process.env.STORAGE_S3_ENDPOINT && process.env.STORAGE_S3_REGION &&
        process.env.STORAGE_S3_BUCKET && process.env.STORAGE_S3_ACCESS_KEY_ID &&
        process.env.STORAGE_S3_SECRET_ACCESS_KEY,
      );
      res.json({ data: { database: "CONNECTED", storageCredentialsConfigured: configured, note: "Tes storage sebenarnya: npm run neon:smoke" } });
    } catch {
      res.status(503).json({ error: { code: "DATABASE_UNAVAILABLE", message: "Neon belum dapat dihubungi. Periksa DATABASE_URL dan migrasi." } });
    }
  });
}

// Real read from PostgreSQL: OpenAPI search/filter/pagination; public SIMULASI data only.
function pagination(query: Record<string, unknown>) {
  const val = (x: unknown, fallback: number) =>
    typeof x === "string" && /^\d+$/.test(x) ? Number(x) : fallback;
  const page = Math.max(1, val(query.page, 1));
  const limit = Math.min(100, Math.max(1, val(query.limit, 10)));
  return { page, limit, skip: (page - 1) * limit };
}
app.get("/api/v1/parking-locations", async (req, res) => {
  try {
    const { page, limit, skip } = pagination(req.query);
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0,80) : "";
    const allowed = ["RESMI_AKTIF", "NONAKTIF", "MENUNGGU_VERIFIKASI"] as const;
    const status = typeof req.query.status === "string" && allowed.includes(req.query.status as typeof allowed[number])
      ? req.query.status as typeof allowed[number] : undefined;
    const where = {
      ...(status ? { status } : {}),
      ...(search ? { OR: [{ name: { contains: search, mode: "insensitive" as const } }, { code: { contains: search, mode: "insensitive" as const } }] } : {}),
    };
    const prisma = db();
    const [result,total] = await Promise.all([
      prisma.parkingLocation.findMany({ where, select: { id: true, code: true, name: true, status: true, latitude: true, longitude: true }, orderBy: { code: "asc" }, skip, take: limit }),
      prisma.parkingLocation.count({ where }),
    ]);
    res.json({ data: result.map(x => ({ ...x, latitude: Number(x.latitude), longitude: Number(x.longitude), sourceType: "SIMULASI" })), meta: { pagination: { page, limit, total, totalPages: Math.ceil(total/limit) } } });
  } catch { res.status(503).json({ error: { code: "DATABASE_UNAVAILABLE", message: "Data lokasi belum bisa diakses." } }); }
});

app.get("/api/v1/attendants", async (req, res) => {
  try {
    const { page, limit, skip } = pagination(req.query);
    const code = typeof req.query.code === "string" ? req.query.code.trim().slice(0,80) : "";
    const name = typeof req.query.name === "string" ? req.query.name.trim().slice(0,80) : "";
    const locationId = typeof req.query.locationId === "string" ? req.query.locationId : undefined;
    const now = new Date();
    const where = {
      ...(code ? { code: { contains: code, mode: "insensitive" as const } } : {}),
      ...(name ? { name: { contains: name, mode: "insensitive" as const } } : {}),
      ...(locationId ? { assignments: { some: { locationId, startAt: { lte: now }, OR: [{ endAt: null }, { endAt: { gt: now } }] } } } : {}),
    };
    const prisma = db();
    const [result,total] = await Promise.all([
      prisma.parkingAttendant.findMany({
        where,
        select: {
          id: true, code: true, name: true, isActive: true,
          cards: { select: { status: true, validFrom: true, validUntil: true }, orderBy: { validUntil: "desc" }, take: 1 },
          assignments: {
            where: { startAt: { lte: now }, OR: [{ endAt: null }, { endAt: { gt: now } }] },
            select: { location: { select: { id: true, name: true, status: true } } },
          },
        },
        orderBy: { code: "asc" }, skip, take: limit,
      }),
      prisma.parkingAttendant.count({ where }),
    ]);
    res.json({ data: result.map(({ cards, assignments, ...a }) => ({ ...a, cardStatus: cards[0]?.status ?? null, currentLocations: assignments.map(x => x.location), sourceType: "SIMULASI" })), meta: { pagination: { page, limit, total, totalPages: Math.ceil(total/limit) } } });
  } catch { res.status(503).json({ error: { code: "DATABASE_UNAVAILABLE", message: "Data jukir belum bisa diakses." } }); }
});

app.use((_req, res) => res.status(404).json({ error: { code: "NOT_FOUND", message: "Endpoint belum tersedia" } }));
