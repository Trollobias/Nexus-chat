import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import nodemailer from 'nodemailer';
import type { ChannelInboundInput } from '../store.ts';
import { secretsStore, type EmailSecret } from './secrets.ts';

export interface EmailPairParams {
  accountId: string;
  emailAddress: string;
  username?: string;
  password: string;
  imap_host: string;
  imap_port: number;
  imap_secure: boolean;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: boolean;
}

export async function pairAndVerifyEmail(params: EmailPairParams): Promise<{
  inbox_messages: number;
  uid_next: number;
}> {
  const user = (params.username || params.emailAddress).trim();
  const imapHost = params.imap_host.trim();
  const smtpHost = params.smtp_host.trim();

  if (!params.emailAddress.trim() || !params.password || !imapHost || !smtpHost) {
    throw new Error('Email address, password/app-password, IMAP host, and SMTP host are required.');
  }

  const client = new ImapFlow({
    host: imapHost,
    port: Number(params.imap_port) || 993,
    secure: Boolean(params.imap_secure),
    auth: { user, pass: params.password },
    logger: false,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
  });

  let inboxMessages = 0;
  let uidNext = 1;

  try {
    await client.connect();
    const mailbox = await client.mailboxOpen('INBOX', { readOnly: true });
    inboxMessages = mailbox.exists ?? 0;
    uidNext = mailbox.uidNext ?? 1;
  } finally {
    await client.logout().catch(() => {});
  }

  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: Number(params.smtp_port) || 465,
    secure: Boolean(params.smtp_secure),
    auth: { user, pass: params.password },
    connectionTimeout: 15_000,
  });

  await transporter.verify();

  const existing = secretsStore.get(params.accountId);
  const existingLastUid = existing?.kind === 'email' ? existing.last_uid : 0;

  secretsStore.set(params.accountId, {
    kind: 'email',
    imap_host: imapHost,
    imap_port: Number(params.imap_port) || 993,
    imap_secure: Boolean(params.imap_secure),
    smtp_host: smtpHost,
    smtp_port: Number(params.smtp_port) || 465,
    smtp_secure: Boolean(params.smtp_secure),
    username: user,
    password: params.password,
    from_address: params.emailAddress.trim(),
    last_uid: existingLastUid,
  });

  return { inbox_messages: inboxMessages, uid_next: uidNext };
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export async function syncEmailAccount(
  accountId: string,
  onInbound: (input: ChannelInboundInput) => void
): Promise<{ synced_count: number }> {
  const secret = secretsStore.get(accountId);
  if (!secret || secret.kind !== 'email') {
    throw new Error('Email account is not paired with IMAP credentials yet.');
  }

  const client = new ImapFlow({
    host: secret.imap_host,
    port: secret.imap_port,
    secure: secret.imap_secure,
    auth: { user: secret.username, pass: secret.password },
    logger: false,
    connectionTimeout: 15_000,
  });

  let syncedCount = 0;
  let maxUid = secret.last_uid;

  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const status = client.mailbox;
      const total = status && typeof status !== 'boolean' ? status.exists : 0;
      if (total > 0) {
        const range =
          secret.last_uid > 0
            ? `${secret.last_uid + 1}:*`
            : `${Math.max(1, total - 14)}:${total}`;

        for await (const msg of client.fetch(
          range,
          { uid: true, source: true },
          secret.last_uid > 0 ? { uid: true } : undefined
        )) {
          if (msg.uid <= secret.last_uid || !msg.source) continue;
          if (msg.uid > maxUid) maxUid = msg.uid;

          const parsed = await simpleParser(msg.source);
          const fromEntry = parsed.from?.value?.[0];
          const senderEmail = fromEntry?.address?.trim();
          if (!senderEmail) continue;

          // Skip messages sent by this account itself
          if (senderEmail.toLowerCase() === secret.from_address.toLowerCase()) {
            continue;
          }

          const body =
            parsed.text?.trim() ||
            (typeof parsed.html === 'string' ? stripHtmlToText(parsed.html) : '') ||
            '(Empty email body)';

          const firstAtt = parsed.attachments?.[0];
          onInbound({
            channel_type: 'email',
            channel_account_id: accountId,
            sender_endpoint: senderEmail,
            sender_display_name: fromEntry?.name?.trim() || senderEmail,
            subject: parsed.subject?.trim() || '(No subject)',
            body_text: body.slice(0, 6000),
            external_message_id: parsed.messageId || `imap-uid-${msg.uid}`,
            attachment: firstAtt
              ? {
                  filename: firstAtt.filename || 'attachment',
                  mime_type: firstAtt.contentType || 'application/octet-stream',
                  size_bytes: firstAtt.size || 0,
                }
              : null,
          });
          syncedCount += 1;
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }

  if (maxUid > secret.last_uid) {
    const updated: EmailSecret = { ...secret, last_uid: maxUid };
    secretsStore.set(accountId, updated);
  }

  return { synced_count: syncedCount };
}

export async function sendEmailViaAccount(
  accountId: string,
  toAddress: string,
  subject: string | null | undefined,
  bodyText: string
): Promise<{ external_id: string }> {
  const secret = secretsStore.get(accountId);
  if (!secret || secret.kind !== 'email') {
    throw new Error('Email account is not paired with SMTP credentials.');
  }

  const transporter = nodemailer.createTransport({
    host: secret.smtp_host,
    port: secret.smtp_port,
    secure: secret.smtp_secure,
    auth: { user: secret.username, pass: secret.password },
    connectionTimeout: 15_000,
  });

  const info = await transporter.sendMail({
    from: secret.from_address,
    to: toAddress,
    subject: subject?.trim() || 'Message from Nexus Chat',
    text: bodyText,
  });

  return { external_id: info.messageId || `smtp-${Date.now()}` };
}
