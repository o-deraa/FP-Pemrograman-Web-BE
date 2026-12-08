import assert from "node:assert/strict";
import { before, test } from "node:test";
import sharp from "sharp";

/**
 * Offline unit tests for the evidence pipeline.
 *
 * Contract: no database access, no S3 network access, no filesystem writes.
 * Storage configuration is injected through process.env BEFORE the evidence
 * module is imported, so the tests are deterministic and work in CI where no
 * .env file exists. Signed URL generation is a local signing computation and
 * never contacts the network.
 */
process.env.STORAGE_S3_ENDPOINT = "https://br-test-branch-000000.storage.c-1.us-east-1.aws.neon.tech";
process.env.STORAGE_S3_REGION = "us-east-1";
process.env.STORAGE_S3_BUCKET = "test-evidence-bucket";
process.env.STORAGE_S3_ACCESS_KEY_ID = "nak_live_offline_unit_access_key";
process.env.STORAGE_S3_SECRET_ACCESS_KEY = "nsk_live_offline_unit_secret_key";

let evidence!: typeof import("../src/modules/reports/evidence.ts");
let ReportValidation!: typeof import("../src/modules/reports/errors.ts")["ReportValidation"];

before(async () => {
  evidence = await import("../src/modules/reports/evidence.ts");
  ({ ReportValidation } = await import("../src/modules/reports/errors.ts"));
});

/** A valid JPEG produced by sharp, optionally carrying EXIF metadata. */
async function jpegBuffer(withExif = false): Promise<Buffer> {
  const base = sharp({
    create: { width: 24, height: 24, channels: 3, background: { r: 12, g: 120, b: 200 } },
  }).jpeg();
  if (!withExif) return base.toBuffer();
  return base
    .withMetadata({ exif: { IFD0: { Copyright: "offline-unit-probe", Software: "sharp" } } })
    .toBuffer();
}

const pngBuffer = () =>
  sharp({ create: { width: 16, height: 16, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.5 } } })
    .png()
    .toBuffer();

const webpBuffer = () =>
  sharp({ create: { width: 16, height: 16, channels: 3, background: { r: 200, g: 30, b: 90 } } })
    .webp()
    .toBuffer();

test("evidence size constants match the documented limits", () => {
  assert.equal(evidence.MAX_IMAGE_BYTES, 10_485_760);
  assert.equal(evidence.MAX_TOTAL_REPORT_BYTES, 31_457_280);
});

test("detectImageSignature accepts real JPEG, PNG, and WebP content", async () => {
  assert.equal(evidence.detectImageSignature(await jpegBuffer()), "image/jpeg");
  assert.equal(evidence.detectImageSignature(await pngBuffer()), "image/png");
  assert.equal(evidence.detectImageSignature(await webpBuffer()), "image/webp");
});

test("detectImageSignature rejects GIF, truncated, and non-image content", () => {
  // GIF89a header, a valid image format that this endpoint does not accept.
  assert.equal(evidence.detectImageSignature(Buffer.from("474946383961", "hex")), null);
  // Shorter than the 12 byte minimum probe window.
  assert.equal(evidence.detectImageSignature(Buffer.from([0xff, 0xd8])), null);
  assert.equal(evidence.detectImageSignature(Buffer.alloc(0)), null);
  // Plain text.
  assert.equal(evidence.detectImageSignature(Buffer.from("this is not an image")), null);
});

test("detectImageSignature rejects RIFF containers that are not WebP", () => {
  const riffNotWebp = Buffer.concat([
    Buffer.from("RIFF"),
    Buffer.alloc(4, 0x00),
    Buffer.from("WAVE"),
  ]);
  assert.equal(evidence.detectImageSignature(riffNotWebp), null);
});

test("stripExifAndNormalize removes EXIF metadata from a JPEG", async () => {
  const input = await jpegBuffer(true);
  const inputMeta = await sharp(input).metadata();
  assert.ok(inputMeta.exif && inputMeta.exif.length > 0, "fixture must actually carry EXIF");

  const output = await evidence.stripExifAndNormalize(input, "image/jpeg");
  const outputMeta = await sharp(output.buffer).metadata();

  assert.equal(outputMeta.exif, undefined, "re-encoded output must not carry EXIF");
  assert.equal(outputMeta.format, "jpeg");
  assert.equal(output.mimeType, "image/jpeg");
  assert.equal(output.extension, "jpg");
});

test("stripExifAndNormalize preserves the declared format and extension", async () => {
  const cases = [
    { input: await jpegBuffer(), mime: "image/jpeg" as const, format: "jpeg", ext: "jpg" },
    { input: await pngBuffer(), mime: "image/png" as const, format: "png", ext: "png" },
    { input: await webpBuffer(), mime: "image/webp" as const, format: "webp", ext: "webp" },
  ];

  for (const item of cases) {
    const output = await evidence.stripExifAndNormalize(item.input, item.mime);
    const meta = await sharp(output.buffer).metadata();
    assert.equal(meta.format, item.format, `format for ${item.mime}`);
    assert.equal(output.mimeType, item.mime);
    assert.equal(output.extension, item.ext);
    assert.equal(meta.exif, undefined);
  }
});

test("stripExifAndNormalize re-encodes the pixels instead of copying the original bytes", async () => {
  // A JPEG that carries EXIF is strictly larger than its re-encoded form, which is
  // the observable proof that the metadata segment was dropped during re-encoding.
  const withExif = await jpegBuffer(true);
  const output = await evidence.stripExifAndNormalize(withExif, "image/jpeg");

  assert.ok(output.buffer.length < withExif.length, "re-encode must drop the EXIF segment");
  // A re-encode produces a fresh JPEG stream, still starting with the SOI marker.
  assert.equal(output.buffer[0], 0xff);
  assert.equal(output.buffer[1], 0xd8);
  // The stripped output differs byte for byte from the input.
  assert.ok(!output.buffer.equals(withExif));
});

test("stripExifAndNormalize rejects corrupt image content", async () => {
  const corrupt = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 0x11)]);
  // Magic bytes look like JPEG, so it must pass signature detection.
  assert.equal(evidence.detectImageSignature(corrupt), "image/jpeg");

  await assert.rejects(
    () => evidence.stripExifAndNormalize(corrupt, "image/jpeg"),
    (err: unknown) => err instanceof ReportValidation,
  );
});

test("signPrivateEvidenceUrl signs locally against the configured bucket and key", async () => {
  delete process.env.STORAGE_PRESIGNED_URL_TTL_SECONDS;
  const key = "reports/2026-12-08/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jpg";
  const signed = await evidence.signPrivateEvidenceUrl(key);
  const url = new URL(signed);

  assert.equal(url.protocol, "https:");
  assert.equal(url.hostname, "br-test-branch-000000.storage.c-1.us-east-1.aws.neon.tech");
  // Path style addressing: /<bucket>/<key>
  assert.equal(url.pathname, `/test-evidence-bucket/${key}`);
  assert.ok(url.searchParams.get("X-Amz-Signature"), "signature must be present");
  assert.equal(url.searchParams.get("X-Amz-Expires"), "300");
  assert.ok(url.searchParams.get("X-Amz-Credential"), "credential scope must be present");
  assert.ok(!signed.includes("nsk_live"), "the secret access key must never appear in the URL");
});

test("signPrivateEvidenceUrl honours STORAGE_PRESIGNED_URL_TTL_SECONDS", async () => {
  process.env.STORAGE_PRESIGNED_URL_TTL_SECONDS = "60";
  try {
    const signed = await evidence.signPrivateEvidenceUrl("reports/2026-12-08/ttl.jpg");
    assert.equal(new URL(signed).searchParams.get("X-Amz-Expires"), "60");
  } finally {
    delete process.env.STORAGE_PRESIGNED_URL_TTL_SECONDS;
  }
});

test("signPrivateEvidenceUrl falls back to 300 seconds on an invalid TTL value", async () => {
  process.env.STORAGE_PRESIGNED_URL_TTL_SECONDS = "not-a-number";
  try {
    const signed = await evidence.signPrivateEvidenceUrl("reports/2026-12-08/fallback.jpg");
    assert.equal(new URL(signed).searchParams.get("X-Amz-Expires"), "300");
  } finally {
    delete process.env.STORAGE_PRESIGNED_URL_TTL_SECONDS;
  }
});
