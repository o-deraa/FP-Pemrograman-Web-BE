import { mkdir, appendFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { ENV } from "../config/env";

/**
 * Mail transport abstraction. One interface, one implementation per transport, chosen by the
 * `MAIL_TRANSPORT` env var. Nothing in this module ever logs the recipient address, the message
 * body, or a reset token; callers only ever see a message id and an outcome.
 */
export type MailMessage = {
  to: string;
  subject: string;
  text: string;
};

export type MailResult = {
  /** Opaque id for correlating a send with its log line. Never derived from the recipient. */
  messageId: string;
  transport: "file" | "smtp";
  delivered: boolean;
};

export interface MailTransport {
  readonly kind: "file" | "smtp";
  send(message: MailMessage): Promise<MailResult>;
}

/** Raised when a transport cannot be constructed from the current configuration. */
export class MailConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MailConfigError";
  }
}

const OUTBOX_DIR = ".mail-outbox";

/**
 * Development-only transport. Writes one file per message into a gitignored directory so a reset
 * link can be picked up by hand without a mail server. Refused outside development: writing reset
 * links to local disk in production would be a credential leak.
 */
export function createFileTransport(nodeEnv: string, outboxDir = OUTBOX_DIR): MailTransport {
  if (nodeEnv !== "development") {
    throw new MailConfigError(
      'MAIL_TRANSPORT="file" hanya diizinkan saat NODE_ENV=development. Gunakan MAIL_TRANSPORT=smtp pada production.',
    );
  }
  return {
    kind: "file",
    async send(message) {
      const messageId = randomUUID();
      const safeName = `${new Date().toISOString().replace(/[:.]/g, "-")}-${messageId}.eml`;
      await mkdir(outboxDir, { recursive: true });
      // The recipient is stored, because a developer needs to know who the link is for. The file
      // stays on the local dev machine and the directory is gitignored.
      const body = [
        `To: ${message.to}`,
        `Subject: ${message.subject}`,
        `X-Message-Id: ${messageId}`,
        "",
        message.text,
        "",
      ].join("\n");
      await appendFile(join(outboxDir, safeName), body, "utf8");
      return { messageId, transport: "file", delivered: true };
    },
  };
}

/**
 * SMTP transport. Requires every MAIL_* value; `config/env.ts` already validates them at startup,
 * and this function re-checks because it can also be called directly by tests.
 */
export async function createSmtpTransport(settings: {
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  from?: string;
}): Promise<MailTransport> {
  const missing = (["host", "port", "user", "password", "from"] as const).filter(
    (key) => settings[key] === undefined || settings[key] === "",
  );
  if (missing.length > 0) {
    throw new MailConfigError(
      `MAIL_TRANSPORT=smtp membutuhkan konfigurasi berikut: ${missing.map((k) => `MAIL_${k.toUpperCase()}`).join(", ")}`,
    );
  }
  const nodemailer = await import("nodemailer");
  const transport = nodemailer.default.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.port === 465,
    auth: { user: settings.user, pass: settings.password },
  });
  return {
    kind: "smtp",
    async send(message) {
      const info = await transport.sendMail({
        from: settings.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
      });
      return { messageId: String(info.messageId ?? randomUUID()), transport: "smtp", delivered: true };
    },
  };
}

/**
 * Builds the transport named by `MAIL_TRANSPORT`. Async only because the SMTP implementation
 * lazily imports nodemailer, so a deployment with `MAIL_TRANSPORT=file` never loads it.
 */
export async function createMailTransport(env: {
  nodeEnv: string;
  transport: string;
  smtp: { host?: string; port?: number; user?: string; password?: string; from?: string };
  outboxDir?: string;
}): Promise<MailTransport> {
  if (env.transport === "file") return createFileTransport(env.nodeEnv, env.outboxDir);
  if (env.transport === "smtp") return createSmtpTransport(env.smtp);
  throw new MailConfigError(`MAIL_TRANSPORT tidak dikenal: "${env.transport}". Gunakan "file" atau "smtp".`);
}

/**
 * Default transport for the running process, resolved once. `mailTransport()` throws if the
 * configuration is invalid, which is what makes a bad MAIL_* setup fail at first use rather than
 * silently dropping reset links.
 */
let cached: Promise<MailTransport> | null = null;

export function mailTransport(): Promise<MailTransport> {
  if (!cached) {
    cached = createMailTransport({
      nodeEnv: ENV.nodeEnv,
      transport: ENV.mail.transport,
      smtp: ENV.mail.smtp,
    });
  }
  return cached;
}

/** Test seam: drop the memoised transport so a suite can inject its own. */
export function resetMailTransportCache(): void {
  cached = null;
}
