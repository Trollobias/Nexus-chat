import fs from 'node:fs';
import path from 'node:path';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  isJidGroup,
  jidNormalizedUser,
  useMultiFileAuthState,
  type WASocket,
  type WAMessage,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import type { ChannelInboundInput } from '../store.ts';
import { secretsStore } from './secrets.ts';

const WA_AUTH_ROOT = path.resolve(process.cwd(), 'data', 'wa-auth');
const groupTitleCache = new Map<string, string>();
const activeSockets = new Map<string, WASocket>();
const manualDisconnects = new Set<string>();

function sanitizeAccountId(accountId: string): string {
  const cleaned = accountId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned) {
    throw new Error('Invalid WhatsApp account identifier');
  }
  return cleaned;
}

export function resolveAuthDir(accountId: string): string {
  const safeId = sanitizeAccountId(accountId);
  const resolved = path.resolve(WA_AUTH_ROOT, safeId);
  if (resolved !== WA_AUTH_ROOT && !resolved.startsWith(`${WA_AUTH_ROOT}${path.sep}`)) {
    throw new Error('Disallowed WhatsApp auth directory path');
  }
  return resolved;
}

function formatPhoneFromJid(jid: string | undefined): string {
  if (!jid) return 'whatsapp-device';
  const normalized = jidNormalizedUser(jid);
  const local = normalized.split('@')[0]?.split(':')[0] ?? '';
  const digits = local.replace(/\D/g, '');
  return digits ? `+${digits}` : normalized;
}

function formatPairingCodeDisplay(rawCode: string): string {
  const clean = rawCode.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean;
}

function extractMessageContent(msg: WAMessage): {
  text: string;
  attachment: { filename: string; mime_type: string; size_bytes: number } | null;
} {
  const m = msg.message;
  if (!m) return { text: '', attachment: null };

  const text =
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    m.documentWithCaptionMessage?.message?.documentMessage?.caption ||
    '';

  if (m.imageMessage) {
    return {
      text: text || '[Image]',
      attachment: {
        filename: `whatsapp-image-${msg.key.id || Date.now()}.jpg`,
        mime_type: m.imageMessage.mimetype || 'image/jpeg',
        size_bytes: Number(m.imageMessage.fileLength ?? 0) || 128000,
      },
    };
  }
  if (m.videoMessage) {
    return {
      text: text || '[Video]',
      attachment: {
        filename: `whatsapp-video-${msg.key.id || Date.now()}.mp4`,
        mime_type: m.videoMessage.mimetype || 'video/mp4',
        size_bytes: Number(m.videoMessage.fileLength ?? 0) || 512000,
      },
    };
  }
  if (m.audioMessage) {
    return {
      text: text || '[Voice Note / Audio]',
      attachment: {
        filename: `whatsapp-audio-${msg.key.id || Date.now()}.ogg`,
        mime_type: m.audioMessage.mimetype || 'audio/ogg',
        size_bytes: Number(m.audioMessage.fileLength ?? 0) || 48000,
      },
    };
  }
  const doc =
    m.documentMessage || m.documentWithCaptionMessage?.message?.documentMessage;
  if (doc) {
    return {
      text: text || `[Document: ${doc.fileName || 'attachment'}]`,
      attachment: {
        filename: doc.fileName || `whatsapp-doc-${msg.key.id || Date.now()}`,
        mime_type: doc.mimetype || 'application/octet-stream',
        size_bytes: Number(doc.fileLength ?? 0) || 64000,
      },
    };
  }

  return { text: text.trim(), attachment: null };
}

async function processIncomingWAMessage(
  accountId: string,
  sock: WASocket,
  msg: WAMessage,
  onInbound: (input: ChannelInboundInput) => void
): Promise<void> {
  if (!msg.message || msg.key.fromMe) return;
  const remoteJid = msg.key.remoteJid;
  if (
    !remoteJid ||
    remoteJid === 'status@broadcast' ||
    remoteJid.endsWith('@broadcast') ||
    remoteJid.endsWith('@newsletter')
  ) {
    return;
  }

  const { text, attachment } = extractMessageContent(msg);
  if (!text && !attachment) return;

  const isGroup = Boolean(isJidGroup(remoteJid));
  const senderJid = isGroup
    ? msg.key.participant || msg.participant || remoteJid
    : remoteJid;
  const senderEndpoint = formatPhoneFromJid(senderJid);
  const senderDisplayName = msg.pushName?.trim() || senderEndpoint;

  let groupName: string | undefined;
  if (isGroup) {
    groupName = groupTitleCache.get(remoteJid);
    if (!groupName) {
      try {
        const meta = await sock.groupMetadata(remoteJid);
        if (meta?.subject) {
          groupName = meta.subject;
          groupTitleCache.set(remoteJid, meta.subject);
        }
      } catch {
        // Group metadata unavailable transiently
      }
    }
  }

  onInbound({
    channel_type: 'whatsapp',
    channel_account_id: accountId,
    sender_endpoint: senderEndpoint,
    sender_display_name: senderDisplayName,
    group_jid: isGroup ? remoteJid : undefined,
    group_name: groupName,
    body_text: text,
    external_message_id: msg.key.id ? `wa-${msg.key.id}` : undefined,
    attachment,
  });
}

function recipientToWhatsAppJid(recipient: string): string {
  const trimmed = recipient.trim();
  if (trimmed.endsWith('@g.us') || trimmed.endsWith('@s.whatsapp.net') || trimmed.endsWith('@lid')) {
    return trimmed;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) {
    throw new Error(`Invalid WhatsApp recipient endpoint: "${recipient}"`);
  }
  return `${digits}@s.whatsapp.net`;
}

export async function disconnectWhatsApp(
  accountId: string,
  wipeAuth = false
): Promise<void> {
  manualDisconnects.add(accountId);
  const existing = activeSockets.get(accountId);
  if (existing) {
    try {
      existing.ev.removeAllListeners('connection.update');
      existing.ev.removeAllListeners('creds.update');
      existing.ev.removeAllListeners('messages.upsert');
      existing.end(undefined);
    } catch {
      // Ignore socket close noise
    }
    activeSockets.delete(accountId);
  }
  if (wipeAuth) {
    const authDir = resolveAuthDir(accountId);
    if (fs.existsSync(authDir)) {
      fs.rmSync(authDir, { recursive: true, force: true });
    }
  }
}

function cleanWhatsAppPhoneNumber(raw: string): string {
  let s = raw.trim().replace(/[\s\-().]/g, '');
  if (s.startsWith('+')) {
    s = s.slice(1);
  } else if (s.startsWith('00')) {
    s = s.slice(2);
  }
  const digits = s.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) {
    throw new Error(
      'Enter your full WhatsApp phone number including country code (e.g. +41795550142 or +491701234567).'
    );
  }
  return digits;
}

interface SocketCallbacks {
  onQr?: (qrString: string) => void;
  onConnected?: (phoneNumber: string) => void;
  onError?: (message: string) => void;
  onInbound: (input: ChannelInboundInput) => void;
}

async function createBaileysSocket(
  accountId: string,
  callbacks: SocketCallbacks,
  reconnectAttempt = 0
): Promise<WASocket> {
  manualDisconnects.delete(accountId);
  const existing = activeSockets.get(accountId);
  if (existing) {
    try {
      existing.end(undefined);
    } catch {
      // ignore
    }
    activeSockets.delete(accountId);
  }

  const authDir = resolveAuthDir(accountId);
  fs.mkdirSync(authDir, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  const { version } = await fetchLatestBaileysVersion().catch(() => ({
    version: [2, 3000, 1056491763] as [number, number, number],
  }));

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'warn' }),
    // Canonical desktop Chrome browser recognized and trusted by WhatsApp Web servers
    browser: Browsers.ubuntu('Chrome'),
    printQRInTerminal: false,
    syncFullHistory: false,
    markOnlineOnConnect: false,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000,
    keepAliveIntervalMs: 25000,
  });

  activeSockets.set(accountId, sock);

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify' && type !== 'append') return;
    for (const msg of messages) {
      await processIncomingWAMessage(accountId, sock, msg, callbacks.onInbound).catch(
        () => {}
      );
    }
  });

  sock.ev.on('messaging-history.set', async ({ messages }) => {
    const recent = messages.slice(-15);
    for (const msg of recent) {
      await processIncomingWAMessage(accountId, sock, msg, callbacks.onInbound).catch(
        () => {}
      );
    }
  });

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      callbacks.onQr?.(qr);
    }

    if (connection === 'open') {
      const phone = formatPhoneFromJid(sock.user?.id || state.creds.me?.id);
      secretsStore.set(accountId, {
        kind: 'whatsapp',
        mode: 'baileys',
        auth_dir: authDir,
        phone_number: phone,
      });
      callbacks.onConnected?.(phone);
      return;
    }

    if (connection === 'close') {
      if (manualDisconnects.has(accountId)) {
        return;
      }

      const statusCode = (
        lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
      )?.output?.statusCode;

      // Only wipe session and abort if user explicitly unlinked/logged out from mobile (status 401)
      if (statusCode === DisconnectReason.loggedOut) {
        activeSockets.delete(accountId);
        secretsStore.delete(accountId);
        if (fs.existsSync(authDir)) {
          fs.rmSync(authDir, { recursive: true, force: true });
        }
        callbacks.onError?.('WhatsApp session was unlinked or logged out on your phone. Please pair again.');
        return;
      }

      // In all other disconnect cases (restartRequired 515, connectionClosed 428, connectionLost 408, etc.),
      // WhatsApp requires a socket restart right after initial pairing or stream adjustment.
      // We must reconnect automatically so the pairing handshake completes!
      const maxRetries = 8;
      if (reconnectAttempt < maxRetries) {
        const delay = Math.min(800 * Math.pow(1.3, reconnectAttempt), 4000);
        setTimeout(() => {
          if (!manualDisconnects.has(accountId)) {
            void createBaileysSocket(accountId, callbacks, reconnectAttempt + 1).catch(
              (err) => {
                if (reconnectAttempt + 1 >= maxRetries) {
                  callbacks.onError?.(
                    err instanceof Error ? err.message : 'WhatsApp reconnect failed'
                  );
                }
              }
            );
          }
        }, delay);
        return;
      }

      activeSockets.delete(accountId);
      const errMsg =
        lastDisconnect?.error instanceof Error
          ? lastDisconnect.error.message
          : 'WhatsApp connection closed. Please try scanning or requesting a code again.';
      callbacks.onError?.(errMsg);
    }
  });

  return sock;
}

export async function startWhatsAppQrPairing(params: {
  accountId: string;
  onQr: (qrPayload: string) => void;
  onConnected: (phoneNumber: string) => void;
  onError: (message: string) => void;
  onInbound: (input: ChannelInboundInput) => void;
}): Promise<{ qr_payload: string }> {
  // Fresh pairing session
  await disconnectWhatsApp(params.accountId, true);

  let resolvedFirstQr = false;
  let resolveQr: ((qr: string) => void) | null = null;
  let rejectQr: ((err: Error) => void) | null = null;

  const firstQrPromise = new Promise<string>((resolve, reject) => {
    resolveQr = resolve;
    rejectQr = reject;
  });

  await createBaileysSocket(params.accountId, {
    onQr: (qr) => {
      params.onQr(qr);
      if (!resolvedFirstQr && resolveQr) {
        resolvedFirstQr = true;
        resolveQr(qr);
        resolveQr = null;
        rejectQr = null;
      }
    },
    onConnected: params.onConnected,
    onError: (msg) => {
      if (!resolvedFirstQr && rejectQr) {
        resolvedFirstQr = true;
        rejectQr(new Error(msg));
        resolveQr = null;
        rejectQr = null;
      }
      params.onError(msg);
    },
    onInbound: params.onInbound,
  });

  const qrPayload = await Promise.race([
    firstQrPromise,
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error('Timed out waiting for WhatsApp Web QR code.')),
        18_000
      )
    ),
  ]);

  return { qr_payload: qrPayload };
}

export async function startWhatsAppPairingCode(params: {
  accountId: string;
  phoneNumber: string;
  onConnected: (phoneNumber: string) => void;
  onError: (message: string) => void;
  onInbound: (input: ChannelInboundInput) => void;
}): Promise<{ pairing_code: string; phone_number: string }> {
  const digits = cleanWhatsAppPhoneNumber(params.phoneNumber);

  await disconnectWhatsApp(params.accountId, true);

  let socketReadyResolve: (() => void) | null = null;
  const socketReadyPromise = new Promise<void>((resolve) => {
    socketReadyResolve = resolve;
  });

  const sock = await createBaileysSocket(params.accountId, {
    onQr: () => {
      socketReadyResolve?.();
      socketReadyResolve = null;
    },
    onConnected: params.onConnected,
    onError: params.onError,
    onInbound: params.onInbound,
  });

  // Baileys emits the first QR or finishes pre-auth handshake within ~1.5-3s
  await Promise.race([
    socketReadyPromise,
    new Promise<void>((resolve) => setTimeout(resolve, 2500)),
  ]);

  const rawCode = await sock.requestPairingCode(digits);
  return {
    pairing_code: formatPairingCodeDisplay(rawCode),
    phone_number: `+${digits}`,
  };
}

export async function restoreWhatsAppSession(
  accountId: string,
  onInbound: (input: ChannelInboundInput) => void,
  onStatus?: {
    onConnected?: (phoneNumber: string) => void;
    onError?: (message: string) => void;
  }
): Promise<void> {
  const secret = secretsStore.get(accountId);
  if (!secret || secret.kind !== 'whatsapp') return;

  const authDir = resolveAuthDir(accountId);
  if (!fs.existsSync(path.join(authDir, 'creds.json'))) {
    throw new Error('WhatsApp session credentials not found on disk. Please pair again.');
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve();
      }
    }, 12_000);

    void createBaileysSocket(accountId, {
      onConnected: (phone) => {
        onStatus?.onConnected?.(phone);
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          resolve();
        }
      },
      onError: (msg) => {
        onStatus?.onError?.(msg);
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error(msg));
        }
      },
      onInbound,
    }).catch((err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        reject(err);
      }
    });
  });
}

export async function syncWhatsAppSession(
  accountId: string,
  onInbound: (input: ChannelInboundInput) => void
): Promise<{ synced_count: number }> {
  const sock = activeSockets.get(accountId);
  if (sock?.user) {
    return { synced_count: 0 };
  }
  await restoreWhatsAppSession(accountId, onInbound);
  return { synced_count: 0 };
}

export async function sendWhatsAppMessage(
  accountId: string,
  recipient: string,
  bodyText: string,
  onInbound: (input: ChannelInboundInput) => void
): Promise<{ external_id: string }> {
  let sock = activeSockets.get(accountId);
  if (!sock?.user) {
    await restoreWhatsAppSession(accountId, onInbound);
    sock = activeSockets.get(accountId);
  }
  if (!sock?.user) {
    throw new Error('WhatsApp device is not currently linked or online.');
  }

  const jid = recipientToWhatsAppJid(recipient);
  const sent = await sock.sendMessage(jid, { text: bodyText });
  return {
    external_id: sent?.key?.id ? `wa-${sent.key.id}` : `wa-${Date.now()}`,
  };
}
