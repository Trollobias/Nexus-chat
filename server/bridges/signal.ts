import type { ChannelInboundInput } from '../store.ts';
import { secretsStore, validateBridgeUrl } from './secrets.ts';

interface PendingSignalRegistration {
  bridge_url: string;
  phone_number: string;
}

const pendingRegistrations = new Map<string, PendingSignalRegistration>();

export async function startSignalQrLink(params: {
  accountId: string;
  bridgeUrl: string;
  deviceName?: string;
}): Promise<{ qr_payload: string; bridge_url: string }> {
  const cleanUrl = validateBridgeUrl(params.bridgeUrl);
  const deviceName = (params.deviceName || 'Nexus Chat').trim();
  const endpoint = `${cleanUrl}/v1/qrcodelink?device_name=${encodeURIComponent(deviceName)}`;

  const res = await fetch(endpoint, {
    signal: AbortSignal.timeout(12_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `Signal bridge (${cleanUrl}) returned HTTP ${res.status}${errText ? `: ${errText.slice(0, 160)}` : ''}`
    );
  }

  const contentType = res.headers.get('content-type') || '';
  let qrPayload = '';

  if (contentType.includes('image/')) {
    const arr = new Uint8Array(await res.arrayBuffer());
    const b64 = Buffer.from(arr).toString('base64');
    qrPayload = `data:${contentType.split(';')[0]};base64,${b64}`;
  } else if (contentType.includes('application/json')) {
    const data = (await res.json()) as Record<string, unknown>;
    const candidate = data.qr || data.uri || data.link || data.qrcode;
    if (typeof candidate !== 'string' || !candidate) {
      throw new Error('Signal bridge JSON response did not include a QR URI.');
    }
    qrPayload = candidate;
  } else {
    const text = (await res.text()).trim();
    if (!text) {
      throw new Error('Signal bridge returned an empty QR payload.');
    }
    qrPayload = text;
  }

  return { qr_payload: qrPayload, bridge_url: cleanUrl };
}

export async function checkSignalLinkCompletion(params: {
  accountId: string;
  bridgeUrl: string;
  preferredNumber?: string;
}): Promise<{ connected: boolean; phone_number?: string; accounts: string[] }> {
  const cleanUrl = validateBridgeUrl(params.bridgeUrl);
  const res = await fetch(`${cleanUrl}/v1/accounts`, {
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new Error(`Signal bridge accounts check failed (HTTP ${res.status}).`);
  }

  const raw = (await res.json()) as unknown;
  const accounts: string[] = Array.isArray(raw)
    ? raw
        .map((item) => {
          if (typeof item === 'string') return item;
          if (item && typeof item === 'object' && 'number' in item) {
            return String((item as { number: unknown }).number);
          }
          return '';
        })
        .filter(Boolean)
    : [];

  if (accounts.length === 0) {
    return { connected: false, accounts: [] };
  }

  const preferred = params.preferredNumber?.trim();
  const matched =
    (preferred && accounts.find((n) => n === preferred)) || accounts[0];

  secretsStore.set(params.accountId, {
    kind: 'signal',
    bridge_url: cleanUrl,
    phone_number: matched,
  });

  return { connected: true, phone_number: matched, accounts };
}

export async function registerSignalPhone(params: {
  accountId: string;
  bridgeUrl: string;
  phoneNumber: string;
  captcha?: string;
  useVoice?: boolean;
}): Promise<{ phone_number: string; bridge_url: string }> {
  const cleanUrl = validateBridgeUrl(params.bridgeUrl);
  const phone = params.phoneNumber.trim();
  if (!phone.startsWith('+')) {
    throw new Error('Signal phone number must be in E.164 format (e.g. +41795550188).');
  }

  const res = await fetch(`${cleanUrl}/v1/register/${encodeURIComponent(phone)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      captcha: params.captcha?.trim() || undefined,
      use_voice: Boolean(params.useVoice),
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Signal registration failed (HTTP ${res.status}): ${text.slice(0, 180)}`);
  }

  pendingRegistrations.set(params.accountId, {
    bridge_url: cleanUrl,
    phone_number: phone,
  });

  return { phone_number: phone, bridge_url: cleanUrl };
}

export async function verifySignalPhone(params: {
  accountId: string;
  code: string;
  pin?: string;
}): Promise<{ phone_number: string; bridge_url: string }> {
  const pending = pendingRegistrations.get(params.accountId);
  if (!pending) {
    throw new Error('No pending Signal phone registration found for this account.');
  }
  const cleanCode = params.code.trim();
  if (!cleanCode) {
    throw new Error('Verification code is required.');
  }

  const res = await fetch(
    `${pending.bridge_url}/v1/register/${encodeURIComponent(pending.phone_number)}/verify/${encodeURIComponent(cleanCode)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params.pin?.trim() ? { pin: params.pin.trim() } : {}),
      signal: AbortSignal.timeout(15_000),
    }
  );

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Signal verification failed (HTTP ${res.status}): ${text.slice(0, 180)}`);
  }

  pendingRegistrations.delete(params.accountId);
  secretsStore.set(params.accountId, {
    kind: 'signal',
    bridge_url: pending.bridge_url,
    phone_number: pending.phone_number,
  });

  return pending;
}

export async function syncSignalMessages(
  accountId: string,
  onInbound: (input: ChannelInboundInput) => void
): Promise<{ synced_count: number }> {
  const secret = secretsStore.get(accountId);
  if (!secret || secret.kind !== 'signal') {
    throw new Error('Signal account is not paired with a signal-cli bridge yet.');
  }

  const res = await fetch(
    `${secret.bridge_url}/v1/receive/${encodeURIComponent(secret.phone_number)}`,
    { signal: AbortSignal.timeout(15_000) }
  );

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Signal receive failed (HTTP ${res.status}): ${text.slice(0, 160)}`);
  }

  const envelopes = (await res.json()) as Array<{
    envelope?: {
      sourceNumber?: string;
      sourceUuid?: string;
      sourceName?: string;
      timestamp?: number;
      dataMessage?: {
        message?: string;
        timestamp?: number;
        groupInfo?: { groupId?: string; groupName?: string };
        attachments?: Array<{ filename?: string; contentType?: string; size?: number }>;
      };
    };
  }>;

  let syncedCount = 0;
  for (const item of Array.isArray(envelopes) ? envelopes : []) {
    const env = item.envelope;
    const dm = env?.dataMessage;
    if (!env || !dm || !dm.message) continue;

    const sender = env.sourceNumber || env.sourceUuid;
    if (!sender) continue;

    const att = dm.attachments?.[0];
    onInbound({
      channel_type: 'signal',
      channel_account_id: accountId,
      sender_endpoint: sender,
      sender_display_name: env.sourceName || sender,
      group_jid: dm.groupInfo?.groupId,
      group_name: dm.groupInfo?.groupName,
      body_text: dm.message,
      external_message_id: String(dm.timestamp || env.timestamp || Date.now()),
      attachment: att
        ? {
            filename: att.filename || 'signal_attachment',
            mime_type: att.contentType || 'application/octet-stream',
            size_bytes: att.size || 0,
          }
        : null,
    });
    syncedCount += 1;
  }

  return { synced_count: syncedCount };
}

export async function sendSignalMessage(
  accountId: string,
  recipient: string,
  bodyText: string
): Promise<{ external_id: string }> {
  const secret = secretsStore.get(accountId);
  if (!secret || secret.kind !== 'signal') {
    throw new Error('Signal account is not paired with a signal-cli bridge.');
  }

  const res = await fetch(`${secret.bridge_url}/v2/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: bodyText,
      number: secret.phone_number,
      recipients: [recipient],
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Signal send failed (HTTP ${res.status}): ${text.slice(0, 180)}`);
  }

  const data = (await res.json().catch(() => ({}))) as { timestamp?: string | number };
  return { external_id: String(data.timestamp || Date.now()) };
}
