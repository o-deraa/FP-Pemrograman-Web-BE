import { DeleteObjectsCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import Busboy from "busboy";
import { randomUUID } from "node:crypto";
import type { Request } from "express";
import sharp from "sharp";
import { storage, storageConfig } from "../../lib/storage";
import { ReportPayloadTooLarge, ReportValidation } from "./errors";

export const MAX_IMAGE_BYTES = 10_485_760; // 10 MiB
export const MAX_TOTAL_REPORT_BYTES = 31_457_280; // 30 MiB

export type AllowedImageMime = "image/jpeg" | "image/png" | "image/webp";

export type ParsedMultipartFile = {
  fieldName: string;
  originalName: string;
  declaredMime: string;
  detectedMime: AllowedImageMime;
  buffer: Buffer;
};

export type ParsedMultipartResult = {
  fields: Record<string, string>;
  files: ParsedMultipartFile[];
};

export function detectImageSignature(buf: Buffer): AllowedImageMime | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png";
  }
  // WebP: "RIFF" + 4 bytes + "WEBP"
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export function parseMultipartImages(
  req: Request,
  options: {
    allowedFileFields: readonly string[];
    maxFiles: number;
    maxTotalBytes: number;
  },
): Promise<ParsedMultipartResult> {
  return new Promise((resolve, reject) => {
    const contentType = req.headers["content-type"] ?? "";
    if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
      reject(new ReportValidation("Content-Type wajib berupa multipart/form-data."));
      return;
    }

    const fields: Record<string, string> = {};
    const files: ParsedMultipartFile[] = [];
    let totalFileBytes = 0;
    let settled = false;

    const failWith = (err: Error) => {
      if (settled) return;
      settled = true;
      req.unpipe(busboy);
      req.resume();
      reject(err);
    };

    const busboy = Busboy({
      headers: req.headers,
      limits: {
        files: options.maxFiles + 1,
        fileSize: MAX_IMAGE_BYTES + 1,
        fields: 30,
        fieldSize: 16_384,
      },
    });

    busboy.on("field", (name, val) => {
      if (name in fields) {
        failWith(new ReportValidation(`Field "${name}" tidak boleh dikirim berulang.`));
        return;
      }
      fields[name] = val;
    });

    busboy.on("file", (fieldName, stream, info) => {
      if (!options.allowedFileFields.includes(fieldName)) {
        stream.resume();
        failWith(new ReportValidation(`Field berkas "${fieldName}" tidak diizinkan.`));
        return;
      }
      if (files.length >= options.maxFiles) {
        stream.resume();
        failWith(new ReportValidation(`Jumlah maksimal berkas adalah ${options.maxFiles}.`));
        return;
      }

      const chunks: Buffer[] = [];
      let fileBytes = 0;

      stream.on("data", (chunk: Buffer) => {
        fileBytes += chunk.length;
        totalFileBytes += chunk.length;
        if (fileBytes > MAX_IMAGE_BYTES || totalFileBytes > options.maxTotalBytes) {
          stream.resume();
          failWith(new ReportPayloadTooLarge());
          return;
        }
        chunks.push(chunk);
      });

      stream.on("limit", () => {
        failWith(new ReportPayloadTooLarge());
      });

      stream.on("end", () => {
        if (settled) return;
        const buffer = Buffer.concat(chunks);
        if (buffer.length === 0) {
          failWith(new ReportValidation("Berkas foto tidak boleh kosong."));
          return;
        }
        const detectedMime = detectImageSignature(buffer);
        if (!detectedMime) {
          failWith(new ReportValidation("Format foto harus JPEG, PNG, atau WebP yang valid."));
          return;
        }
        files.push({
          fieldName,
          originalName: info.filename || "evidence",
          declaredMime: info.mimeType,
          detectedMime,
          buffer,
        });
      });

      stream.on("error", (err) => failWith(err));
    });

    busboy.on("finish", () => {
      if (settled) return;
      settled = true;
      resolve({ fields, files });
    });

    busboy.on("error", (err: Error) => failWith(err));
    req.pipe(busboy);
  });
}

/**
 * Menghapus seluruh metadata EXIF/GPS sensitif menggunakan Sharp dengan batas pixel aman.
 */
export async function stripExifAndNormalize(
  input: Buffer,
  mime: AllowedImageMime,
): Promise<{ buffer: Buffer; mimeType: AllowedImageMime; extension: string }> {
  try {
    const pipeline = sharp(input, { limitInputPixels: 40_000_000 }).rotate();
    if (mime === "image/jpeg") {
      const buffer = await pipeline.jpeg({ quality: 88 }).toBuffer();
      return { buffer, mimeType: "image/jpeg", extension: "jpg" };
    }
    if (mime === "image/png") {
      const buffer = await pipeline.png({ compressionLevel: 6 }).toBuffer();
      return { buffer, mimeType: "image/png", extension: "png" };
    }
    const buffer = await pipeline.webp({ quality: 88 }).toBuffer();
    return { buffer, mimeType: "image/webp", extension: "webp" };
  } catch {
    throw new ReportValidation("Berkas gambar rusak atau melebihi batas dimensi pemrosesan.");
  }
}

export async function uploadPrivateEvidence(
  prefix: "reports" | "enforcement",
  cleaned: { buffer: Buffer; mimeType: AllowedImageMime; extension: string },
): Promise<{ storageKey: string; mimeType: AllowedImageMime; sizeBytes: number }> {
  const cfg = storageConfig();
  const storageKey = `${prefix}/${new Date().toISOString().slice(0, 10)}/${randomUUID()}.${cleaned.extension}`;

  await storage().send(
    new PutObjectCommand({
      Bucket: cfg.bucket,
      Key: storageKey,
      Body: cleaned.buffer,
      ContentType: cleaned.mimeType,
    }),
  );

  return {
    storageKey,
    mimeType: cleaned.mimeType,
    sizeBytes: cleaned.buffer.length,
  };
}

/**
 * Compensating delete: menghapus objek baru di Object Storage jika transaksi DB gagal.
 */
export async function compensateDeleteObjects(storageKeys: string[]): Promise<void> {
  if (storageKeys.length === 0) return;
  try {
    const cfg = storageConfig();
    await storage().send(
      new DeleteObjectsCommand({
        Bucket: cfg.bucket,
        Delete: {
          Objects: storageKeys.map((Key) => ({ Key })),
          Quiet: true,
        },
      }),
    );
  } catch {
    // Best-effort cleanup agar tidak menimpa error transaksi asli.
  }
}

export async function signPrivateEvidenceUrl(storageKey: string): Promise<string> {
  const cfg = storageConfig();
  const ttlSeconds = Number(process.env.STORAGE_PRESIGNED_URL_TTL_SECONDS) || 300;
  return getSignedUrl(
    storage(),
    new GetObjectCommand({
      Bucket: cfg.bucket,
      Key: storageKey,
    }),
    { expiresIn: ttlSeconds },
  );
}