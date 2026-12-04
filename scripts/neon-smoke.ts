import "dotenv/config";
import { randomUUID } from "node:crypto";
import { PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { db } from "../src/lib/prisma";
import { storage, storageConfig } from "../src/lib/storage";

async function run() {
  const prisma = db();
  const s3 = storage();
  const config = storageConfig();
  const key = `smoke-tests/${randomUUID()}.txt`;
  let created = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    console.log("[PASS] Neon PostgreSQL: SELECT 1 via Prisma");
    await s3.send(new PutObjectCommand({ Bucket: config.bucket, Key: key, Body: Buffer.from("Jaga Parkir storage smoke test"), ContentType: "text/plain" }));
    created = true;
    console.log("[PASS] Neon Object Storage: PUT private test object");
    const result = await s3.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
    const text = await result.Body?.transformToString();
    if (text !== "Jaga Parkir storage smoke test") throw new Error("Isi file hasil GET tidak sesuai");
    console.log("[PASS] Neon Object Storage: GET test object");
  } finally {
    if (created) {
      try { await s3.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key })); console.log("[PASS] Cleanup object test selesai"); }
      catch { console.error("[WARN] Cleanup gagal. Hapus manual key test di prefix smoke-tests/ (tidak ditampilkan). "); }
    }
    s3.destroy();
    await prisma.$disconnect();
  }
}
run().catch(() => { console.error("[FAIL] Neon smoke test. Periksa jaringan, bucket private, scopes read/write, credentials, dan endpoint. Detail sensitif tidak dicetak."); process.exitCode = 1; });
