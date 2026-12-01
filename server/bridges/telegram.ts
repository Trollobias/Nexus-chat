import { Api, Logger, TelegramClient, sessions } from 'telegram';
import { NewMessage, type NewMessageEvent } from 'telegram/events/index.js';
import { LogLevel } from 'telegram/extensions/Logger.js';
import type { ChannelInboundInput } from '../store.ts';
import { secretsStore, type TelegramSecret } from './secrets.ts';

const { StringSession } = sessions;

function resolveApiCredentials(apiId?: number | string, apiHash?: string): {
  apiId: number;
  apiHash: string;
} {
  const resolvedId = Number(apiId || process.env.TELEGRAM_API_ID || 0);
  const resolvedHash = (apiHash || process.env.TELEGRAM_API_HASH || '').trim();
  if (!resolvedId || !Number.isFinite(resolvedId) || !resolvedHash) {
    throw new Error(
      'Telegram API ID and API Hash are required for personal MTProto pairing (obtain from https://my.telegram.org or configure TELEGRAM_API_ID / TELEGRAM_API_HASH).'
    );
  }
  return { apiId: resolvedId, apiHash: resolvedHash };
}

function createSilentLogger(): Logger {
  const logger = new Logger(LogLevel.ERROR);
  return logger;
}

interface PendingPhoneAuth {
  client: TelegramClient;
  apiId: number;
  apiHash: string;
  phoneNumber: string;
  phoneCodeHash: string;
  needsPassword: boolean;
}

interface PendingQrAuth {
  client: TelegramClient;
  cancelled: boolean;
  resolvePassword?: (pwd: string) => void;
  rejectPassword?: (err: Error) => void;
}

const activeClients = new Map<string, TelegramClient>();
const pendingPhoneAuths = new Map<string, PendingPhoneAuth>();
const pendingQrAuths = new Map<string, PendingQrAuth>();

function formatUserIdentifier(me: Api.User | Api.TypeUser): string {
  if (me instanceof Api.User) {
    if (me.username) return `@${me.username}`;
    if (me.phone) return me.phone.startsWith('+') ? me.phone : `+${me.phone}`;
    return [me.firstName, me.lastName].filter(Boolean).join(' ') || `tg:${me.id.toString()}`;
  }
  return 'telegram-user';
}

function attachRealtimeListener(
  accountId: string,
  client: TelegramClient,
  onInbound: (input: ChannelInboundInput) => void
): void {
  client.addEventHandler(async (event: NewMessageEvent) => {
    try {
      const msg = event.message;
      if (!msg || msg.out || !msg.message) return;

      const sender = await msg.getSender().catch(() => undefined);
      const chat = await msg.getChat().catch(() => undefined);

      let senderEndpoint = '';
      let senderDisplayName = '';
      if (sender instanceof Api.User) {
        senderEndpoint = sender.username
          ? `@${sender.username}`
          : sender.phone
            ? `+${sender.phone.replace(/^\+/, '')}`
            : `tg:${sender.id.toString()}`;
        senderDisplayName =
          [sender.firstName, sender.lastName].filter(Boolean).join(' ') || senderEndpoint;
      } else {
        senderEndpoint = `tg:${String(msg.senderId ?? msg.chatId ?? 'unknown')}`;
        senderDisplayName = senderEndpoint;
      }

      const isGroup =
        chat instanceof Api.Chat ||
        (chat instanceof Api.Channel && Boolean(chat.megagroup));
      const groupJid = isGroup && msg.chatId ? `tg-group:${msg.chatId.toString()}` : undefined;
      const groupName =
        isGroup && chat && 'title' in chat && typeof chat.title === 'string'
          ? chat.title
          : undefined;

      onInbound({
        channel_type: 'telegram',
        channel_account_id: accountId,
        sender_endpoint: senderEndpoint,
        sender_display_name: senderDisplayName,
        group_jid: groupJid,
        group_name: groupName,
        body_text: msg.message,
        external_message_id: `tg-${msg.id}`,
      });
    } catch {
      // Non-fatal update parse skip
    }
  }, new NewMessage({ incoming: true }));
}

export async function disconnectTelegramClient(accountId: string): Promise<void> {
  const pendingQr = pendingQrAuths.get(accountId);
  if (pendingQr) {
    pendingQr.cancelled = true;
    pendingQr.rejectPassword?.(new Error('QR pairing cancelled'));
    await pendingQr.client.disconnect().catch(() => {});
    pendingQrAuths.delete(accountId);
  }
  const pendingPhone = pendingPhoneAuths.get(accountId);
  if (pendingPhone) {
    await pendingPhone.client.disconnect().catch(() => {});
    pendingPhoneAuths.delete(accountId);
  }
  const active = activeClients.get(accountId);
  if (active) {
    await active.disconnect().catch(() => {});
    activeClients.delete(accountId);
  }
}

export async function startTelegramQrPairing(params: {
  accountId: string;
  apiId?: number | string;
  apiHash?: string;
  onQrToken: (qrUri: string) => void;
  onNeeds2FA: (hint?: string) => void;
  onConnected: (identifier: string) => void;
  onError: (message: string) => void;
  onInbound: (input: ChannelInboundInput) => void;
}): Promise<{ qr_payload: string }> {
  const { apiId, apiHash } = resolveApiCredentials(params.apiId, params.apiHash);
  await disconnectTelegramClient(params.accountId);

  const client = new TelegramClient(new StringSession(''), apiId, apiHash, {
    connectionRetries: 3,
    baseLogger: createSilentLogger(),
  });
  await client.connect();

  const state: PendingQrAuth = { client, cancelled: false };
  pendingQrAuths.set(params.accountId, state);

  let initialQrResolve: ((uri: string) => void) | null = null;
  let initialQrReject: ((err: Error) => void) | null = null;
  const firstQrPromise = new Promise<string>((resolve, reject) => {
    initialQrResolve = resolve;
    initialQrReject = reject;
  });

  // Start background QR auth loop
  void client
    .signInUserWithQrCode(
      { apiId, apiHash },
      {
        qrCode: async ({ token }) => {
          if (state.cancelled) return;
          const uri = `tg://login?token=${token.toString('base64url')}`;
          params.onQrToken(uri);
          if (initialQrResolve) {
            initialQrResolve(uri);
            initialQrResolve = null;
            initialQrReject = null;
          }
        },
        password: async (hint?: string) => {
          params.onNeeds2FA(hint);
          return new Promise<string>((resolve, reject) => {
            state.resolvePassword = resolve;
            state.rejectPassword = reject;
          });
        },
        onError: async (err: Error) => {
          if (state.cancelled) return true;
          if (initialQrReject) {
            initialQrReject(err);
            initialQrResolve = null;
            initialQrReject = null;
          }
          params.onError(err.message);
          return true;
        },
      }
    )
    .then(async (user) => {
      if (state.cancelled) return;
      pendingQrAuths.delete(params.accountId);
      const sessionString = client.session.save() as unknown as string;
      secretsStore.set(params.accountId, {
        kind: 'telegram',
        mode: 'mtproto',
        api_id: apiId,
        api_hash: apiHash,
        session_string: sessionString,
      });
      activeClients.set(params.accountId, client);
      attachRealtimeListener(params.accountId, client, params.onInbound);
      params.onConnected(formatUserIdentifier(user));
    })
    .catch((err) => {
      if (state.cancelled) return;
      pendingQrAuths.delete(params.accountId);
      const msg = err instanceof Error ? err.message : 'Telegram QR pairing failed';
      if (initialQrReject) {
        initialQrReject(new Error(msg));
        initialQrResolve = null;
        initialQrReject = null;
      }
      params.onError(msg);
    });

  const qrUri = await Promise.race([
    firstQrPromise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Timed out waiting for Telegram QR token')), 15_000)
    ),
  ]);

  return { qr_payload: qrUri };
}

export function submitTelegramQr2FA(accountId: string, password: string): void {
  const state = pendingQrAuths.get(accountId);
  if (!state || !state.resolvePassword) {
    throw new Error('No Telegram QR session is awaiting a 2FA password.');
  }
  const resolve = state.resolvePassword;
  state.resolvePassword = undefined;
  state.rejectPassword = undefined;
  resolve(password);
}

export async function sendTelegramPhoneCode(params: {
  accountId: string;
  apiId?: number | string;
  apiHash?: string;
  phoneNumber: string;
}): Promise<{ is_code_via_app: boolean }> {
  const { apiId, apiHash } = resolveApiCredentials(params.apiId, params.apiHash);
  const phone = params.phoneNumber.trim();
  if (!phone.startsWith('+')) {
    throw new Error('Phone number must use international E.164 format (e.g. +41795550142).');
  }

  await disconnectTelegramClient(params.accountId);

  const client = new TelegramClient(new StringSession(''), apiId, apiHash, {
    connectionRetries: 3,
    baseLogger: createSilentLogger(),
  });
  await client.connect();

  const { phoneCodeHash, isCodeViaApp } = await client.sendCode(
    { apiId, apiHash },
    phone
  );

  pendingPhoneAuths.set(params.accountId, {
    client,
    apiId,
    apiHash,
    phoneNumber: phone,
    phoneCodeHash,
    needsPassword: false,
  });

  return { is_code_via_app: isCodeViaApp };
}

export async function verifyTelegramPhoneCode(params: {
  accountId: string;
  phoneCode?: string;
  password?: string;
  onInbound: (input: ChannelInboundInput) => void;
}): Promise<{ status: 'connected' | 'needs_2fa'; identifier?: string }> {
  const pending = pendingPhoneAuths.get(params.accountId);
  if (!pending) {
    throw new Error('No pending Telegram phone login found. Request a login code first.');
  }

  let signedInUser: Api.TypeUser | null = null;

  if (!pending.needsPassword) {
    const code = (params.phoneCode || '').trim();
    if (!code) {
      throw new Error('Telegram verification code is required.');
    }
    try {
      const result = await pending.client.invoke(
        new Api.auth.SignIn({
          phoneNumber: pending.phoneNumber,
          phoneCodeHash: pending.phoneCodeHash,
          phoneCode: code,
        })
      );
      if ('user' in result) {
        signedInUser = result.user;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('SESSION_PASSWORD_NEEDED')) {
        pending.needsPassword = true;
        if (!params.password) {
          return { status: 'needs_2fa' };
        }
      } else {
        throw err;
      }
    }
  }

  if (pending.needsPassword) {
    if (!params.password) {
      return { status: 'needs_2fa' };
    }
    signedInUser = await pending.client.signInWithPassword(
      { apiId: pending.apiId, apiHash: pending.apiHash },
      {
        password: async () => params.password!,
        onError: async (err) => {
          throw err;
        },
      }
    );
  }

  const me = signedInUser ?? (await pending.client.getMe());
  const identifier = formatUserIdentifier(me);
  const sessionString = pending.client.session.save() as unknown as string;

  secretsStore.set(params.accountId, {
    kind: 'telegram',
    mode: 'mtproto',
    api_id: pending.apiId,
    api_hash: pending.apiHash,
    session_string: sessionString,
  });

  pendingPhoneAuths.delete(params.accountId);
  activeClients.set(params.accountId, pending.client);
  attachRealtimeListener(params.accountId, pending.client, params.onInbound);

  return { status: 'connected', identifier };
}

export async function connectTelegramBot(params: {
  accountId: string;
  botToken: string;
}): Promise<{ identifier: string }> {
  const token = params.botToken.trim();
  if (!token || !token.includes(':')) {
    throw new Error('Valid Telegram Bot Token from @BotFather is required.');
  }

  const res = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
    signal: AbortSignal.timeout(12_000),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    description?: string;
    result?: { username?: string; first_name?: string };
  };
  if (!res.ok || !data.ok || !data.result) {
    throw new Error(data.description || 'Telegram Bot verification failed.');
  }

  await disconnectTelegramClient(params.accountId);

  const identifier = data.result.username
    ? `@${data.result.username}`
    : data.result.first_name || 'telegram-bot';

  secretsStore.set(params.accountId, {
    kind: 'telegram',
    mode: 'bot',
    bot_token: token,
    update_offset: 0,
  });

  return { identifier };
}

async function ensureMtprotoClient(
  accountId: string,
  secret: TelegramSecret,
  onInbound: (input: ChannelInboundInput) => void
): Promise<TelegramClient> {
  const existing = activeClients.get(accountId);
  if (existing && existing.connected) {
    return existing;
  }
  if (!secret.api_id || !secret.api_hash || !secret.session_string) {
    throw new Error('Telegram MTProto session is not paired.');
  }
  const client = new TelegramClient(
    new StringSession(secret.session_string),
    secret.api_id,
    secret.api_hash,
    { connectionRetries: 3, baseLogger: createSilentLogger() }
  );
  await client.connect();
  const authorized = await client.checkAuthorization();
  if (!authorized) {
    await client.disconnect().catch(() => {});
    throw new Error('Telegram session expired. Please pair again.');
  }
  activeClients.set(accountId, client);
  attachRealtimeListener(accountId, client, onInbound);
  return client;
}

export async function restoreTelegramSession(
  accountId: string,
  onInbound: (input: ChannelInboundInput) => void
): Promise<void> {
  const secret = secretsStore.get(accountId);
  if (!secret || secret.kind !== 'telegram' || secret.mode !== 'mtproto') return;
  await ensureMtprotoClient(accountId, secret, onInbound);
}

export async function syncTelegramMessages(
  accountId: string,
  onInbound: (input: ChannelInboundInput) => void
): Promise<{ synced_count: number }> {
  const secret = secretsStore.get(accountId);
  if (!secret || secret.kind !== 'telegram') {
    throw new Error('Telegram account is not paired yet.');
  }

  let syncedCount = 0;

  if (secret.mode === 'bot' && secret.bot_token) {
    const offset = secret.update_offset ?? 0;
    const res = await fetch(
      `https://api.telegram.org/bot${secret.bot_token}/getUpdates?offset=${offset}&timeout=0`,
      { signal: AbortSignal.timeout(12_000) }
    );
    const data = (await res.json()) as {
      ok?: boolean;
      description?: string;
      result?: Array<{
        update_id: number;
        message?: {
          message_id: number;
          text?: string;
          from?: { id: number; username?: string; first_name?: string; last_name?: string };
          chat?: { id: number; type: string; title?: string };
        };
      }>;
    };
    if (!res.ok || !data.ok) {
      throw new Error(data.description || 'Failed to poll Telegram Bot updates.');
    }

    let nextOffset = offset;
    for (const upd of data.result ?? []) {
      nextOffset = Math.max(nextOffset, upd.update_id + 1);
      const m = upd.message;
      if (!m?.text || !m.from) continue;
      const endpoint = m.from.username ? `@${m.from.username}` : `tg:${m.from.id}`;
      const displayName =
        [m.from.first_name, m.from.last_name].filter(Boolean).join(' ') || endpoint;
      const isGroup = m.chat && (m.chat.type === 'group' || m.chat.type === 'supergroup');

      onInbound({
        channel_type: 'telegram',
        channel_account_id: accountId,
        sender_endpoint: endpoint,
        sender_display_name: displayName,
        group_jid: isGroup && m.chat ? `tg-group:${m.chat.id}` : undefined,
        group_name: isGroup ? m.chat?.title : undefined,
        body_text: m.text,
        external_message_id: `tg-bot-${m.message_id}`,
      });
      syncedCount += 1;
    }

    if (nextOffset !== offset) {
      secretsStore.set(accountId, { ...secret, update_offset: nextOffset });
    }
    return { synced_count: syncedCount };
  }

  const client = await ensureMtprotoClient(accountId, secret, onInbound);
  const dialogs = await client.getDialogs({ limit: 12 });
  for (const dialog of dialogs) {
    if (!dialog.entity || !dialog.message || dialog.message.out) continue;
    const text = dialog.message.message?.trim();
    if (!text) continue;

    const entity = dialog.entity;
    const isGroup =
      entity instanceof Api.Chat ||
      (entity instanceof Api.Channel && Boolean(entity.megagroup));
    if (entity instanceof Api.Channel && !entity.megagroup) continue; // skip broadcast channels

    let senderEndpoint = '';
    let senderName = dialog.title || 'Telegram Contact';

    if (entity instanceof Api.User) {
      senderEndpoint = entity.username
        ? `@${entity.username}`
        : entity.phone
          ? `+${entity.phone.replace(/^\+/, '')}`
          : `tg:${entity.id.toString()}`;
      senderName =
        [entity.firstName, entity.lastName].filter(Boolean).join(' ') || senderEndpoint;
    } else {
      const sender = await dialog.message.getSender().catch(() => undefined);
      if (sender instanceof Api.User) {
        senderEndpoint = sender.username
          ? `@${sender.username}`
          : `tg:${sender.id.toString()}`;
        senderName =
          [sender.firstName, sender.lastName].filter(Boolean).join(' ') || senderEndpoint;
      } else {
        senderEndpoint = `tg:${String(dialog.message.senderId ?? dialog.id ?? 'group')}`;
      }
    }

    onInbound({
      channel_type: 'telegram',
      channel_account_id: accountId,
      sender_endpoint: senderEndpoint,
      sender_display_name: senderName,
      group_jid: isGroup && dialog.id ? `tg-group:${dialog.id.toString()}` : undefined,
      group_name: isGroup ? dialog.title : undefined,
      body_text: text,
      external_message_id: `tg-${dialog.message.id}`,
    });
    syncedCount += 1;
  }

  return { synced_count: syncedCount };
}

export async function sendTelegramMessage(
  accountId: string,
  recipient: string,
  bodyText: string,
  onInbound: (input: ChannelInboundInput) => void
): Promise<{ external_id: string }> {
  const secret = secretsStore.get(accountId);
  if (!secret || secret.kind !== 'telegram') {
    throw new Error('Telegram account is not paired.');
  }

  if (secret.mode === 'bot' && secret.bot_token) {
    const chatId = recipient.startsWith('tg-group:')
      ? recipient.slice('tg-group:'.length)
      : recipient.startsWith('tg:')
        ? recipient.slice('tg:'.length)
        : recipient;
    const res = await fetch(
      `https://api.telegram.org/bot${secret.bot_token}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: bodyText }),
        signal: AbortSignal.timeout(12_000),
      }
    );
    const data = (await res.json()) as {
      ok?: boolean;
      description?: string;
      result?: { message_id: number };
    };
    if (!res.ok || !data.ok) {
      throw new Error(data.description || 'Telegram Bot sendMessage failed.');
    }
    return { external_id: `tg-bot-${data.result?.message_id ?? Date.now()}` };
  }

  const client = await ensureMtprotoClient(accountId, secret, onInbound);
  const target = recipient.startsWith('tg-group:')
    ? Number(recipient.slice('tg-group:'.length))
    : recipient.startsWith('tg:')
      ? Number(recipient.slice('tg:'.length))
      : recipient;
  const sent = await client.sendMessage(target, { message: bodyText });
  return { external_id: `tg-${sent.id}` };
}
