import { S3Client } from "@aws-sdk/client-s3";
import { requireStorageConfig } from "../config/env";

export function storageConfig() {
  return requireStorageConfig();
}

export function storage() {
  const c = storageConfig();
  return new S3Client({
    region: c.region, endpoint: c.endpoint, forcePathStyle: true,
    credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
  });
}
