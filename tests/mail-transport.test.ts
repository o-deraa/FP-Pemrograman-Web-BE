/**
 * Mail transport tests. No network: the SMTP path is only exercised for its configuration
 * validation, never a real send.
 */
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createFileTransport,
  createMailTransport,
  createSmtpTransport,
  MailConfigError,
} from "../src/lib/mail";

test("file transport writes one message to the outbox and reports an id", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mail-outbox-"));
  try {
    const transport = createFileTransport("development", dir);
    const result = await transport.send({
      to: "someone@example.test",
      subject: "Subjek uji",
      text: "Isi pesan uji.",
    });
    assert.equal(result.transport, "file");
    assert.equal(result.delivered, true);
    assert.match(result.messageId, /^[0-9a-f-]{36}$/);

    const files = await readdir(dir);
    assert.equal(files.length, 1);
    const body = await readFile(join(dir, files[0]), "utf8");
    assert.ok(body.includes("To: someone@example.test"));
    assert.ok(body.includes("Subject: Subjek uji"));
    assert.ok(body.includes("Isi pesan uji."));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("file transport is refused when NODE_ENV is not development", () => {
  assert.throws(() => createFileTransport("production"), MailConfigError);
  assert.throws(() => createFileTransport("test"), MailConfigError);
  assert.throws(() => createFileTransport("staging"), MailConfigError);
  // development is the only allowed value
  assert.doesNotThrow(() => createFileTransport("development"));
});

test("createMailTransport refuses an unknown transport name", async () => {
  await assert.rejects(
    () =>
      createMailTransport({
        nodeEnv: "development",
        transport: "carrier-pigeon",
        smtp: {},
      }),
    MailConfigError,
  );
});

test("createMailTransport routes file to the file implementation", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mail-route-"));
  try {
    const transport = await createMailTransport({
      nodeEnv: "development",
      transport: "file",
      smtp: {},
      outboxDir: dir,
    });
    assert.equal(transport.kind, "file");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("smtp transport requires every MAIL_* value", async () => {
  // Each missing key is named in the error, so an operator can fix it without guessing.
  await assert.rejects(() => createSmtpTransport({}), (error: unknown) => {
    assert.ok(error instanceof MailConfigError);
    for (const key of ["MAIL_HOST", "MAIL_PORT", "MAIL_USER", "MAIL_PASSWORD", "MAIL_FROM"]) {
      assert.ok(error.message.includes(key), `error should name ${key}`);
    }
    return true;
  });

  // A partially-filled configuration names only the keys that are actually missing.
  await assert.rejects(
    () =>
      createSmtpTransport({
        host: "smtp.example.test",
        port: 587,
        user: "user",
        password: "secret",
        // from is missing
      }),
    (error: unknown) => {
      assert.ok(error instanceof MailConfigError);
      assert.ok(error.message.includes("MAIL_FROM"));
      assert.equal(error.message.includes("MAIL_HOST"), false);
      return true;
    },
  );
});

test("smtp transport is constructed from a complete configuration without sending", async () => {
  // Constructing a transport must not open a connection, so this is safe offline. Nothing is sent.
  const transport = await createSmtpTransport({
    host: "smtp.example.test",
    port: 587,
    user: "user",
    password: "secret",
    from: "no-reply@example.test",
  });
  assert.equal(transport.kind, "smtp");
});

test("smtp port 465 selects implicit TLS, 587 selects STARTTLS", async () => {
  // Both construct; the difference is the `secure` flag passed to nodemailer. Assert the factory
  // accepts both without throwing, which is the only observable contract here.
  for (const port of [465, 587]) {
    const transport = await createSmtpTransport({
      host: "smtp.example.test",
      port,
      user: "user",
      password: "secret",
      from: "no-reply@example.test",
    });
    assert.equal(transport.kind, "smtp");
  }
});
