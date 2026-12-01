# Nexus Chat — System Architecture & ADRs (`ARCHITECTURE.md`)

## 1. High-Level Component Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                        Tauri v2 Desktop Application                     │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │               Web UI (TypeScript + React 19 + Vite)               │  │
│  │   Folder/Contact Root View • Archive Folder • Topic Threads • Comp. │  │
│  └─────────────────────────────────┬─────────────────────────────────┘  │
│                                    │ Tauri IPC (Typed Commands/Events)  │
│  ┌─────────────────────────────────▼─────────────────────────────────┐  │
│  │                       Rust Core Engine (`src-tauri`)              │  │
│  │  ┌──────────────┐  ┌─────────────────┐  ┌──────────────────────┐  │  │
│  │  │ Contact,     │  │ WhatsApp Bridge │  │ Local Topic          │  │  │
│  │  │ Folder &     │  │ & Ingest/Poller │  │ Classifier (On-Dev)  │  │  │
│  │  │ Archive Eng. │  │                 │  │                      │  │  │
│  │  └──────┬───────┘  └────────┬────────┘  └──────────┬───────────┘  │  │
│  │         │                   │                      │              │  │
│  │  ┌──────▼───────────────────▼──────────────────────▼───────────┐  │  │
│  │  │       SQLite Store (WAL, Foreign Keys, FTS5 Search)         │  │  │
│  │  └──────▲──────────────────────────────────────────────────────┘  │  │
│  └─────────┼────────────────────────────────────────────────────────┘  │
│            │ HTTP / Subprocess                                          │
│  ┌─────────┴────────────────────────────────────────────────────────┐  │
│  │  Go `wa-bridge` (`127.0.0.1:8787`) ──POST /ingest/whatsapp──►    │  │
│  │  Rust Ingest Listener (`127.0.0.1:8788`)                          │  │
│  └──────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Domain Glossary

* **`ContactCard`**: Central local identity record representing either a person (`kind = 'person'`) or group (`kind = 'group'`). Can be assigned to zero, one, or multiple folders (including the system Archive folder) while preserving underlying `topic_threads` and `messages`.
* **`Folder` & Archive Folder**: Grouping container in the chat/contact overview (`kind = 'custom'` or system `kind = 'archive'`). Expanding a folder (`is_expanded = true`) projects its contained contacts directly below the folder row on the root level.
* **`GroupContactCard`**: A `ContactCard` with `kind = 'group'`, keeping group messages and topic threads scoped to the group card.
* **`DraftContactCard`**: A `ContactCard` with `is_draft = 1`, auto-created when an incoming message arrives from an unknown sender endpoint.
* **`ChannelAccount`**: A configured personal account owned by the local user (`whatsapp`, `instagram`, `email`).
* **`ContactEndpoint`**: A concrete address/identifier (phone number, email, handle, or group ID) bound to a `ContactCard`.
* **`TopicThread`**: A subject/topic container scoped to a `ContactCard` (including `"General"`).
* **`LocalTopicClassifier`**: Strictly on-device classifier assigning/suggesting `TopicThread`s with a confidence threshold and `"General"` fallback.
* **`ReplyRoutingRule`**: Outgoing replies default to `(channel_type, channel_account_id)` of the last received message unless overridden or pinned on the `TopicThread`.
* **`P2PSyncLink`**: Explicitly paired, E2EE direct device-to-device transport (Bluetooth/LAN) with zero third-party relays.
* **`MediaCache`**: Per-device local cache of media binaries under a configurable size cap.

---

## 3. Architecture Decision Records (ADRs)

### ADR-001: Cross-Platform Desktop Architecture (Tauri v2) & Local SQLite Store
* **Status:** Accepted & Implemented
* **Decision:** Use Tauri v2 (Rust backend + React/TypeScript frontend) backed by local SQLite (`WAL` mode, `FTS5`) and vCard 4.0 (`.vcf`) import/export.

### ADR-002: Personal Channel Ingestion, Bridge Auto-Start & P2P Sync
* **Status:** Accepted & In Progress
* **Decision:** Manage local protocol bridges automatically on demand (`ensure_wa_bridge_running` checking `/health` and spawning `WA_BRIDGE_BIN` or `go run .` in `../wa-bridge`), ingest real-time pushes via `POST /ingest/whatsapp` on `127.0.0.1:8788` emitting `whatsapp:message-ingested`, and keep cross-device convergence strictly P2P with zero third-party cloud relays.

### ADR-003: Folder-Based Contact View, Multi-Folder Membership & Archive Folder
* **Status:** Accepted (Implementation Pending)
* **Decision:** Model folders (including system `archive`) in the chat/contact overview with N:M contact membership, keep new/unassigned contacts on the root level by default, project member contacts directly under expanded folders on the root level, and keep threads and message history intact.

### ADR-004: On-Device Neural/SLM Topic Threading & Channel-Aware Reply Default
* **Status:** Accepted
* **Decision:** Classify incoming messages into `TopicThread`s locally on-device with `"General"` fallback and default outgoing replies to the channel/account of the most recent incoming message unless overridden or pinned.

### ADR-005: On-Demand Local Media Caching
* **Status:** Accepted
* **Decision:** Store media metadata in SQLite and fetch/cache binaries on demand per device within a configured disk limit.

---

## 4. Database Schema & Planned Additions

| Table | Purpose | Key Columns & Constraints |
| :--- | :--- | :--- |
| `contact_cards` | Unified 1:1 people & group chats | `id` (PK), `kind`, `display_name`, `is_draft`, `unread_count`, `last_message_at`, `updated_at`, `lamport_clock` |
| `app_folders` | Folders (custom & system `archive`) | `id` (PK), `our_jid`, `name`, `kind`, `is_system`, `is_expanded`, `sort_order`, `created_at` |
| `app_folder_contacts` | N:M contact-to-folder assignments | `folder_id` (FK), `our_jid`, `contact_jid`, `added_at`, PK `(folder_id, contact_jid)` |
| `app_chat_state` | Per-chat unread & activity tracking | `our_jid`, `chat_jid`, `unread_count`, `last_message_at`, `last_message_preview`, PK `(our_jid, chat_jid)` |
| `channel_accounts` | User's own connected accounts | `id` (PK), `channel_type`, `label`, `identifier`, `enabled` |
| `contact_endpoints` | Channel handles bound to a contact | `id` (PK), `contact_card_id` (FK), `channel_type`, `endpoint_value`, `is_primary`, `updated_at` |
| `topic_threads` | Topic conversations per contact | `id` (PK), `contact_card_id` (FK), `title`, `is_general`, `pinned_channel_account_id` (FK), `last_message_at`, `created_at` |
| `messages` | Unified cross-channel messages | `id` (PK), `contact_card_id` (FK), `topic_thread_id` (FK), `channel_account_id` (FK), `external_message_id`, `direction`, `sender_endpoint`, `body_text`, `topic_confidence`, `sent_at`, `lamport_clock` |
| `media_attachments` | On-demand media metadata | `id` (PK), `message_id` (FK), `mime_type`, `remote_ref`, `local_cache_path`, `cache_status` |

### Planned Migration (`src-tauri/migrations/<timestamp>_folders_and_chat_state.sql`)
* Create `app_folders`, `app_folder_contacts`, and `app_chat_state` with indexes for fast folder lookup, root-level projection, and unread aggregation.