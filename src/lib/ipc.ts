import type {
  ChannelAccount,
  ChannelType,
  ClassifierSettings,
  Message,
  TopicThread,
  WorkspaceState,
} from '../types/nexus';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers ?? {}) },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const nexusIpc = {
  getState: () => request<WorkspaceState>('/api/state'),

  createFolder: (name: string) =>
    request<{ state: WorkspaceState }>('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  updateFolder: (id: string, patch: { name?: string; is_expanded?: boolean }) =>
    request<{ state: WorkspaceState }>(`/api/folders/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteFolder: (id: string) =>
    request<{ state: WorkspaceState }>(`/api/folders/${id}`, {
      method: 'DELETE',
    }),

  createContact: (payload: {
    display_name: string;
    kind: 'person' | 'group';
    notes?: string;
    endpoints: Array<{ channel_type: ChannelType; endpoint_value: string; label?: string }>;
    folder_ids?: string[];
  }) =>
    request<{ contact: { id: string }; state: WorkspaceState }>('/api/contacts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateContact: (
    id: string,
    patch: {
      display_name?: string;
      notes?: string;
      endpoints?: Array<{ channel_type: ChannelType; endpoint_value: string; label?: string }>;
    }
  ) =>
    request<{ state: WorkspaceState }>(`/api/contacts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteContact: (id: string) =>
    request<{ state: WorkspaceState }>(`/api/contacts/${id}`, {
      method: 'DELETE',
    }),

  setContactFolders: (contactId: string, folderIds: string[]) =>
    request<{ state: WorkspaceState }>(`/api/contacts/${contactId}/folders`, {
      method: 'POST',
      body: JSON.stringify({ folder_ids: folderIds }),
    }),

  markContactRead: (contactId: string) =>
    request<{ state: WorkspaceState }>(`/api/contacts/${contactId}/read`, {
      method: 'POST',
    }),

  resolveDraft: (
    draftId: string,
    action:
      | { mode: 'promote'; display_name: string }
      | { mode: 'merge'; target_contact_id: string }
  ) =>
    request<{ contact_id: string; state: WorkspaceState }>(
      `/api/contacts/${draftId}/resolve-draft`,
      {
        method: 'POST',
        body: JSON.stringify(action),
      }
    ),

  createTopicThread: (contactId: string, title: string) =>
    request<{ thread: TopicThread; state: WorkspaceState }>(
      `/api/contacts/${contactId}/threads`,
      {
        method: 'POST',
        body: JSON.stringify({ title }),
      }
    ),

  updateTopicThread: (
    threadId: string,
    patch: { title?: string; pinned_channel_account_id?: string | null }
  ) =>
    request<{ state: WorkspaceState }>(`/api/threads/${threadId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  mergeTopicThreads: (sourceThreadId: string, targetThreadId: string) =>
    request<{ state: WorkspaceState }>('/api/threads/merge', {
      method: 'POST',
      body: JSON.stringify({
        source_thread_id: sourceThreadId,
        target_thread_id: targetThreadId,
      }),
    }),

  sendMessage: (payload: {
    contact_card_id: string;
    topic_thread_id: string;
    channel_account_id: string;
    body_text: string;
    subject?: string | null;
  }) =>
    request<{ state: WorkspaceState }>('/api/messages/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  reassignMessage: (messageId: string, topicThreadId: string) =>
    request<{ state: WorkspaceState }>(`/api/messages/${messageId}/reassign`, {
      method: 'PATCH',
      body: JSON.stringify({ topic_thread_id: topicThreadId }),
    }),

  splitMessageToNewThread: (messageId: string, title: string) =>
    request<{ thread: TopicThread; state: WorkspaceState }>(
      `/api/messages/${messageId}/split-thread`,
      {
        method: 'POST',
        body: JSON.stringify({ title }),
      }
    ),

  cacheMedia: (attachmentId: string) =>
    request<{ state: WorkspaceState }>(`/api/media/${attachmentId}/cache`, {
      method: 'POST',
    }),

  purgeMediaCache: () =>
    request<{ cleared: number; state: WorkspaceState }>('/api/media/purge', {
      method: 'POST',
    }),

  simulateInbound: (payload: {
    channel_type: ChannelType;
    channel_account_id?: string;
    sender_endpoint: string;
    sender_display_name?: string;
    group_jid?: string;
    group_name?: string;
    subject?: string | null;
    body_text: string;
    attachment?: { filename: string; mime_type: string; size_bytes: number } | null;
  }) =>
    request<{
      contact_id: string;
      created_draft: boolean;
      message: Message;
      state: WorkspaceState;
    }>('/api/ingest/simulate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  addAccount: (payload: {
    channel_type: ChannelType;
    label: string;
    identifier: string;
  }) =>
    request<{ account: ChannelAccount; state: WorkspaceState }>('/api/accounts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteAccount: (id: string) =>
    request<{ state: WorkspaceState }>(`/api/accounts/${id}`, {
      method: 'DELETE',
    }),

  toggleAccount: (id: string) =>
    request<{ state: WorkspaceState }>(`/api/accounts/${id}/toggle`, {
      method: 'POST',
    }),

  pairAccount: (id: string) =>
    request<{ state: WorkspaceState }>(`/api/accounts/${id}/pair`, {
      method: 'POST',
    }),

  syncAccount: (id: string) =>
    request<{ synced_count: number; state: WorkspaceState }>(`/api/accounts/${id}/sync`, {
      method: 'POST',
    }),

  pairEmail: (
    id: string,
    payload: {
      email_address: string;
      username?: string;
      password: string;
      imap_host: string;
      imap_port: number;
      imap_secure: boolean;
      smtp_host: string;
      smtp_port: number;
      smtp_secure: boolean;
    }
  ) =>
    request<{ inbox_messages: number; uid_next: number; state: WorkspaceState }>(
      `/api/bridges/email/${id}/pair`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  startTelegramQr: (
    id: string,
    payload: { api_id?: string | number; api_hash?: string }
  ) =>
    request<{ qr_payload: string; state: WorkspaceState }>(
      `/api/bridges/telegram/${id}/qr/start`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  submitTelegramQr2FA: (id: string, password: string) =>
    request<{ ok: boolean; state: WorkspaceState }>(
      `/api/bridges/telegram/${id}/qr/2fa`,
      {
        method: 'POST',
        body: JSON.stringify({ password }),
      }
    ),

  sendTelegramPhoneCode: (
    id: string,
    payload: { api_id?: string | number; api_hash?: string; phone_number: string }
  ) =>
    request<{ is_code_via_app: boolean; state: WorkspaceState }>(
      `/api/bridges/telegram/${id}/phone/send-code`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  verifyTelegramPhoneCode: (
    id: string,
    payload: { phone_code?: string; password?: string }
  ) =>
    request<{ status: 'connected' | 'needs_2fa'; identifier?: string; state: WorkspaceState }>(
      `/api/bridges/telegram/${id}/phone/verify`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  connectTelegramBot: (id: string, bot_token: string) =>
    request<{ identifier: string; state: WorkspaceState }>(
      `/api/bridges/telegram/${id}/bot`,
      {
        method: 'POST',
        body: JSON.stringify({ bot_token }),
      }
    ),

  startSignalQr: (
    id: string,
    payload: { bridge_url: string; device_name?: string }
  ) =>
    request<{ qr_payload: string; bridge_url: string; state: WorkspaceState }>(
      `/api/bridges/signal/${id}/qr/start`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  checkSignalLink: (
    id: string,
    payload: { bridge_url: string; preferred_number?: string }
  ) =>
    request<{
      connected: boolean;
      phone_number?: string;
      accounts: string[];
      state: WorkspaceState;
    }>(`/api/bridges/signal/${id}/qr/check`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  registerSignalPhone: (
    id: string,
    payload: {
      bridge_url: string;
      phone_number: string;
      captcha?: string;
      use_voice?: boolean;
    }
  ) =>
    request<{ phone_number: string; bridge_url: string; state: WorkspaceState }>(
      `/api/bridges/signal/${id}/register`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  verifySignalPhone: (id: string, payload: { code: string; pin?: string }) =>
    request<{ phone_number: string; bridge_url: string; state: WorkspaceState }>(
      `/api/bridges/signal/${id}/verify`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  pairInstagramGraph: (id: string, access_token: string) =>
    request<{ ig_user_id: string; username: string; state: WorkspaceState }>(
      `/api/bridges/instagram/${id}/graph`,
      {
        method: 'POST',
        body: JSON.stringify({ access_token }),
      }
    ),

  loginInstagramBridge: (
    id: string,
    payload: {
      bridge_url: string;
      username: string;
      password: string;
      verification_code?: string;
    }
  ) =>
    request<{
      status: 'connected' | 'needs_2fa';
      username: string;
      bridge_url: string;
      state: WorkspaceState;
    }>(`/api/bridges/instagram/${id}/bridge/login`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyInstagramBridge2FA: (id: string, code: string) =>
    request<{ username: string; bridge_url: string; state: WorkspaceState }>(
      `/api/bridges/instagram/${id}/bridge/2fa`,
      {
        method: 'POST',
        body: JSON.stringify({ code }),
      }
    ),

  startWhatsAppQr: (id: string) =>
    request<{ qr_payload: string; state: WorkspaceState }>(
      `/api/bridges/whatsapp/${id}/qr/start`,
      {
        method: 'POST',
      }
    ),

  startWhatsAppPairingCode: (id: string, phone_number: string) =>
    request<{ pairing_code: string; phone_number: string; state: WorkspaceState }>(
      `/api/bridges/whatsapp/${id}/phone-code`,
      {
        method: 'POST',
        body: JSON.stringify({ phone_number }),
      }
    ),

  updateSettings: (patch: {
    classifier_settings?: Partial<ClassifierSettings>;
    max_cache_mb?: number;
    wa_bridge_url?: string;
    signal_bridge_url?: string;
    instagram_bridge_url?: string;
  }) =>
    request<{ state: WorkspaceState }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  pairP2PPeer: (payload: {
    device_name: string;
    platform: 'linux' | 'macos' | 'windows';
    transport: 'bluetooth' | 'lan_direct';
  }) =>
    request<{ state: WorkspaceState }>('/api/p2p/pair', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  syncP2PPeer: (peerId: string) =>
    request<{ state: WorkspaceState }>(`/api/p2p/${peerId}/sync`, {
      method: 'POST',
    }),

  importVCard: (files: string | string[]) =>
    request<{
      imported_count: number;
      updated_count: number;
      skipped_count: number;
      total_parsed: number;
      state: WorkspaceState;
    }>('/api/vcard/import', {
      method: 'POST',
      body: JSON.stringify(Array.isArray(files) ? { files } : { vcf: files }),
    }),
};

/**
 * ADR-004 Reply Routing Rule:
 * 1. If the active TopicThread has a pinned_channel_account_id, use it.
 * 2. Otherwise, use the channel_account_id of the most recently received incoming message
 *    in the active thread (or across the contact card if no incoming message in thread).
 * 3. Fallback to first enabled ChannelAccount matching the contact's primary endpoint.
 */
export function resolveDefaultReplyAccount(params: {
  activeThread: TopicThread | null;
  contactMessages: Message[];
  threadMessages: Message[];
  contactChannels: ChannelType[];
  accounts: ChannelAccount[];
}): { account: ChannelAccount | null; reason: 'pinned' | 'last_inbound' | 'fallback' } {
  const { activeThread, contactMessages, threadMessages, contactChannels, accounts } = params;
  const enabled = accounts.filter((a) => a.enabled);
  const pool = enabled.length > 0 ? enabled : accounts;

  if (activeThread?.pinned_channel_account_id) {
    const pinned = pool.find((a) => a.id === activeThread.pinned_channel_account_id);
    if (pinned) return { account: pinned, reason: 'pinned' };
  }

  const inboundThread = [...threadMessages]
    .reverse()
    .find((m) => m.direction === 'inbound');
  if (inboundThread) {
    const acc = pool.find((a) => a.id === inboundThread.channel_account_id);
    if (acc) return { account: acc, reason: 'last_inbound' };
  }

  const inboundContact = [...contactMessages]
    .reverse()
    .find((m) => m.direction === 'inbound');
  if (inboundContact) {
    const acc = pool.find((a) => a.id === inboundContact.channel_account_id);
    if (acc) return { account: acc, reason: 'last_inbound' };
  }

  for (const ch of contactChannels) {
    const match = pool.find((a) => a.channel_type === ch);
    if (match) return { account: match, reason: 'fallback' };
  }

  return { account: pool[0] ?? null, reason: 'fallback' };
}

export function formatTimeShort(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffHours = diffMs / 3_600_000;

  if (diffHours < 24 && date.getDate() === now.getDate()) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (diffHours < 168) {
    return date.toLocaleDateString([], { weekday: 'short' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
