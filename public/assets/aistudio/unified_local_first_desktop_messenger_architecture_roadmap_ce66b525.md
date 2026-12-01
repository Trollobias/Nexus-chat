# Unified Local-First Desktop Messenger — Architecture & Roadmap

## 1. Executive Summary & Vision

A privacy-first, local-first cross-platform desktop application (Linux, macOS, Windows) that consolidates personal communications across **WhatsApp**, **Email (IMAP/SMTP)**, and **Instagram** into a single contact-centric conversation view.

* **Unified Contact Identity:** Every 1:1 person has one local **Contact Card** aggregating all their channel handles (phone numbers, emails, Instagram accounts). Group chats act as their own **Group Contact Cards** with scoped conversations and threads.
* **Topic-Organized Conversations:** Within any Contact Card, messages are organized into **Topic Threads** analyzed and sorted locally on-device by a small language model (SLM) or neural classifier—never sending private message contents to cloud AI APIs.
* **Context-Aware Reply Routing:** Outgoing replies automatically default to the exact channel and account of the most recently received message, with an instant composer override for one-off switches or thread-level pinning.
* **Zero-Cloud Sync & Local Privacy:** Devices ingest messages directly from configured protocol bridges/servers. **Peer-to-Peer (P2P)** encrypted connections over Bluetooth (for contact cards) and direct Bluetooth/LAN links (for messages needing sync) keep devices synchronized without third-party cloud relays.

---

## 2. Domain Glossary

* **Contact Card (`ContactCard`)**: The central local identity record representing either an individual (`Person`) or a group conversation (`Group`). Stores channel endpoints (phone numbers, email addresses, Instagram handles), profile metadata, and group links.
* **Group Contact Card**: A specialized `ContactCard` representing a group chat (one per platform group by default, with optional manual cross-channel linking). Group messages and topic threads stay scoped inside this card rather than duplicating into 1:1 chats.
* **Draft Contact Card**: A provisional `ContactCard` auto-created when an incoming message arrives from an unknown sender identifier, queued in an `"Unlinked / Needs Review"` inbox so no message is ever dropped.
* **Channel & Account Endpoint**: A specific transport and user identity pair (e.g., personal WhatsApp multi-device bridge, personal Instagram bridge, or a specific IMAP/SMTP email account) used to ingest and send messages.
* **Topic Thread (`TopicThread`)**: A topical conversation container inside a `ContactCard` (e.g., `"General"`, email subject threads, or AI-classified topics), keeping multi-subject histories structured.
* **Local Topic Classifier**: An strictly on-device SLM or neural network runtime that analyzes message content to assign or suggest `TopicThread` placement, falling back to `"General"` below a confidence threshold and supporting manual user correction.
* **Reply Routing Rule**: Outgoing replies default to the exact channel and account of the last received message in the active context, unless overridden per message or pinned at the thread level.
* **P2P Sync Link**: An explicitly paired, end-to-end encrypted direct connection (Bluetooth for Contact Cards; direct Bluetooth/LAN for needed message deltas) operating without external relay servers.
* **Media Cache**: Per-device local storage of media metadata and on-demand attachment downloads governed by a configurable disk cache limit.

---

## 3. Architecture Decision Records (ADRs)

### ADR-001: Cross-Platform Desktop Architecture (Tauri) & Local SQLite Store
* **Status:** Accepted
* **Decision:** Build a cross-platform desktop app using **Tauri (Rust core + Web frontend)** backed by a **local SQLite database** (with FTS5 full-text search) for contact cards, threads, messages, and sync metadata, paired with **vCard 4.0 (`.vcf`)** import/export (including custom `X-` properties for social handles and group bindings).
* **Rationale:** Low memory/CPU footprint, strong native OS integration for Bluetooth and background worker processes, and transactional local storage.

### ADR-002: Personal Channel Ingestion & Server-First Pull with P2P Sync
* **Status:** Accepted
* **Decision:** Connect personal accounts directly via local bridges/clients (**IMAP/SMTP** for Email; local multi-device bridges for **WhatsApp** and **Instagram**). Because each protocol server distributes incoming messages to connected clients, each desktop instance pulls directly from its configured channels. **Direct P2P links** (Bluetooth for Contact Cards, direct Bluetooth/LAN for needed message sync) handle cross-device convergence using explicit device pairing and end-to-end encryption—with zero third-party relays.
* **Rationale:** Avoids Business API limitations (24-hour reply windows, business verification) while preserving strict localization and privacy.

### ADR-003: Contact-Card-Centric Model & Scoped Group Threads
* **Status:** Accepted
* **Decision:** Anchor all 1:1 messages under the sender's `ContactCard` and represent group chats as their own `Group` `ContactCard` (initially 1:1 per platform group, with optional manual linking of multiple platform groups). Keep group messages and threads scoped inside the Group Contact Card, and auto-create `Draft Contact Cards` for unknown identifiers until reviewed/merged.
* **Rationale:** Gives a clean unified view per person or group without polluting 1:1 chats with noisy group traffic.

### ADR-004: On-Device Neural/SLM Topic Threading & Channel-Aware Reply Default
* **Status:** Accepted
* **Decision:** Run a lightweight **SLM or neural topic classifier strictly on-device** (e.g., ONNX Runtime / `llama.cpp` / Candle) to classify incoming messages into `TopicThread`s (falling back to `"General"` when confidence is low, with full manual reassignment, merging, and renaming). Default the composer reply target to the **channel and account of the most recent incoming message**, with an explicit composer selector for one-off overrides or thread pinning.
* **Rationale:** Keeps multi-channel, multi-topic conversations structured without leaking message content to external inference servers, while making cross-channel replies effortless.

### ADR-005: On-Demand Local Media Caching
* **Status:** Accepted
* **Decision:** Store attachment metadata in SQLite and download/cache media files **on demand** per device under a configurable cache size limit rather than pushing full binaries eagerly over Bluetooth or P2P links.
* **Rationale:** Keeps Bluetooth and P2P sync fast and lightweight while bounding local disk usage.

---

## 4. Technical Architecture Overview

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                        Tauri Desktop Application                        │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │               Web UI (Contact List, Thread View, Composer)        │  │
│  └─────────────────────────────────┬─────────────────────────────────┘  │
│                                    │ Tauri IPC (Commands & Events)      │
│  ┌─────────────────────────────────▼─────────────────────────────────┐  │
│  │                       Rust Core Engine                            │  │
│  │  ┌──────────────┐  ┌─────────────────┐  ┌──────────────────────┐  │  │
│  │  │ Contact &    │  │ Reply Router &  │  │ Local Topic          │  │  │
│  │  │ Merge Engine │  │ Outbox Queue    │  │ Classifier (ONNX/LLM)│  │  │
│  │  └──────┬───────┘  └────────┬────────┘  └──────────┬───────────┘  │  │
│  │         │                   │                      │              │  │
│  │  ┌──────▼───────────────────▼──────────────────────▼───────────┐  │  │
│  │  │          SQLite Store (Contacts, Threads, Messages, FTS5)   │  │  │
│  │  └──────▲──────────────────────────────────────────▲───────────┘  │  │
│  └─────────┼──────────────────────────────────────────┼──────────────┘  │
│            │                                          │                 │
│  ┌─────────┴───────────────────┐            ┌─────────┴──────────────┐  │
│  │   Channel Bridge Manager    │            │    P2P Sync Engine     │  │
│  │  • IMAP / SMTP Client       │            │  • Bluetooth (Contacts)│  │
│  │  • WhatsApp Bridge          │            │  • Direct LAN/BT (Msgs)│  │
│  │  • Instagram Bridge         │            │  • E2EE Pairing/Trust  │  │
│  └─────────────────────────────┘            └────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 5. Step-by-Step Implementation Plan

### Phase 1: Foundation, Local Database & Contact Card Core
**Goal:** Establish the Tauri project skeleton, SQLite schema, vCard interoperability, and core contact management.
1. **Project Scaffolding:** Initialize a cross-platform Tauri v2 workspace (Rust backend + TypeScript/React or Svelte frontend) with structured logging, local secret storage (OS Keychain/Credential Manager), and migration runner.
2. **SQLite Schema & FTS5 Setup:** Design and implement migrations for:
   * `contact_cards` (`id`, `kind` [`person` | `group`], `display_name`, `is_draft`, `avatar_path`, `updated_at`, vector/Lamport clock).
   * `contact_endpoints` (`id`, `contact_id`, `channel_type` [`whatsapp` | `email` | `instagram`], `identifier`, `account_id`, `verified`).
   * `group_links` (mapping multiple platform group IDs to a unified Group Contact Card).
   * `topic_threads` (`id`, `contact_id`, `title`, `pinned_channel`, `pinned_account_id`, `is_general`, `updated_at`).
   * `messages` (`id`, `canonical_dedup_key`, `contact_id`, `thread_id`, `sender_endpoint_id`, `channel_type`, `account_id`, `direction`, `body`, `timestamp`, `delivery_status`).
   * `media_attachments` (`id`, `message_id`, `mime_type`, `size_bytes`, `remote_ref`, `local_cache_path`, `cache_status`).
3. **Contact Card CRUD & Merge Engine:** Build Rust domain services for creating, editing, searching, and merging Contact Cards (including promoting/merging `Draft Contact Cards` into existing contacts and relinking historical messages).
4. **vCard 4.0 (`.vcf`) Import/Export:** Implement standard `.vcf` parsing and serialization with custom `X-` attributes (`X-WHATSAPP`, `X-INSTAGRAM`, `X-GROUP-BINDING`) for portable backups.

---

### Phase 2: Channel Ingestion & Outgoing Reply Routing
**Goal:** Connect Email, WhatsApp, and Instagram personal accounts and unify incoming/outgoing streams under Contact Cards.
1. **Bridge Abstraction Layer:** Define a uniform Rust trait (`ChannelAdapter`) supporting `connect()`, `sync_history()`, `listen_events()`, `send_message()`, and `fetch_media()`.
2. **Email Adapter (IMAP/SMTP):**
   * Support multiple email accounts with OAuth2/App Password authentication stored in the OS keychain.
   * Map email `Subject` headers (normalized by stripping `Re:`/`Fwd:`) to `TopicThread` candidates and handle multi-recipient threads as `Group Contact Cards`.
3. **WhatsApp & Instagram Personal Bridges:**
   * Integrate local multi-device protocol bridges (e.g., managed sidecar processes over local IPC/Unix sockets/localhost) with QR/session authentication and automatic reconnection.
   * Normalize incoming 1:1 and group events into canonical message records with deduplication keys `(channel_type, account_id, external_message_id)`.
4. **Draft Contact Resolution:** Automatically generate `Draft Contact Cards` whenever an unrecognized phone number, email, or handle sends a message, surfacing them in an `"Unlinked / Needs Review"` queue.
5. **Channel-Aware Reply Router & Outbox:**
   * Compute the default reply `(channel_type, account_id)` from the most recent incoming message in the active thread/contact (or the thread's pinned channel override).
   * Build a resilient local outbox queue with retry states and delivery receipts.

---

### Phase 3: Unified Desktop UI & Thread Experience
**Goal:** Deliver a fast, intuitive interface for unified chats, topic threads, and channel overrides.
1. **Three-Pane Unified Layout:**
   * **Left Pane:** Unified Contact Card list (filterable by All, Unread, Groups, and `"Needs Review"` Drafts) showing channel badges and latest activity.
   * **Middle/Header Topic Navigator:** Thread switcher inside each Contact Card showing active `TopicThread`s sorted by recency/relevance, `"General"`, and a `"New Topic"` action.
   * **Main Stream & Smart Composer:** Unified message timeline with clear channel icons (`WhatsApp`, `Email`, `Instagram`) and sender badges (in groups), paired with a composer displaying the active reply channel pill and one-click override/pin menu.
2. **Thread Management Actions:** Support dragging/moving messages between threads, splitting a message into a new topic thread, renaming threads, and merging duplicate threads.
3. **Global Full-Text Search:** Wire SQLite FTS5 to search across all messages, topics, and contact identifiers instantaneously.

---

### Phase 4: On-Device Neural / SLM Topic Classifier
**Goal:** Automatically classify and route incoming messages into topic threads locally with zero external API calls.
1. **Local Inference Runtime Integration:** Embed an on-device inference engine (e.g., `candle` or `ort` ONNX Runtime / `llama.cpp` bindings in Rust) capable of running quantized lightweight models (e.g., quantized 1B–3B SLM or bi-encoder sentence embeddings + lightweight classifier head).
2. **Topic Classification Pipeline:**
   * Given an incoming message and the existing `TopicThread` titles/summaries for that `ContactCard`, score topic affinity locally.
   * Auto-assign to the highest-scoring thread when above a user-configurable confidence threshold; otherwise route to `"General"` or flag as a topic suggestion.
   * Respect explicit thread anchors (such as email `In-Reply-To` headers or platform quote-replies) with higher priority than model inference.
3. **Feedback Loop & User Controls:** Record user thread reassignments locally to refine per-contact topic prototypes/embeddings over time, plus provide a toggle between `"Auto-sort"` and `"Suggest topics only"`.

---

### Phase 5: Encrypted P2P Sync (Bluetooth Contacts & Direct Message Sync)
**Goal:** Synchronize Contact Cards over Bluetooth and reconcile missing message deltas directly between user devices without third-party relays.
1. **Device Identity & Pairing Protocol:**
   * Generate a per-installation cryptographic keypair (Ed25519 / X25519) stored in the OS keychain.
   * Implement explicit P2P device pairing (QR code / numeric SAS verification code) establishing a mutually trusted peer registry.
2. **Bluetooth Contact Card Sync:**
   * Implement cross-platform Bluetooth transport (RFCOMM/BLE L2CAP via platform Rust crates) encrypted with Noise Protocol / TLS over the paired session.
   * Exchange Contact Card CRDT / field-level delta logs (merging endpoints, display names, and group links cleanly without overwriting newer edits).
3. **Direct P2P Message Delta Sync:**
   * Over paired local LAN (mDNS discovery) or Bluetooth sessions, compare message state vectors per `(channel_type, account_id)` and transfer only messages missing on the peer device (e.g., messages received while one device was offline or from bridges active on only one machine).
   * Deduplicate strictly via canonical message IDs so direct server pulls and P2P sync never create duplicate entries.

---

### Phase 6: On-Demand Media Cache, Hardening & Cross-Platform Release
**Goal:** Complete attachment handling, security auditing, performance tuning, and desktop packaging.
1. **On-Demand Media Cache Manager:**
   * Store thumbnails/metadata on message arrival; fetch full media binaries on demand from the originating channel adapter (or paired P2P peer if available locally).
   * Enforce a configurable LRU disk cache limit with manual cache purge controls.
2. **Offline Resilience & Bridge Health Monitor:**
   * Add a status bar / diagnostics panel showing connection health for Email, WhatsApp, Instagram, local SLM readiness, and paired P2P devices.
3. **Security & Privacy Audit:**
   * Verify zero outbound network traffic outside configured channel endpoints, ensure SQLite database encryption option (SQLCipher), and audit P2P handshake authentication.
4. **Cross-Platform Packaging & Distribution:**
   * Build signed installers and auto-update bundles for **Linux** (`.AppImage`, `.deb`), **macOS** (`.dmg`), and **Windows** (`.msi` / `.exe`), including optional bundled/one-click local model download from verified checksums.