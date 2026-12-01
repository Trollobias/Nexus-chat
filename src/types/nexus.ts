export type ChannelType = 'whatsapp' | 'email' | 'instagram' | 'signal' | 'telegram';
export type ContactKind = 'person' | 'group';
export type FolderKind = 'custom' | 'archive';
export type MessageDirection = 'inbound' | 'outbound';
export type DeliveryStatus = 'queued' | 'sent' | 'delivered' | 'failed';
export type CacheStatus = 'remote_only' | 'downloading' | 'cached';
export type ClassifierMode = 'auto_sort' | 'suggest_only';

export interface ContactCard {
  id: string;
  our_jid: string;
  contact_jid: string;
  kind: ContactKind;
  display_name: string;
  avatar_path: string | null;
  notes: string;
  is_draft: boolean;
  group_platform_bindings: string[];
  updated_at: string;
  lamport_clock: number;
}

export interface ContactEndpoint {
  id: string;
  contact_card_id: string;
  channel_type: ChannelType;
  endpoint_value: string;
  label: string;
  is_primary: boolean;
  verified: boolean;
  updated_at: string;
}

export interface AppFolder {
  id: string;
  our_jid: string;
  name: string;
  kind: FolderKind;
  is_system: boolean;
  is_expanded: boolean;
  sort_order: number;
  created_at: string;
}

export interface AppFolderContact {
  folder_id: string;
  our_jid: string;
  contact_jid: string;
  added_at: string;
}

export interface AppChatState {
  our_jid: string;
  chat_jid: string;
  unread_count: number;
  last_message_at: string | null;
  last_message_preview: string;
}

export type ChannelPairingMethod =
  | 'whatsapp_qr'
  | 'whatsapp_code'
  | 'imap_smtp'
  | 'mtproto_qr'
  | 'mtproto_phone'
  | 'bot_token'
  | 'signal_qr'
  | 'signal_register'
  | 'instagram_graph'
  | 'instagram_bridge';

export type ChannelPairingStep =
  | 'idle'
  | 'awaiting_qr'
  | 'awaiting_code'
  | 'awaiting_2fa'
  | 'connected'
  | 'error';

export interface ChannelAccount {
  id: string;
  channel_type: ChannelType;
  label: string;
  identifier: string;
  enabled: boolean;
  bridge_status: 'connected' | 'qr_pending' | 'disconnected';
  pairing_method?: ChannelPairingMethod;
  pairing_step?: ChannelPairingStep;
  bridge_url?: string;
  imap_host?: string;
  smtp_host?: string;
  password_hint?: string;
  pairing_code?: string;
  last_error?: string | null;
  qr_payload?: string;
  last_sync_at: string | null;
}

export interface TopicThread {
  id: string;
  contact_card_id: string;
  title: string;
  is_general: boolean;
  pinned_channel_account_id: string | null;
  keywords: string[];
  last_message_at: string;
  created_at: string;
}

export interface MediaAttachment {
  id: string;
  message_id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  remote_ref: string;
  local_cache_path: string | null;
  cache_status: CacheStatus;
}

export interface Message {
  id: string;
  canonical_dedup_key: string;
  contact_card_id: string;
  topic_thread_id: string;
  suggested_topic_thread_id: string | null;
  channel_account_id: string;
  channel_type: ChannelType;
  external_message_id: string;
  direction: MessageDirection;
  sender_endpoint: string;
  sender_display_name: string | null;
  subject: string | null;
  body_text: string;
  topic_confidence: number;
  classification_reason: string;
  delivery_status: DeliveryStatus;
  sent_at: string;
  lamport_clock: number;
  attachments: MediaAttachment[];
}

export interface P2PPeer {
  id: string;
  device_name: string;
  platform: 'linux' | 'macos' | 'windows';
  fingerprint: string;
  sas_code: string;
  transport: 'bluetooth' | 'lan_direct';
  paired_at: string;
  last_synced_at: string | null;
  contacts_synced: number;
  messages_synced: number;
}

export interface ClassifierSettings {
  mode: ClassifierMode;
  confidence_threshold: number;
  model_name: string;
}

export interface MediaCacheSettings {
  max_cache_mb: number;
  used_cache_bytes: number;
  cached_items_count: number;
}

export interface BridgeConfig {
  wa_bridge_url: string;
  wa_ingest_addr: string;
  wa_bridge_healthy: boolean;
  signal_bridge_url: string;
  instagram_bridge_url: string;
  secrets_persistent: boolean;
  telegram_env_configured: boolean;
  last_poll_note: string;
}

export interface HydratedContact {
  card: ContactCard;
  endpoints: ContactEndpoint[];
  folder_ids: string[];
  chat_state: AppChatState;
  channels: ChannelType[];
}

export type RootProjectionRow =
  | {
      row_type: 'folder';
      folder: AppFolder;
      member_count: number;
      unread_count: number;
    }
  | {
      row_type: 'folder_contact';
      folder_id: string;
      contact: HydratedContact;
    }
  | {
      row_type: 'root_contact';
      contact: HydratedContact;
    };

export interface WorkspaceState {
  our_jid: string;
  device_fingerprint: string;
  folders: AppFolder[];
  folder_contacts: AppFolderContact[];
  contacts: HydratedContact[];
  root_projection: RootProjectionRow[];
  threads: TopicThread[];
  messages: Message[];
  channel_accounts: ChannelAccount[];
  p2p_peers: P2PPeer[];
  classifier_settings: ClassifierSettings;
  media_cache: MediaCacheSettings;
  bridge_config: BridgeConfig;
}
