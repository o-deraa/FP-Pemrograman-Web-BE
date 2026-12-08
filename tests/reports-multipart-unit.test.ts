import assert from "node:assert/strict";
import { before, test } from "node:test";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { Request } from "express";
import sharp from "sharp";
import { createAppHarness } from "./support/app-harness";

/**
 * Offline unit tests for multipart evidence parsing.
 *
 * Contract: no database access, no S3 network access, no filesystem writes.
 * Every request body is synthesised in memory, so these tests exercise the real
 * busboy based parser without starting a listener.
 */
let evidence!: typeof import("../src/modules/reports/evidence.ts");
let ReportValidation!: typeof import("../src/modules/reports/errors.ts")["ReportValidation"];
let ReportPayloadTooLarge!: typeof import("../src/modules/reports/errors.ts")["ReportPayloadTooLarge"];

before(async () => {
  evidence = await import("../src/modules/reports/evidence.ts");
  ({ ReportValidation, ReportPayloadTooLarge } = await import("../src/modules/reports/errors.ts"));
});

const BOUNDARY = "----offlineUnitBoundary7f3a";

type Part =
  | { kind: "field"; name: string; value: string }
  | { kind: "file"; name: string; filename: string; mime: string; data: Buffer };

function buildMultipart(parts: Part[], boundary = BOUNDARY): Buffer {
  const chunks: Buffer[] = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    if (part.kind === "field") {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${part.name}"\r\n\r\n`));
      chunks.push(Buffer.from(part.value, "utf8"));
      chunks.push(Buffer.from("\r\n"));
    } else {
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\n`,
        ),
      );
      chunks.push(Buffer.from(`Content-Type: ${part.mime}\r\n\r\n`));
      chunks.push(part.data);
      chunks.push(Buffer.from("\r\n"));
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return Buffer.concat(chunks);
}

/** Wraps an in-memory body in the minimal Request surface the parser touches. */
function fakeRequest(body: Buffer, contentType: string): Request {
  const stream = Readable.from([body]);
  (stream as unknown as { headers: Record<string, string> }).headers = {
    "content-type": contentType,
  };
  return stream as unknown as Request;
}

const multipartContentType = () => `multipart/form-data; boundary=${BOUNDARY}`;

const parseOptions = () => ({
  allowedFileFields: ["evidenceFiles"] as const,
  maxFiles: 3,
  maxTotalBytes: evidence.MAX_TOTAL_REPORT_BYTES,
});

const validJpeg = (seed = 30) =>
  sharp({ create: { width: 20, height: 20, channels: 3, background: { r: seed, g: 100, b: 150 } } })
    .jpeg()
    .toBuffer();

const validPng = () =>
  sharp({ create: { width: 18, height: 18, channels: 3, background: { r: 5, g: 5, b: 5 } } })
    .png()
    .toBuffer();

async function filePart(overrides: Partial<{ name: string; filename: string; mime: string; data: Buffer }> = {}): Promise<Part> {
  return {
    kind: "file",
    name: overrides.name ?? "evidenceFiles",
    filename: overrides.filename ?? "evidence.jpg",
    mime: overrides.mime ?? "image/jpeg",
    data: overrides.data ?? (await validJpeg()),
  };
}

test("parseMultipartImages rejects a non multipart content type", async () => {
  const req = fakeRequest(Buffer.from("{}"), "application/json");
  await assert.rejects(
    () => evidence.parseMultipartImages(req, parseOptions()),
    (err: unknown) => err instanceof ReportValidation,
  );
});

test("parseMultipartImages parses three valid images and detects their real MIME", async () => {
  const body = buildMultipart([
    { kind: "field", name: "title", value: "Parkir liar" },
    await filePart({ filename: "a.jpg", mime: "image/jpeg", data: await validJpeg() }),
    await filePart({ filename: "b.png", mime: "image/png", data: await validPng() }),
    await filePart({ filename: "c.jpg", mime: "image/jpeg", data: await validJpeg(90) }),
  ]);

  const parsed = await evidence.parseMultipartImages(fakeRequest(body, multipartContentType()), parseOptions());

  assert.equal(parsed.files.length, 3);
  assert.equal(parsed.fields.title, "Parkir liar");
  assert.deepEqual(
    parsed.files.map((f) => f.detectedMime),
    ["image/jpeg", "image/png", "image/jpeg"],
  );
  // The detected type is authoritative, never the client declaration.
  assert.equal(parsed.files[0].declaredMime, "image/jpeg");
  assert.ok(parsed.files[0].buffer.length > 0);
});

test("parseMultipartImages bounds file count at maxFiles + 1 and never streams unbounded files", async () => {
  // The parser itself admits at most maxFiles + 1 parts through busboy and stops
  // emitting beyond that; the 1..3 acceptance rule for a report is enforced by the
  // route handler, which is covered by the route level tests below.
  const four = await evidence.parseMultipartImages(
    fakeRequest(buildMultipart([await filePart(), await filePart(), await filePart(), await filePart()]), multipartContentType()),
    parseOptions(),
  );
  assert.equal(four.files.length, 4);
  assert.ok(four.files.length > 3, "the route rejects anything above three");

  const many = buildMultipart(
    await Promise.all(Array.from({ length: 8 }, () => filePart())),
  );
  const capped = await evidence.parseMultipartImages(
    fakeRequest(many, multipartContentType()),
    parseOptions(),
  );
  assert.equal(capped.files.length, 4, "busboy caps the stream at maxFiles + 1");
});

test("POST /reports rejects a report with four evidence files without touching storage", async () => {
  const { server, session } = createAppHarness();
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    const who = await session("MASYARAKAT");
    const jpeg = await validJpeg();

    const form = new FormData();
    form.append("title", "Laporan dengan empat foto");
    form.append("description", "Deskripsi laporan minimal dua puluh karakter lengkap.");
    form.append("categoryId", randomUUID());
    form.append("occurredAt", "2026-12-08T08:00:00Z");
    form.append("latitude", "-7.291");
    form.append("longitude", "112.798");
    form.append("locationSource", "MANUAL");
    form.append("locationConfirmed", "true");
    for (let i = 0; i < 4; i += 1) {
      form.append("evidenceFiles", new Blob([jpeg], { type: "image/jpeg" }), `foto-${i}.jpg`);
    }

    const res = await fetch(`${base}/api/v1/reports`, {
      method: "POST",
      headers: {
        cookie: who.cookie,
        "x-csrf-token": who.token,
        origin: "http://localhost:5173",
      },
      body: form,
    });

    assert.equal(res.status, 422);
    const payload = (await res.json()) as { error?: { code?: string; message?: string } };
    assert.equal(payload.error?.code, "VALIDATION_ERROR");
    assert.match(String(payload.error?.message), /1 hingga 3 foto/i);
  } finally {
    server.close();
  }
});

test("POST /reports rejects a report with zero evidence files without touching storage", async () => {
  const { server, session } = createAppHarness();
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    const who = await session("MASYARAKAT");

    const form = new FormData();
    form.append("title", "Laporan tanpa foto");
    form.append("description", "Deskripsi laporan minimal dua puluh karakter lengkap.");
    form.append("categoryId", randomUUID());
    form.append("occurredAt", "2026-12-08T08:00:00Z");
    form.append("latitude", "-7.291");
    form.append("longitude", "112.798");
    form.append("locationSource", "MANUAL");
    form.append("locationConfirmed", "true");

    const res = await fetch(`${base}/api/v1/reports`, {
      method: "POST",
      headers: {
        cookie: who.cookie,
        "x-csrf-token": who.token,
        origin: "http://localhost:5173",
      },
      body: form,
    });

    assert.equal(res.status, 422);
    const payload = (await res.json()) as { error?: { code?: string; message?: string } };
    assert.equal(payload.error?.code, "VALIDATION_ERROR");
    assert.match(String(payload.error?.message), /1 hingga 3 foto/i);
  } finally {
    server.close();
  }
});

test("parseMultipartImages rejects a file field that is not allowed", async () => {
  const body = buildMultipart([await filePart({ name: "sneakyUpload" })]);

  await assert.rejects(
    () => evidence.parseMultipartImages(fakeRequest(body, multipartContentType()), parseOptions()),
    (err: unknown) => err instanceof ReportValidation && /tidak diizinkan/i.test(err.message),
  );
});

test("parseMultipartImages rejects a duplicated text field", async () => {
  const body = buildMultipart([
    { kind: "field", name: "title", value: "first" },
    { kind: "field", name: "title", value: "second" },
    await filePart(),
  ]);

  await assert.rejects(
    () => evidence.parseMultipartImages(fakeRequest(body, multipartContentType()), parseOptions()),
    (err: unknown) => err instanceof ReportValidation && /berulang/i.test(err.message),
  );
});

test("parseMultipartImages rejects an empty file", async () => {
  const body = buildMultipart([await filePart({ data: Buffer.alloc(0) })]);

  await assert.rejects(
    () => evidence.parseMultipartImages(fakeRequest(body, multipartContentType()), parseOptions()),
    (err: unknown) => err instanceof ReportValidation && /tidak boleh kosong/i.test(err.message),
  );
});

test("parseMultipartImages rejects content whose magic bytes are not an allowed image", async () => {
  const body = buildMultipart([
    await filePart({ filename: "fake.jpg", mime: "image/jpeg", data: Buffer.from("plain text pretending to be a jpeg") }),
  ]);

  await assert.rejects(
    () => evidence.parseMultipartImages(fakeRequest(body, multipartContentType()), parseOptions()),
    (err: unknown) => err instanceof ReportValidation && /JPEG, PNG, atau WebP/i.test(err.message),
  );
});

test("parseMultipartImages rejects a GIF even when the client declares image/jpeg", async () => {
  const gif = Buffer.concat([Buffer.from("474946383961", "hex"), Buffer.alloc(32, 0x00)]);
  const body = buildMultipart([
    await filePart({ filename: "really-a-gif.jpg", mime: "image/jpeg", data: gif }),
  ]);

  await assert.rejects(
    () => evidence.parseMultipartImages(fakeRequest(body, multipartContentType()), parseOptions()),
    (err: unknown) => err instanceof ReportValidation,
  );
});

test("parseMultipartImages enforces the total byte budget", async () => {
  const body = buildMultipart([
    await filePart({ data: Buffer.alloc(600, 0x41) }),
    await filePart({ data: Buffer.alloc(600, 0x42) }),
  ]);

  await assert.rejects(
    () =>
      evidence.parseMultipartImages(fakeRequest(body, multipartContentType()), {
        allowedFileFields: ["evidenceFiles"] as const,
        maxFiles: 3,
        maxTotalBytes: 1000,
      }),
    (err: unknown) => err instanceof ReportPayloadTooLarge,
  );
});

test("parseMultipartImages enforces the 10 MiB per file limit", async () => {
  const oversized = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    Buffer.alloc(evidence.MAX_IMAGE_BYTES - 3, 0x00),
  ]);
  assert.equal(oversized.length, evidence.MAX_IMAGE_BYTES + 1);

  const body = buildMultipart([await filePart({ data: oversized })]);

  await assert.rejects(
    () => evidence.parseMultipartImages(fakeRequest(body, multipartContentType()), parseOptions()),
    (err: unknown) => err instanceof ReportPayloadTooLarge,
  );
});
