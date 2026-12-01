import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AppChatState,
  AppFolder,
  AppFolderContact,
  BridgeConfig,
  ChannelAccount,
  ChannelPairingMethod,
  ChannelPairingStep,
  ChannelType,
  ClassifierSettings,
  ContactCard,
  ContactEndpoint,
  DeliveryStatus,
  HydratedContact,
  MediaAttachment,
  MediaCacheSettings,
  Message,
  P2PPeer,
  RootProjectionRow,
  TopicThread,
  WorkspaceState,
} from '../src/types/nexus.ts';
import { classifyMessageLocally, normalizeEmailSubject, tokenizeText } from './classifier.ts';
import { isSecretsPersistenceEnabled } from './bridges/secrets.ts';
import { exportContactsToVCard, maybeDecodeQuotedPrintable, parseVCardText } from './vcard.ts';

export interface ChannelInboundInput {
  channel_type: ChannelType;
  channel_account_id?: string;
  sender_endpoint: string;
  sender_display_name?: string;
  group_jid?: string;
  group_name?: string;
  subject?: string | null;
  body_text: string;
  external_message_id?: string;
  attachment?: { filename: string; mime_type: string; size_bytes: number } | null;
}

interface PersistedDb {
  our_jid: string;
  device_fingerprint: string;
  lamport_clock: number;
  contact_cards: ContactCard[];
  contact_endpoints: ContactEndpoint[];
  app_folders: AppFolder[];
  app_folder_contacts: AppFolderContact[];
  app_chat_state: AppChatState[];
  channel_accounts: ChannelAccount[];
  topic_threads: TopicThread[];
  messages: Message[];
  p2p_peers: P2PPeer[];
  classifier_settings: ClassifierSettings;
  max_cache_mb: number;
  bridge_config: BridgeConfig;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'nexus-store.json');

function nowIso(offsetMinutes = 0): string {
  return new Date(Date.now() + offsetMinutes * 60_000).toISOString();
}

function generateFingerprint(): string {
  return `ed25519:${crypto.randomBytes(2).toString('hex').toUpperCase()}:${crypto.randomBytes(2).toString('hex').toUpperCase()}:${crypto.randomBytes(2).toString('hex').toUpperCase()}:${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

function createInitialDb(): PersistedDb {
  const ourJid = 'local@nexus.desktop';
  const ts = nowIso();

  const folders: AppFolder[] = [
    {
      id: 'fld-archive',
      our_jid: ourJid,
      name: 'Archive',
      kind: 'archive',
      is_system: true,
      is_expanded: false,
      sort_order: 999,
      created_at: ts,
    },
  ];

  return {
    our_jid: ourJid,
    device_fingerprint: generateFingerprint(),
    lamport_clock: 1,
    contact_cards: [],
    contact_endpoints: [],
    app_folders: folders,
    app_folder_contacts: [],
    app_chat_state: [],
    channel_accounts: [],
    topic_threads: [],
    messages: [],
    p2p_peers: [],
    classifier_settings: {
      mode: 'auto_sort',
      confidence_threshold: 0.55,
      model_name: 'all-MiniLM-L6-v2 (Local ONNX)',
    },
    max_cache_mb: 512,
    bridge_config: {
      wa_bridge_url: 'http://127.0.0.1:8787',
      wa_ingest_addr: '127.0.0.1:8788',
      wa_bridge_healthy: false,
      signal_bridge_url: process.env.SIGNAL_BRIDGE_URL?.trim() || 'http://127.0.0.1:8080',
      instagram_bridge_url: process.env.INSTAGRAM_BRIDGE_URL?.trim() || 'http://127.0.0.1:8790',
      secrets_persistent: isSecretsPersistenceEnabled(),
      telegram_env_configured: Boolean(
        process.env.TELEGRAM_API_ID && process.env.TELEGRAM_API_HASH
      ),
      last_poll_note: 'Local ingest endpoints ready on /api/ingest/{whatsapp,signal,telegram}',
    },
  };
}

class NexusStore {
  private db: PersistedDb;

  constructor() {
    this.db = this.load();
  }

  private load(): PersistedDb {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DB_FILE)) {
      try {
        const raw = fs.readFileSync(DB_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as PersistedDb;
        let repaired = false;
        for (const card of parsed.contact_cards ?? []) {
          const decodedName = maybeDecodeQuotedPrintable(card.display_name).trim();
          if (decodedName && decodedName !== card.display_name) {
            card.display_name = decodedName;
            repaired = true;
          }
          if (card.notes) {
            const decodedNotes = maybeDecodeQuotedPrintable(card.notes).trim();
            if (decodedNotes !== card.notes) {
              card.notes = decodedNotes;
              repaired = true;
            }
          }
        }
        if (repaired) {
          this.saveSync(parsed);
        }
        return parsed;
      } catch {
        const fresh = createInitialDb();
        this.saveSync(fresh);
        return fresh;
      }
    }
    const fresh = createInitialDb();
    this.saveSync(fresh);
    return fresh;
  }

  private saveSync(data: PersistedDb = this.db): void {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmp = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmp, DB_FILE);
  }

  private nextClock(): number {
    this.db.lamport_clock += 1;
    return this.db.lamport_clock;
  }

  private hydrateContacts(): HydratedContact[] {
    const endpointsByCard = new Map<string, ContactEndpoint[]>();
    for (const ep of this.db.contact_endpoints) {
      const list = endpointsByCard.get(ep.contact_card_id) ?? [];
      list.push(ep);
      endpointsByCard.set(ep.contact_card_id, list);
    }

    const foldersByJid = new Map<string, string[]>();
    for (const fc of this.db.app_folder_contacts) {
      const list = foldersByJid.get(fc.contact_jid) ?? [];
      list.push(fc.folder_id);
      foldersByJid.set(fc.contact_jid, list);
    }

    const chatStateByJid = new Map<string, AppChatState>();
    for (const cs of this.db.app_chat_state) {
      chatStateByJid.set(cs.chat_jid, cs);
    }

    return this.db.contact_cards
      .map((card) => {
        const eps = endpointsByCard.get(card.id) ?? [];
        const folderIds = foldersByJid.get(card.contact_jid) ?? [];
        const chatState = chatStateByJid.get(card.contact_jid) ?? {
          our_jid: this.db.our_jid,
          chat_jid: card.contact_jid,
          unread_count: 0,
          last_message_at: null,
          last_message_preview: '',
        };
        const channels = Array.from(new Set(eps.map((e) => e.channel_type)));
        return {
          card,
          endpoints: eps,
          folder_ids: folderIds,
          chat_state: chatState,
          channels,
        };
      })
      .sort((a, b) => {
        const ta = a.chat_state.last_message_at ?? a.card.updated_at;
        const tb = b.chat_state.last_message_at ?? b.card.updated_at;
        return tb.localeCompare(ta);
      });
  }

  private buildRootProjection(contacts: HydratedContact[]): RootProjectionRow[] {
    const rows: RootProjectionRow[] = [];
    const contactByJid = new Map(contacts.map((c) => [c.card.contact_jid, c]));

    const sortedFolders = [...this.db.app_folders].sort((a, b) => {
      if (a.is_system !== b.is_system) return a.is_system ? 1 : -1;
      return a.sort_order - b.sort_order;
    });

    // 1. Folders appear on the root level; when is_expanded = true, project member contacts directly beneath
    for (const folder of sortedFolders) {
      const memberLinks = this.db.app_folder_contacts.filter(
        (fc) => fc.folder_id === folder.id
      );
      const members = memberLinks
        .map((link) => contactByJid.get(link.contact_jid))
        .filter((c): c is HydratedContact => Boolean(c))
        .sort((a, b) => {
          const ta = a.chat_state.last_message_at ?? a.card.updated_at;
          const tb = b.chat_state.last_message_at ?? b.card.updated_at;
          return tb.localeCompare(ta);
        });

      const aggregatedUnread = members.reduce(
        (sum, m) => sum + m.chat_state.unread_count,
        0
      );

      rows.push({
        row_type: 'folder',
        folder,
        member_count: members.length,
        unread_count: aggregatedUnread,
      });

      if (folder.is_expanded) {
        for (const member of members) {
          rows.push({
            row_type: 'folder_contact',
            folder_id: folder.id,
            contact: member,
          });
        }
      }
    }

    // 2. Unassigned contacts (no rows in app_folder_contacts) appear on the root level
    for (const contact of contacts) {
      if (contact.folder_ids.length === 0) {
        rows.push({
          row_type: 'root_contact',
          contact,
        });
      }
    }

    return rows;
  }

  private computeMediaCacheStats(): MediaCacheSettings {
    let usedBytes = 0;
    let cachedCount = 0;
    for (const msg of this.db.messages) {
      for (const att of msg.attachments) {
        if (att.cache_status === 'cached') {
          usedBytes += att.size_bytes;
          cachedCount += 1;
        }
      }
    }
    return {
      max_cache_mb: this.db.max_cache_mb,
      used_cache_bytes: usedBytes,
      cached_items_count: cachedCount,
    };
  }

  getWorkspaceState(): WorkspaceState {
    const contacts = this.hydrateContacts();
    const rootProjection = this.buildRootProjection(contacts);
    return {
      our_jid: this.db.our_jid,
      device_fingerprint: this.db.device_fingerprint,
      folders: [...this.db.app_folders].sort((a, b) => {
        if (a.is_system !== b.is_system) return a.is_system ? 1 : -1;
        return a.sort_order - b.sort_order;
      }),
      folder_contacts: this.db.app_folder_contacts,
      contacts,
      root_projection: rootProjection,
      threads: [...this.db.topic_threads].sort((a, b) =>
        a.last_message_at.localeCompare(b.last_message_at)
      ),
      messages: [...this.db.messages].sort((a, b) =>
        a.sent_at.localeCompare(b.sent_at)
      ),
      channel_accounts: this.db.channel_accounts,
      p2p_peers: this.db.p2p_peers,
      classifier_settings: this.db.classifier_settings,
      media_cache: this.computeMediaCacheStats(),
      bridge_config: {
        ...this.db.bridge_config,
        signal_bridge_url:
          this.db.bridge_config.signal_bridge_url ||
          process.env.SIGNAL_BRIDGE_URL?.trim() ||
          'http://127.0.0.1:8080',
        instagram_bridge_url:
          this.db.bridge_config.instagram_bridge_url ||
          process.env.INSTAGRAM_BRIDGE_URL?.trim() ||
          'http://127.0.0.1:8790',
        secrets_persistent: isSecretsPersistenceEnabled(),
        telegram_env_configured: Boolean(
          process.env.TELEGRAM_API_ID && process.env.TELEGRAM_API_HASH
        ),
      },
    };
  }

  createFolder(name: string): AppFolder {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Folder name is required');
    const maxSort = this.db.app_folders
      .filter((f) => !f.is_system)
      .reduce((m, f) => Math.max(m, f.sort_order), 0);

    const folder: AppFolder = {
      id: `fld-${crypto.randomUUID().slice(0, 8)}`,
      our_jid: this.db.our_jid,
      name: trimmed,
      kind: 'custom',
      is_system: false,
      is_expanded: true,
      sort_order: maxSort + 1,
      created_at: nowIso(),
    };
    this.db.app_folders.push(folder);
    this.saveSync();
    return folder;
  }

  updateFolder(id: string, patch: { name?: string; is_expanded?: boolean }): AppFolder {
    const folder = this.db.app_folders.find((f) => f.id === id);
    if (!folder) throw new Error('Folder not found');
    if (typeof patch.is_expanded === 'boolean') {
      folder.is_expanded = patch.is_expanded;
    }
    if (typeof patch.name === 'string' && !folder.is_system) {
      const trimmed = patch.name.trim();
      if (trimmed) folder.name = trimmed;
    }
    this.saveSync();
    return folder;
  }

  deleteFolder(id: string): void {
    const folder = this.db.app_folders.find((f) => f.id === id);
    if (!folder) throw new Error('Folder not found');
    if (folder.is_system || folder.kind === 'archive') {
      throw new Error('System Archive folder cannot be deleted');
    }
    this.db.app_folders = this.db.app_folders.filter((f) => f.id !== id);
    this.db.app_folder_contacts = this.db.app_folder_contacts.filter(
      (fc) => fc.folder_id !== id
    );
    this.saveSync();
  }

  setContactFolders(contactId: string, folderIds: string[]): void {
    const card = this.db.contact_cards.find((c) => c.id === contactId);
    if (!card) throw new Error('Contact not found');
    const validFolderIds = new Set(this.db.app_folders.map((f) => f.id));
    const uniqueTarget = Array.from(
      new Set(folderIds.filter((fid) => validFolderIds.has(fid)))
    );

    this.db.app_folder_contacts = this.db.app_folder_contacts.filter(
      (fc) => fc.contact_jid !== card.contact_jid
    );

    const ts = nowIso();
    for (const fid of uniqueTarget) {
      this.db.app_folder_contacts.push({
        folder_id: fid,
        our_jid: this.db.our_jid,
        contact_jid: card.contact_jid,
        added_at: ts,
      });
    }
    this.saveSync();
  }

  markContactRead(contactId: string): void {
    const card = this.db.contact_cards.find((c) => c.id === contactId);
    if (!card) return;
    const state = this.db.app_chat_state.find(
      (cs) => cs.chat_jid === card.contact_jid
    );
    if (state && state.unread_count > 0) {
      state.unread_count = 0;
      this.saveSync();
    }
  }

  createContact(input: {
    display_name: string;
    kind: 'person' | 'group';
    notes?: string;
    endpoints: Array<{ channel_type: ChannelType; endpoint_value: string; label?: string }>;
    folder_ids?: string[];
  }): ContactCard {
    const name = input.display_name.trim();
    if (!name) throw new Error('Display name is required');
    const id = `cnt-${crypto.randomUUID().slice(0, 8)}`;
    const primaryEp = input.endpoints[0]?.endpoint_value?.trim() || id;
    const contactJid =
      input.kind === 'group' && !primaryEp.includes('@')
        ? `${primaryEp.replace(/\W+/g, '')}@g.us`
        : primaryEp;

    const ts = nowIso();
    const card: ContactCard = {
      id,
      our_jid: this.db.our_jid,
      contact_jid: contactJid,
      kind: input.kind,
      display_name: name,
      avatar_path: null,
      notes: input.notes ?? '',
      is_draft: false,
      group_platform_bindings: input.kind === 'group' ? [contactJid] : [],
      updated_at: ts,
      lamport_clock: this.nextClock(),
    };
    this.db.contact_cards.push(card);

    for (let i = 0; i < input.endpoints.length; i++) {
      const ep = input.endpoints[i];
      if (!ep.endpoint_value.trim()) continue;
      this.db.contact_endpoints.push({
        id: `ep-${crypto.randomUUID().slice(0, 8)}`,
        contact_card_id: id,
        channel_type: ep.channel_type,
        endpoint_value: ep.endpoint_value.trim(),
        label: ep.label?.trim() || ep.channel_type,
        is_primary: i === 0,
        verified: true,
        updated_at: ts,
      });
    }

    this.db.topic_threads.push({
      id: `thr-${crypto.randomUUID().slice(0, 8)}`,
      contact_card_id: id,
      title: 'General',
      is_general: true,
      pinned_channel_account_id: null,
      keywords: [],
      last_message_at: ts,
      created_at: ts,
    });

    this.db.app_chat_state.push({
      our_jid: this.db.our_jid,
      chat_jid: contactJid,
      unread_count: 0,
      last_message_at: null,
      last_message_preview: '',
    });

    if (input.folder_ids && input.folder_ids.length > 0) {
      this.setContactFolders(id, input.folder_ids);
    } else {
      this.saveSync();
    }
    return card;
  }

  updateContact(
    contactId: string,
    patch: {
      display_name?: string;
      notes?: string;
      endpoints?: Array<{ channel_type: ChannelType; endpoint_value: string; label?: string }>;
    }
  ): ContactCard {
    const card = this.db.contact_cards.find((c) => c.id === contactId);
    if (!card) throw new Error('Contact not found');
    const ts = nowIso();
    if (typeof patch.display_name === 'string' && patch.display_name.trim()) {
      card.display_name = patch.display_name.trim();
    }
    if (typeof patch.notes === 'string') {
      card.notes = patch.notes;
    }
    if (Array.isArray(patch.endpoints)) {
      this.db.contact_endpoints = this.db.contact_endpoints.filter(
        (ep) => ep.contact_card_id !== contactId
      );
      patch.endpoints.forEach((ep, idx) => {
        if (!ep.endpoint_value.trim()) return;
        this.db.contact_endpoints.push({
          id: `ep-${crypto.randomUUID().slice(0, 8)}`,
          contact_card_id: contactId,
          channel_type: ep.channel_type,
          endpoint_value: ep.endpoint_value.trim(),
          label: ep.label?.trim() || ep.channel_type,
          is_primary: idx === 0,
          verified: true,
          updated_at: ts,
        });
      });
    }
    card.updated_at = ts;
    card.lamport_clock = this.nextClock();
    this.saveSync();
    return card;
  }

  resolveDraft(
    draftId: string,
    action: { mode: 'promote'; display_name: string } | { mode: 'merge'; target_contact_id: string }
  ): string {
    const draft = this.db.contact_cards.find((c) => c.id === draftId);
    if (!draft) throw new Error('Draft contact not found');

    if (action.mode === 'promote') {
      draft.is_draft = false;
      if (action.display_name.trim()) {
        draft.display_name = action.display_name.trim();
      }
      draft.updated_at = nowIso();
      draft.lamport_clock = this.nextClock();
      this.saveSync();
      return draft.id;
    }

    const target = this.db.contact_cards.find((c) => c.id === action.target_contact_id);
    if (!target || target.id === draft.id) throw new Error('Target contact not found');

    // Relink endpoints
    for (const ep of this.db.contact_endpoints) {
      if (ep.contact_card_id === draft.id) {
        ep.contact_card_id = target.id;
        ep.is_primary = false;
        ep.verified = true;
      }
    }

    // Relink non-general threads; move general messages into target's General thread
    const targetGeneral = this.db.topic_threads.find(
      (t) => t.contact_card_id === target.id && t.is_general
    );
    const draftThreads = this.db.topic_threads.filter((t) => t.contact_card_id === draft.id);
    for (const dt of draftThreads) {
      if (dt.is_general && targetGeneral) {
        for (const msg of this.db.messages) {
          if (msg.topic_thread_id === dt.id) {
            msg.topic_thread_id = targetGeneral.id;
            msg.contact_card_id = target.id;
          }
        }
      } else {
        dt.contact_card_id = target.id;
      }
    }
    this.db.topic_threads = this.db.topic_threads.filter(
      (t) => !(t.contact_card_id === draft.id && t.is_general && targetGeneral)
    );

    // Relink any remaining messages
    for (const msg of this.db.messages) {
      if (msg.contact_card_id === draft.id) {
        msg.contact_card_id = target.id;
      }
    }

    // Merge chat_state unread & preview
    const draftState = this.db.app_chat_state.find((s) => s.chat_jid === draft.contact_jid);
    const targetState = this.db.app_chat_state.find((s) => s.chat_jid === target.contact_jid);
    if (draftState && targetState) {
      targetState.unread_count += draftState.unread_count;
      if (
        draftState.last_message_at &&
        (!targetState.last_message_at || draftState.last_message_at > targetState.last_message_at)
      ) {
        targetState.last_message_at = draftState.last_message_at;
        targetState.last_message_preview = draftState.last_message_preview;
      }
    }

    // Remove draft record & folder/chat_state links
    this.db.app_folder_contacts = this.db.app_folder_contacts.filter(
      (fc) => fc.contact_jid !== draft.contact_jid
    );
    this.db.app_chat_state = this.db.app_chat_state.filter(
      (cs) => cs.chat_jid !== draft.contact_jid
    );
    this.db.contact_cards = this.db.contact_cards.filter((c) => c.id !== draft.id);

    target.updated_at = nowIso();
    target.lamport_clock = this.nextClock();
    this.saveSync();
    return target.id;
  }

  deleteContact(contactId: string): void {
    const card = this.db.contact_cards.find((c) => c.id === contactId);
    if (!card) return;
    this.db.contact_cards = this.db.contact_cards.filter((c) => c.id !== contactId);
    this.db.contact_endpoints = this.db.contact_endpoints.filter(
      (ep) => ep.contact_card_id !== contactId
    );
    this.db.topic_threads = this.db.topic_threads.filter(
      (t) => t.contact_card_id !== contactId
    );
    this.db.messages = this.db.messages.filter((m) => m.contact_card_id !== contactId);
    this.db.app_folder_contacts = this.db.app_folder_contacts.filter(
      (fc) => fc.contact_jid !== card.contact_jid
    );
    this.db.app_chat_state = this.db.app_chat_state.filter(
      (cs) => cs.chat_jid !== card.contact_jid
    );
    this.saveSync();
  }

  createTopicThread(contactId: string, title: string): TopicThread {
    const card = this.db.contact_cards.find((c) => c.id === contactId);
    if (!card) throw new Error('Contact not found');
    const clean = title.trim();
    if (!clean) throw new Error('Thread title is required');
    const ts = nowIso();
    const thread: TopicThread = {
      id: `thr-${crypto.randomUUID().slice(0, 8)}`,
      contact_card_id: contactId,
      title: clean,
      is_general: false,
      pinned_channel_account_id: null,
      keywords: tokenizeText(clean),
      last_message_at: ts,
      created_at: ts,
    };
    this.db.topic_threads.push(thread);
    this.saveSync();
    return thread;
  }

  updateTopicThread(
    threadId: string,
    patch: { title?: string; pinned_channel_account_id?: string | null }
  ): TopicThread {
    const thread = this.db.topic_threads.find((t) => t.id === threadId);
    if (!thread) throw new Error('Thread not found');
    if (typeof patch.title === 'string' && !thread.is_general && patch.title.trim()) {
      thread.title = patch.title.trim();
      thread.keywords = Array.from(
        new Set([...thread.keywords, ...tokenizeText(thread.title)])
      );
    }
    if (patch.pinned_channel_account_id !== undefined) {
      thread.pinned_channel_account_id = patch.pinned_channel_account_id;
    }
    this.saveSync();
    return thread;
  }

  mergeTopicThreads(sourceThreadId: string, targetThreadId: string): void {
    const src = this.db.topic_threads.find((t) => t.id === sourceThreadId);
    const dst = this.db.topic_threads.find((t) => t.id === targetThreadId);
    if (!src || !dst || src.id === dst.id) throw new Error('Invalid threads to merge');
    if (src.is_general) throw new Error('Cannot merge General thread away');

    for (const msg of this.db.messages) {
      if (msg.topic_thread_id === src.id) {
        msg.topic_thread_id = dst.id;
      }
    }
    dst.keywords = Array.from(new Set([...dst.keywords, ...src.keywords]));
    if (src.last_message_at > dst.last_message_at) {
      dst.last_message_at = src.last_message_at;
    }
    this.db.topic_threads = this.db.topic_threads.filter((t) => t.id !== src.id);
    this.saveSync();
  }

  sendMessage(input: {
    contact_card_id: string;
    topic_thread_id: string;
    channel_account_id: string;
    body_text: string;
    subject?: string | null;
  }): Message {
    const card = this.db.contact_cards.find((c) => c.id === input.contact_card_id);
    const account = this.db.channel_accounts.find(
      (a) => a.id === input.channel_account_id
    );
    if (!card || !account) throw new Error('Invalid contact or channel account');
    const body = input.body_text.trim();
    if (!body) throw new Error('Message text is empty');

    const thread =
      this.db.topic_threads.find((t) => t.id === input.topic_thread_id) ??
      this.db.topic_threads.find(
        (t) => t.contact_card_id === card.id && t.is_general
      );
    if (!thread) throw new Error('Topic thread not found');

    const ts = nowIso();
    const extId = `out-${crypto.randomUUID().slice(0, 8)}`;
    const msg: Message = {
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      canonical_dedup_key: `${account.channel_type}:${account.id}:${extId}`,
      contact_card_id: card.id,
      topic_thread_id: thread.id,
      suggested_topic_thread_id: null,
      channel_account_id: account.id,
      channel_type: account.channel_type,
      external_message_id: extId,
      direction: 'outbound',
      sender_endpoint: account.identifier,
      sender_display_name: 'You',
      subject:
        account.channel_type === 'email'
          ? input.subject?.trim() || (thread.is_general ? 'Message from Nexus Chat' : `Re: ${thread.title}`)
          : null,
      body_text: body,
      topic_confidence: 1.0,
      classification_reason: 'Sent directly in thread',
      delivery_status: 'delivered',
      sent_at: ts,
      lamport_clock: this.nextClock(),
      attachments: [],
    };

    this.db.messages.push(msg);
    thread.last_message_at = ts;
    card.updated_at = ts;
    card.lamport_clock = msg.lamport_clock;

    const cs = this.db.app_chat_state.find((s) => s.chat_jid === card.contact_jid);
    if (cs) {
      cs.last_message_at = ts;
      cs.last_message_preview = `You: ${body.slice(0, 96)}`;
      cs.unread_count = 0;
    }

    this.saveSync();
    return msg;
  }

  setMessageDeliveryStatus(
    messageId: string,
    status: DeliveryStatus,
    externalId?: string
  ): Message | null {
    const msg = this.db.messages.find((m) => m.id === messageId);
    if (!msg) return null;
    msg.delivery_status = status;
    if (externalId) {
      msg.external_message_id = externalId;
      msg.canonical_dedup_key = `${msg.channel_type}:${msg.channel_account_id}:${externalId}`;
    }
    this.saveSync();
    return msg;
  }

  resolveOutboundRecipient(
    contactCardId: string,
    channelType: ChannelType
  ): { target: string | null; is_group: boolean } {
    const card = this.db.contact_cards.find((c) => c.id === contactCardId);
    if (!card) return { target: null, is_group: false };
    const ep = this.db.contact_endpoints.find(
      (e) => e.contact_card_id === contactCardId && e.channel_type === channelType
    );
    if (ep?.endpoint_value) {
      return { target: ep.endpoint_value, is_group: card.kind === 'group' };
    }
    if (card.kind === 'group' && card.contact_jid) {
      return { target: card.contact_jid, is_group: true };
    }
    return { target: null, is_group: card.kind === 'group' };
  }

  reassignMessageThread(messageId: string, targetThreadId: string): Message {
    const msg = this.db.messages.find((m) => m.id === messageId);
    const thread = this.db.topic_threads.find((t) => t.id === targetThreadId);
    if (!msg || !thread) throw new Error('Message or thread not found');

    msg.topic_thread_id = thread.id;
    msg.classification_reason = 'Reassigned by user (local prototype updated)';
    msg.topic_confidence = 1.0;

    // Feedback loop: add message tokens into target thread keywords
    if (!thread.is_general) {
      const tokens = tokenizeText(`${msg.subject ?? ''} ${msg.body_text}`).slice(0, 6);
      thread.keywords = Array.from(new Set([...thread.keywords, ...tokens]));
    }
    if (msg.sent_at > thread.last_message_at) {
      thread.last_message_at = msg.sent_at;
    }

    this.saveSync();
    return msg;
  }

  splitMessageToNewThread(messageId: string, newTitle: string): { thread: TopicThread; message: Message } {
    const msg = this.db.messages.find((m) => m.id === messageId);
    if (!msg) throw new Error('Message not found');
    const clean = newTitle.trim();
    if (!clean) throw new Error('Topic title is required');

    const thread: TopicThread = {
      id: `thr-${crypto.randomUUID().slice(0, 8)}`,
      contact_card_id: msg.contact_card_id,
      title: clean,
      is_general: false,
      pinned_channel_account_id: null,
      keywords: Array.from(
        new Set([...tokenizeText(clean), ...tokenizeText(msg.body_text).slice(0, 5)])
      ),
      last_message_at: msg.sent_at,
      created_at: nowIso(),
    };
    this.db.topic_threads.push(thread);
    msg.topic_thread_id = thread.id;
    msg.classification_reason = 'Split into new topic thread';
    msg.topic_confidence = 1.0;
    this.saveSync();
    return { thread, message: msg };
  }

  cacheMediaAttachment(attachmentId: string): MediaAttachment {
    for (const msg of this.db.messages) {
      const att = msg.attachments.find((a) => a.id === attachmentId);
      if (att) {
        const stats = this.computeMediaCacheStats();
        const maxBytes = this.db.max_cache_mb * 1024 * 1024;
        if (att.cache_status !== 'cached' && stats.used_cache_bytes + att.size_bytes > maxBytes) {
          throw new Error(
            `Media cache cap (${this.db.max_cache_mb} MB) exceeded. Purge cache or raise limit in Settings.`
          );
        }
        att.cache_status = 'cached';
        att.local_cache_path = `/cache/media/${att.filename}`;
        this.saveSync();
        return att;
      }
    }
    throw new Error('Attachment not found');
  }

  purgeMediaCache(): number {
    let cleared = 0;
    for (const msg of this.db.messages) {
      for (const att of msg.attachments) {
        if (att.cache_status === 'cached') {
          att.cache_status = 'remote_only';
          att.local_cache_path = null;
          cleared += 1;
        }
      }
    }
    this.saveSync();
    return cleared;
  }

  ingestInboundMessage(input: ChannelInboundInput): {
    message: Message;
    contact_id: string;
    created_draft: boolean;
    deduplicated: boolean;
  } {
    let account =
      this.db.channel_accounts.find((a) => a.id === input.channel_account_id) ??
      this.db.channel_accounts.find((a) => a.channel_type === input.channel_type && a.enabled) ??
      this.db.channel_accounts.find((a) => a.channel_type === input.channel_type);

    if (!account) {
      account = this.addChannelAccount({
        channel_type: input.channel_type,
        label: `Local ${input.channel_type.charAt(0).toUpperCase() + input.channel_type.slice(1)} Bridge`,
        identifier: 'local-bridge',
      });
      account.bridge_status = 'connected';
    }

    const extId = input.external_message_id || `in-${crypto.randomUUID().slice(0, 8)}`;
    const dedupKey = `${input.channel_type}:${account.id}:${extId}`;

    const existingDup = this.db.messages.find((m) => m.canonical_dedup_key === dedupKey);
    if (existingDup) {
      return {
        message: existingDup,
        contact_id: existingDup.contact_card_id,
        created_draft: false,
        deduplicated: true,
      };
    }

    const ts = nowIso();
    let targetCard: ContactCard | undefined;
    let createdDraft = false;

    if (input.group_jid) {
      targetCard = this.db.contact_cards.find(
        (c) =>
          c.kind === 'group' &&
          (c.contact_jid === input.group_jid ||
            c.group_platform_bindings.some((b) => b.includes(input.group_jid!)))
      );
      if (!targetCard) {
        targetCard = this.createContact({
          display_name: input.group_name || input.group_jid,
          kind: 'group',
          endpoints: [
            {
              channel_type: input.channel_type,
              endpoint_value: input.group_jid,
              label: `${input.channel_type} Group`,
            },
          ],
        });
      }
    } else {
      const normalizedEp = input.sender_endpoint.trim().toLowerCase();
      const matchedEp = this.db.contact_endpoints.find(
        (ep) =>
          ep.channel_type === input.channel_type &&
          ep.endpoint_value.trim().toLowerCase() === normalizedEp
      );
      if (matchedEp) {
        targetCard = this.db.contact_cards.find((c) => c.id === matchedEp.contact_card_id);
      }

      if (!targetCard) {
        createdDraft = true;
        const draftId = `cnt-${crypto.randomUUID().slice(0, 8)}`;
        const draftJid =
          input.channel_type === 'whatsapp' && !input.sender_endpoint.includes('@')
            ? `${input.sender_endpoint.replace(/\D+/g, '')}@s.whatsapp.net`
            : input.channel_type === 'signal' || input.channel_type === 'telegram'
              ? `${input.channel_type}:${input.sender_endpoint.trim()}`
              : input.sender_endpoint.trim();

        targetCard = {
          id: draftId,
          our_jid: this.db.our_jid,
          contact_jid: draftJid,
          kind: 'person',
          display_name: input.sender_display_name?.trim() || input.sender_endpoint.trim(),
          avatar_path: null,
          notes: `Auto-created Draft Contact Card from ${input.channel_type} inbound message.`,
          is_draft: true,
          group_platform_bindings: [],
          updated_at: ts,
          lamport_clock: this.nextClock(),
        };
        this.db.contact_cards.push(targetCard);
        this.db.contact_endpoints.push({
          id: `ep-${crypto.randomUUID().slice(0, 8)}`,
          contact_card_id: draftId,
          channel_type: input.channel_type,
          endpoint_value: input.sender_endpoint.trim(),
          label: `Unknown ${input.channel_type}`,
          is_primary: true,
          verified: false,
          updated_at: ts,
        });
        this.db.topic_threads.push({
          id: `thr-${crypto.randomUUID().slice(0, 8)}`,
          contact_card_id: draftId,
          title: 'General',
          is_general: true,
          pinned_channel_account_id: null,
          keywords: [],
          last_message_at: ts,
          created_at: ts,
        });
        this.db.app_chat_state.push({
          our_jid: this.db.our_jid,
          chat_jid: draftJid,
          unread_count: 0,
          last_message_at: null,
          last_message_preview: '',
        });
      }
    }

    // If email has a brand-new subject not matching existing threads and auto-sort is enabled, create a topic thread
    const threadsForContact = this.db.topic_threads.filter(
      (t) => t.contact_card_id === targetCard!.id
    );
    const messagesForContact = this.db.messages.filter(
      (m) => m.contact_card_id === targetCard!.id
    );

    const cleanSubject = normalizeEmailSubject(input.subject);
    if (
      cleanSubject &&
      this.db.classifier_settings.mode === 'auto_sort' &&
      !threadsForContact.some((t) => t.title.toLowerCase() === cleanSubject.toLowerCase())
    ) {
      const newThread: TopicThread = {
        id: `thr-${crypto.randomUUID().slice(0, 8)}`,
        contact_card_id: targetCard.id,
        title: cleanSubject,
        is_general: false,
        pinned_channel_account_id: null,
        keywords: tokenizeText(cleanSubject),
        last_message_at: ts,
        created_at: ts,
      };
      this.db.topic_threads.push(newThread);
      threadsForContact.push(newThread);
    }

    const classification = classifyMessageLocally({
      bodyText: input.body_text,
      subject: input.subject,
      threadsForContact,
      messagesForContact,
      settings: this.db.classifier_settings,
    });

    const msgId = `msg-${crypto.randomUUID().slice(0, 8)}`;
    const attachments: MediaAttachment[] = input.attachment
      ? [
          {
            id: `att-${crypto.randomUUID().slice(0, 8)}`,
            message_id: msgId,
            filename: input.attachment.filename,
            mime_type: input.attachment.mime_type,
            size_bytes: input.attachment.size_bytes,
            remote_ref: `${input.channel_type}://media/${extId}/${input.attachment.filename}`,
            local_cache_path: null,
            cache_status: 'remote_only',
          },
        ]
      : [];

    const msg: Message = {
      id: msgId,
      canonical_dedup_key: dedupKey,
      contact_card_id: targetCard.id,
      topic_thread_id: classification.assignedThreadId,
      suggested_topic_thread_id: classification.suggestedThreadId,
      channel_account_id: account.id,
      channel_type: input.channel_type,
      external_message_id: extId,
      direction: 'inbound',
      sender_endpoint: input.sender_endpoint.trim(),
      sender_display_name: input.sender_display_name?.trim() || targetCard.display_name,
      subject: input.subject ?? null,
      body_text: input.body_text.trim(),
      topic_confidence: classification.confidence,
      classification_reason: classification.reason,
      delivery_status: 'delivered',
      sent_at: ts,
      lamport_clock: this.nextClock(),
      attachments,
    };

    this.db.messages.push(msg);

    const assignedThread = this.db.topic_threads.find(
      (t) => t.id === classification.assignedThreadId
    );
    if (assignedThread) {
      assignedThread.last_message_at = ts;
    }

    targetCard.updated_at = ts;
    targetCard.lamport_clock = msg.lamport_clock;

    let cs = this.db.app_chat_state.find((s) => s.chat_jid === targetCard!.contact_jid);
    if (!cs) {
      cs = {
        our_jid: this.db.our_jid,
        chat_jid: targetCard.contact_jid,
        unread_count: 0,
        last_message_at: null,
        last_message_preview: '',
      };
      this.db.app_chat_state.push(cs);
    }
    cs.unread_count += 1;
    cs.last_message_at = ts;
    cs.last_message_preview =
      targetCard.kind === 'group' && msg.sender_display_name
        ? `${msg.sender_display_name}: ${msg.body_text.slice(0, 80)}`
        : msg.body_text.slice(0, 96);

    account.last_sync_at = ts;

    this.saveSync();
    return {
      message: msg,
      contact_id: targetCard.id,
      created_draft: createdDraft,
      deduplicated: false,
    };
  }

  addChannelAccount(input: {
    channel_type: ChannelType;
    label: string;
    identifier: string;
    pairing_method?: ChannelPairingMethod;
    bridge_url?: string;
  }): ChannelAccount {
    const acc: ChannelAccount = {
      id: `acc-${input.channel_type}-${crypto.randomUUID().slice(0, 6)}`,
      channel_type: input.channel_type,
      label: input.label.trim() || `${input.channel_type.toUpperCase()} Account`,
      identifier: input.identifier.trim() || 'pending-pairing',
      enabled: true,
      bridge_status: 'qr_pending',
      pairing_method: input.pairing_method,
      pairing_step: 'idle',
      bridge_url: input.bridge_url,
      last_error: null,
      qr_payload: undefined,
      last_sync_at: null,
    };
    this.db.channel_accounts.push(acc);
    this.saveSync();
    return acc;
  }

  getChannelAccount(id: string): ChannelAccount | undefined {
    return this.db.channel_accounts.find((a) => a.id === id);
  }

  updateChannelAccount(
    id: string,
    patch: Partial<{
      label: string;
      identifier: string;
      enabled: boolean;
      bridge_status: 'connected' | 'qr_pending' | 'disconnected';
      pairing_method: ChannelPairingMethod;
      pairing_step: ChannelPairingStep;
      bridge_url: string;
      imap_host: string;
      smtp_host: string;
      password_hint: string;
      pairing_code: string | undefined;
      last_error: string | null;
      qr_payload: string | undefined;
      last_sync_at: string | null;
    }>
  ): ChannelAccount {
    const acc = this.db.channel_accounts.find((a) => a.id === id);
    if (!acc) throw new Error('Account not found');
    Object.assign(acc, patch);
    this.saveSync();
    return acc;
  }

  deleteChannelAccount(id: string): void {
    this.db.channel_accounts = this.db.channel_accounts.filter((a) => a.id !== id);
    this.saveSync();
  }

  toggleChannelAccount(id: string): ChannelAccount {
    const acc = this.db.channel_accounts.find((a) => a.id === id);
    if (!acc) throw new Error('Account not found');
    acc.enabled = !acc.enabled;
    this.saveSync();
    return acc;
  }

  pairChannelAccount(id: string): ChannelAccount {
    const acc = this.db.channel_accounts.find((a) => a.id === id);
    if (!acc) throw new Error('Account not found');
    acc.bridge_status = 'connected';
    acc.pairing_step = 'connected';
    acc.last_error = null;
    acc.last_sync_at = nowIso();
    this.saveSync();
    return acc;
  }

  updateSettings(patch: {
    classifier_settings?: Partial<ClassifierSettings>;
    max_cache_mb?: number;
    wa_bridge_url?: string;
    signal_bridge_url?: string;
    instagram_bridge_url?: string;
  }): void {
    if (patch.classifier_settings) {
      this.db.classifier_settings = {
        ...this.db.classifier_settings,
        ...patch.classifier_settings,
      };
    }
    if (typeof patch.max_cache_mb === 'number' && patch.max_cache_mb >= 32) {
      this.db.max_cache_mb = patch.max_cache_mb;
    }
    if (typeof patch.wa_bridge_url === 'string' && patch.wa_bridge_url.trim()) {
      this.db.bridge_config.wa_bridge_url = patch.wa_bridge_url.trim();
    }
    if (typeof patch.signal_bridge_url === 'string' && patch.signal_bridge_url.trim()) {
      this.db.bridge_config.signal_bridge_url = patch.signal_bridge_url.trim();
    }
    if (typeof patch.instagram_bridge_url === 'string' && patch.instagram_bridge_url.trim()) {
      this.db.bridge_config.instagram_bridge_url = patch.instagram_bridge_url.trim();
    }
    this.saveSync();
  }

  pairP2PPeer(input: {
    device_name: string;
    platform: 'linux' | 'macos' | 'windows';
    transport: 'bluetooth' | 'lan_direct';
  }): P2PPeer {
    const sas = `${Math.floor(100 + Math.random() * 900)}-${Math.floor(100 + Math.random() * 900)}`;
    const fp = `ed25519:${crypto.randomBytes(2).toString('hex').toUpperCase()}:${crypto.randomBytes(2).toString('hex').toUpperCase()}:${crypto.randomBytes(2).toString('hex').toUpperCase()}:${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const peer: P2PPeer = {
      id: `peer-${crypto.randomUUID().slice(0, 8)}`,
      device_name: input.device_name.trim(),
      platform: input.platform,
      fingerprint: fp,
      sas_code: sas,
      transport: input.transport,
      paired_at: nowIso(),
      last_synced_at: nowIso(),
      contacts_synced: this.db.contact_cards.length,
      messages_synced: this.db.messages.length,
    };
    this.db.p2p_peers.push(peer);
    this.saveSync();
    return peer;
  }

  syncP2PPeer(peerId: string): P2PPeer {
    const peer = this.db.p2p_peers.find((p) => p.id === peerId);
    if (!peer) throw new Error('Peer not found');
    peer.last_synced_at = nowIso();
    peer.contacts_synced = this.db.contact_cards.length;
    peer.messages_synced = this.db.messages.length;
    this.saveSync();
    return peer;
  }

  exportVCard(): string {
    return exportContactsToVCard(this.hydrateContacts(), this.db.app_folders);
  }

  importVCard(vcfInputs: string | string[]): {
    imported_count: number;
    updated_count: number;
    skipped_count: number;
    total_parsed: number;
  } {
    const rawList = Array.isArray(vcfInputs) ? vcfInputs : [vcfInputs];
    const entries = rawList.flatMap((text) => parseVCardText(text));

    let importedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;

    for (const entry of entries) {
      const folderIds: string[] = [];
      for (const fname of entry.folder_names) {
        let folder = this.db.app_folders.find(
          (f) => f.name.toLowerCase() === fname.toLowerCase()
        );
        if (!folder) {
          folder = this.createFolder(fname);
        }
        folderIds.push(folder.id);
      }

      const normalizeForDedup = (channel: ChannelType, value: string): string => {
        const trimmed = value.trim().toLowerCase();
        if (channel === 'whatsapp' || channel === 'signal') {
          const digitsPlus = trimmed.replace(/[\s\-().]/g, '');
          return digitsPlus;
        }
        return trimmed;
      };

      // Check for an existing contact matching any endpoint (channel_type + normalized value)
      let matchedCardId: string | null = null;
      for (const ep of entry.endpoints) {
        const normVal = normalizeForDedup(ep.channel_type, ep.endpoint_value);
        const existingEp = this.db.contact_endpoints.find(
          (e) =>
            e.channel_type === ep.channel_type &&
            normalizeForDedup(e.channel_type, e.endpoint_value) === normVal
        );
        if (existingEp) {
          matchedCardId = existingEp.contact_card_id;
          break;
        }
      }

      if (!matchedCardId) {
        const byName = this.db.contact_cards.find(
          (c) =>
            !c.is_draft &&
            c.kind === entry.kind &&
            c.display_name.trim().toLowerCase() === entry.display_name.trim().toLowerCase()
        );
        if (byName) matchedCardId = byName.id;
      }

      if (matchedCardId) {
        const card = this.db.contact_cards.find((c) => c.id === matchedCardId);
        if (!card) {
          skippedCount += 1;
          continue;
        }

        let changed = false;
        const ts = nowIso();

        // Add any missing endpoints from the vCard
        for (const ep of entry.endpoints) {
          const normVal = normalizeForDedup(ep.channel_type, ep.endpoint_value);
          const already = this.db.contact_endpoints.some(
            (e) =>
              e.contact_card_id === card.id &&
              e.channel_type === ep.channel_type &&
              normalizeForDedup(e.channel_type, e.endpoint_value) === normVal
          );
          if (!already) {
            this.db.contact_endpoints.push({
              id: `ep-${crypto.randomUUID().slice(0, 8)}`,
              contact_card_id: card.id,
              channel_type: ep.channel_type,
              endpoint_value: ep.endpoint_value.trim(),
              label: ep.label,
              is_primary: false,
              verified: true,
              updated_at: ts,
            });
            changed = true;
          }
        }

        // Add any missing folder memberships
        for (const fid of folderIds) {
          const hasLink = this.db.app_folder_contacts.some(
            (fc) => fc.folder_id === fid && fc.contact_jid === card.contact_jid
          );
          if (!hasLink) {
            this.db.app_folder_contacts.push({
              folder_id: fid,
              our_jid: this.db.our_jid,
              contact_jid: card.contact_jid,
              added_at: ts,
            });
            changed = true;
          }
        }

        if (entry.notes && !card.notes) {
          card.notes = entry.notes;
          changed = true;
        }

        if (changed) {
          card.updated_at = ts;
          card.lamport_clock = this.nextClock();
          updatedCount += 1;
        } else {
          skippedCount += 1;
        }
        continue;
      }

      this.createContact({
        display_name: entry.display_name,
        kind: entry.kind,
        notes: entry.notes,
        endpoints: entry.endpoints,
        folder_ids: folderIds,
      });
      importedCount += 1;
    }

    if (updatedCount > 0) {
      this.saveSync();
    }

    return {
      imported_count: importedCount,
      updated_count: updatedCount,
      skipped_count: skippedCount,
      total_parsed: entries.length,
    };
  }
}

export const store = new NexusStore();
