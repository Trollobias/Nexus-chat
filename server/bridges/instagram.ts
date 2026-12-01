import type { ChannelInboundInput } from '../store.ts';
import { secretsStore, validateBridgeUrl } from './secrets.ts';

export async function pairInstagramGraph(params: {
  accountId: string;
  accessToken: string;
}): Promise<{ ig_user_id: string; username: string }> {
  const token = params.accessToken.trim();
  if (!token) {
    throw new Error('Instagram / Meta Graph API Access Token is required.');
  }

  // Try Instagram Login API first, then Facebook Page-linked IG account endpoint
  let igUserId = '';
  let username = '';

  const igRes = await fetch(
    'https://graph.instagram.com/v21.0/me?fields=id,username,name',
    {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(12_000),
    }
  );

  if (igRes.ok) {
    const data = (await igRes.json()) as { id?: string; username?: string; name?: string };
    igUserId = data.id || '';
    username = data.username || data.name || igUserId;
  } else {
    const fbRes = await fetch(
      'https://graph.facebook.com/v21.0/me?fields=id,name,instagram_business_account{id,username}',
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(12_000),
      }
    );
    if (!fbRes.ok) {
      const errBody = await igRes.text().catch(() => '');
      throw new Error(
        `Instagram Graph API verification failed (HTTP ${igRes.status}): ${errBody.slice(0, 180)}`
      );
    }
    const fbData = (await fbRes.json()) as {
      id?: string;
      name?: string;
      instagram_business_account?: { id?: string; username?: string };
    };
    igUserId = fbData.instagram_business_account?.id || fbData.id || '';
    username = fbData.instagram_business_account?.username || fbData.name || igUserId;
  }

  if (!igUserId) {
    throw new Error('Could not resolve an Instagram user ID from the provided access token.');
  }

  const handle = username.startsWith('@') ? username : `@${username}`;
  secretsStore.set(params.accountId, {
    kind: 'instagram',
    mode: 'graph',
    access_token: token,
    ig_user_id: igUserId,
    username: handle,
  });

  return { ig_user_id: igUserId, username: handle };
}

interface PendingIgBridgeLogin {
  bridge_url: string;
  username: string;
  password: string;
}

const pendingBridgeLogins = new Map<string, PendingIgBridgeLogin>();

export async function loginInstagramBridge(params: {
  accountId: string;
  bridgeUrl: string;
  username: string;
  password: string;
  verificationCode?: string;
}): Promise<{
  status: 'connected' | 'needs_2fa';
  username: string;
  bridge_url: string;
}> {
  const cleanUrl = validateBridgeUrl(params.bridgeUrl);
  const username = params.username.trim().replace(/^@/, '');
  if (!username || !params.password) {
    throw new Error('Instagram username and password are required for bridge login.');
  }

  const res = await fetch(`${cleanUrl}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      password: params.password,
      verification_code: params.verificationCode?.trim() || undefined,
    }),
    signal: AbortSignal.timeout(20_000),
  });

  const data = (await res.json().catch(() => ({}))) as {
    status?: string;
    detail?: string;
    error?: string;
    session_token?: string;
    username?: string;
  };

  if (
    res.status === 202 ||
    data.status === '2fa_required' ||
    data.status === 'challenge_required'
  ) {
    pendingBridgeLogins.set(params.accountId, {
      bridge_url: cleanUrl,
      username,
      password: params.password,
    });
    return { status: 'needs_2fa', username: `@${username}`, bridge_url: cleanUrl };
  }

  if (!res.ok) {
    throw new Error(
      data.error || data.detail || `Instagram bridge login failed (HTTP ${res.status})`
    );
  }

  pendingBridgeLogins.delete(params.accountId);
  const handle = `@${data.username || username}`;
  secretsStore.set(params.accountId, {
    kind: 'instagram',
    mode: 'bridge',
    bridge_url: cleanUrl,
    username: handle,
    session_token: data.session_token,
  });

  return { status: 'connected', username: handle, bridge_url: cleanUrl };
}

export async function verifyInstagramBridge2FA(params: {
  accountId: string;
  code: string;
}): Promise<{ username: string; bridge_url: string }> {
  const pending = pendingBridgeLogins.get(params.accountId);
  if (!pending) {
    throw new Error('No pending Instagram 2FA/challenge session found.');
  }
  const result = await loginInstagramBridge({
    accountId: params.accountId,
    bridgeUrl: pending.bridge_url,
    username: pending.username,
    password: pending.password,
    verificationCode: params.code,
  });
  if (result.status !== 'connected') {
    throw new Error('Instagram 2FA verification code was rejected.');
  }
  return { username: result.username, bridge_url: result.bridge_url };
}

export async function syncInstagramMessages(
  accountId: string,
  onInbound: (input: ChannelInboundInput) => void
): Promise<{ synced_count: number }> {
  const secret = secretsStore.get(accountId);
  if (!secret || secret.kind !== 'instagram') {
    throw new Error('Instagram account is not paired yet.');
  }

  let syncedCount = 0;

  if (secret.mode === 'graph' && secret.access_token) {
    const res = await fetch(
      'https://graph.instagram.com/v21.0/me/conversations?platform=instagram&fields=id,participants,messages{id,from,message,created_time}',
      {
        headers: { Authorization: `Bearer ${secret.access_token}` },
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Instagram Graph sync failed (HTTP ${res.status}): ${errText.slice(0, 160)}`);
    }
    const data = (await res.json()) as {
      data?: Array<{
        id: string;
        messages?: {
          data?: Array<{
            id: string;
            message?: string;
            from?: { id?: string; username?: string; name?: string };
          }>;
        };
      }>;
    };

    for (const convo of data.data ?? []) {
      for (const msg of convo.messages?.data ?? []) {
        if (!msg.message || !msg.from?.id) continue;
        if (msg.from.id === secret.ig_user_id) continue;
        const senderHandle = msg.from.username
          ? msg.from.username.startsWith('@')
            ? msg.from.username
            : `@${msg.from.username}`
          : msg.from.id;
        onInbound({
          channel_type: 'instagram',
          channel_account_id: accountId,
          sender_endpoint: senderHandle,
          sender_display_name: msg.from.name || senderHandle,
          body_text: msg.message,
          external_message_id: msg.id,
        });
        syncedCount += 1;
      }
    }
    return { synced_count: syncedCount };
  }

  if (secret.mode === 'bridge' && secret.bridge_url) {
    const res = await fetch(
      `${secret.bridge_url}/inbox?username=${encodeURIComponent((secret.username || '').replace(/^@/, ''))}`,
      {
        headers: secret.session_token
          ? { Authorization: `Bearer ${secret.session_token}` }
          : undefined,
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Instagram bridge inbox failed (HTTP ${res.status}): ${errText.slice(0, 160)}`);
    }
    const items = (await res.json()) as Array<{
      id?: string;
      sender_handle?: string;
      sender_name?: string;
      text?: string;
    }>;
    for (const item of Array.isArray(items) ? items : []) {
      if (!item.sender_handle || !item.text) continue;
      const handle = item.sender_handle.startsWith('@')
        ? item.sender_handle
        : `@${item.sender_handle}`;
      onInbound({
        channel_type: 'instagram',
        channel_account_id: accountId,
        sender_endpoint: handle,
        sender_display_name: item.sender_name || handle,
        body_text: item.text,
        external_message_id: item.id || `ig-${Date.now()}`,
      });
      syncedCount += 1;
    }
    return { synced_count: syncedCount };
  }

  throw new Error('Instagram credentials are incomplete.');
}

export async function sendInstagramMessage(
  accountId: string,
  recipient: string,
  bodyText: string
): Promise<{ external_id: string }> {
  const secret = secretsStore.get(accountId);
  if (!secret || secret.kind !== 'instagram') {
    throw new Error('Instagram account is not paired.');
  }

  if (secret.mode === 'graph' && secret.access_token) {
    const res = await fetch('https://graph.instagram.com/v21.0/me/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret.access_token}`,
      },
      body: JSON.stringify({
        recipient: { id: recipient.replace(/^@/, '') },
        message: { text: bodyText },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Instagram Graph send failed (HTTP ${res.status}): ${text.slice(0, 180)}`);
    }
    const data = (await res.json().catch(() => ({}))) as { message_id?: string };
    return { external_id: data.message_id || `ig-graph-${Date.now()}` };
  }

  if (secret.mode === 'bridge' && secret.bridge_url) {
    const res = await fetch(`${secret.bridge_url}/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(secret.session_token ? { Authorization: `Bearer ${secret.session_token}` } : {}),
      },
      body: JSON.stringify({
        username: (secret.username || '').replace(/^@/, ''),
        recipient: recipient.replace(/^@/, ''),
        text: bodyText,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Instagram bridge send failed (HTTP ${res.status}): ${text.slice(0, 180)}`);
    }
    const data = (await res.json().catch(() => ({}))) as { id?: string };
    return { external_id: data.id || `ig-bridge-${Date.now()}` };
  }

  throw new Error('Instagram bridge configuration is incomplete.');
}
