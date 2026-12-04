import "dotenv/config";
import { S3Client } from "@aws-sdk/client-s3";

export function storageConfig() {
  const endpoint = process.env.STORAGE_S3_ENDPOINT;
  const region = process.env.STORAGE_S3_REGION;
  const bucket = process.env.STORAGE_S3_BUCKET;
  const accessKeyId = process.env.STORAGE_S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.STORAGE_S3_SECRET_ACCESS_KEY;
  if (!endpoint || !region || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error("Lengkapi STORAGE_S3_* di backend/.env sesuai Neon Connect > Storage");
  }
  if (!endpoint.startsWith("https://")) throw new Error("STORAGE_S3_ENDPOINT harus HTTPS");
  return { endpoint, region, bucket, accessKeyId, secretAccessKey };
}

export function storage() {
  const c = storageConfig();
  return new S3Client({
    region: c.region, endpoint: c.endpoint, forcePathStyle: true,
    credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
  });
}
