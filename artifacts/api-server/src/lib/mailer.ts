import { db, emailLogTable } from '@workspace/db';
import nodemailer from 'nodemailer';
import { Resend } from 'resend';
import { env } from '../config/env';
import type { EmailContent } from '../emails/templates';
import { logger } from './logger';

export interface OutboxMessage {
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  sentAt: Date;
}

/** In-memory copy of every message when no mail transport is set (tests and local dev). */
const outbox: OutboxMessage[] = [];
export const getOutbox = (to?: string) =>
  to ? outbox.filter((m) => m.to.toLowerCase() === to.toLowerCase()) : [...outbox];

export const isMailConfigured = () =>
  env.gmailWebhookConfigured || Boolean(env.RESEND_API_KEY) || env.smtpConfigured;

function createSmtpTransporter() {
  if (!env.smtpConfigured) return null;
  return nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE ?? env.SMTP_PORT === 465,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    auth: {
      user: env.SMTP_USER!,
      pass: env.SMTP_PASS!,
    },
  });
}

const resend = env.RESEND_API_KEY ? new Resend(env.RESEND_API_KEY) : null;

export interface SendEmailOptions {
  /** Where replies go (e.g. the person who used the contact form). */
  replyTo?: string;
  userId?: string;
  templateKey?: string;
}

async function recordEmailLog(entry: {
  userId?: string;
  toEmail: string;
  templateKey?: string;
  subject: string;
  providerMessageId?: string;
  status: 'sent' | 'failed' | 'outbox';
  error?: string;
}) {
  try {
    await db.insert(emailLogTable).values({
      userId: entry.userId ?? null,
      toEmail: entry.toEmail,
      templateKey: entry.templateKey ?? null,
      subject: entry.subject,
      providerMessageId: entry.providerMessageId ?? null,
      status: entry.status,
      error: entry.error ?? null,
    });
  } catch (err) {
    logger.warn({ err, subject: entry.subject }, 'failed to record email_log entry');
  }
}

async function sendViaGmailWebhook(
  to: string,
  subject: string,
  html: string,
  text: string,
  options: SendEmailOptions,
): Promise<string | undefined> {
  const response = await fetch(env.GMAIL_WEBHOOK_URL!, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      secret: env.GMAIL_WEBHOOK_SECRET ?? '',
      to,
      subject,
      html,
      text,
      fromName: env.APP_NAME,
      ...(options.replyTo ? { replyTo: options.replyTo } : {}),
    }),
  });

  const rawText = await response.text();
  let parsed: { ok?: boolean; error?: string; id?: string } | null = null;
  try {
    parsed = JSON.parse(rawText) as { ok?: boolean; error?: string; id?: string };
  } catch {
    throw new Error(
      "Google Apps Script returned a non-JSON response. Make sure the Web App is deployed with 'Execute as: Me' and 'Who has access: Anyone'.",
    );
  }

  if (!response.ok || !parsed?.ok) {
    throw new Error(parsed?.error || `Google Apps Script rejected the request (HTTP ${response.status}).`);
  }
  return parsed.id;
}

export async function sendEmail(
  to: string,
  subject: string,
  content: EmailContent,
  options: SendEmailOptions = {},
): Promise<void> {
  const { html, text } = content;

  // Prefer HTTPS-based transports first because platforms like Render Free Tier block outbound SMTP ports.
  if (env.gmailWebhookConfigured) {
    try {
      const id = await sendViaGmailWebhook(to, subject, html, text, options);
      await recordEmailLog({
        userId: options.userId,
        toEmail: to,
        templateKey: options.templateKey,
        subject,
        providerMessageId: id,
        status: 'sent',
      });
      return;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await recordEmailLog({
        userId: options.userId,
        toEmail: to,
        templateKey: options.templateKey,
        subject,
        status: 'failed',
        error: message,
      });
      throw new Error(`Gmail webhook delivery failed: ${message}`);
    }
  }

  if (resend) {
    const { data, error } = await resend.emails.send({
      from: env.EMAIL_FROM,
      to,
      subject,
      html,
      text,
      ...(options.replyTo ? { replyTo: options.replyTo } : {}),
    });
    if (error) {
      await recordEmailLog({
        userId: options.userId,
        toEmail: to,
        templateKey: options.templateKey,
        subject,
        status: 'failed',
        error: error.message,
      });
      throw new Error(`E-mail provider rejected the message: ${error.message}`);
    }
    await recordEmailLog({
      userId: options.userId,
      toEmail: to,
      templateKey: options.templateKey,
      subject,
      providerMessageId: data?.id,
      status: 'sent',
    });
    return;
  }

  const smtpTransporter = createSmtpTransporter();
  if (smtpTransporter) {
    try {
      const info = await smtpTransporter.sendMail({
        from: env.EMAIL_FROM,
        to,
        subject,
        html,
        text,
        ...(options.replyTo ? { replyTo: options.replyTo } : {}),
      });
      await recordEmailLog({
        userId: options.userId,
        toEmail: to,
        templateKey: options.templateKey,
        subject,
        providerMessageId: info.messageId,
        status: 'sent',
      });
      return;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await recordEmailLog({
        userId: options.userId,
        toEmail: to,
        templateKey: options.templateKey,
        subject,
        status: 'failed',
        error: message,
      });
      throw new Error(`SMTP delivery failed: ${message}`);
    } finally {
      smtpTransporter.close();
    }
  }

  outbox.push({ to, subject, html, text, sentAt: new Date(), ...(options.replyTo ? { replyTo: options.replyTo } : {}) });
  await recordEmailLog({
    userId: options.userId,
    toEmail: to,
    templateKey: options.templateKey,
    subject,
    status: 'outbox',
  });
  // Log full message text only when explicitly enabled in dev/test; avoid leaking tokens in production logs.
  if (env.DEV_PRINT_EMAILS || !env.isProd) {
    logger.info(`\n[NO-MAIL-TRANSPORT] to=${to} subject="${subject}"\n${text}\n`);
  } else {
    logger.warn({ subject }, 'Email queued to memory outbox because no mail transport is configured');
  }
}

/**
 * Fire-and-forget: never await e-mail delivery inside auth flows, so response timing
 * does not reveal whether an account exists. Failures are logged without the recipient's content.
 */
export function sendEmailInBackground(
  to: string,
  subject: string,
  content: EmailContent,
  options: SendEmailOptions = {},
): void {
  void sendEmail(to, subject, content, options).catch((err: unknown) => {
    logger.error({ err, subject }, 'failed to send e-mail');
  });
}
