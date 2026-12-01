# Nexus Chat — AI & Developer Context (`CONTEXT.md`)

> **Purpose:** Provides current architectural, runtime, and implementation context so any assistant or developer can continue work on **Nexus Chat** seamlessly.

---

## 1. Project Identity & Vision

* **Project Name:** Nexus Chat (`com.nexuschat.desktop`)
* **Type:** Cross-platform, local-first, privacy-first desktop unified messenger (Linux, macOS, Windows).
* **Core Goal:** Consolidate personal messaging across **WhatsApp**, **Email (IMAP/SMTP)**, and **Instagram** into a **Contact Card**-centric view with folders (including an Archive folder), on-device **Topic Threads**, channel-aware reply routing, and **zero-cloud P2P** sync.

---

## 2. Non-Negotiable Product & Privacy Rules

1. **Personal Accounts via Local Protocol Bridges:** Uses personal accounts directly via IMAP/SMTP and local multi-device bridges (no official Business Cloud APIs).
2. **Contact-Card-Centric Model & Folder/Archive Projection:**
   * 1:1 messages live under a `person` `ContactCard`; group chats live under a `group` `ContactCard` with scoped threads.
   * Unknown senders auto-create a `Draft Contact Card` (`is_draft = 1`) for review/merging.
   * Folders apply in the chat/contact overview, with **Archive** treated as a system folder (`kind = 'archive'`). Contacts may belong to multiple folders; unassigned/new contacts default to the root level; expanding a folder projects its contacts directly beneath the folder row on the root level, and collapsing hides those projected rows while preserving threads and message history.
3. **On-Device Topic Threading:** Strictly local classification into `TopicThread`s with `"General"` fallback and manual editing/reassignment.
4. **Channel-Aware Reply Routing:** Outgoing replies default to the channel/account of the most recent incoming message unless overridden or pinned on the thread.
5. **Local-First & Zero-Cloud P2P Sync:** Direct channel pulls/pushes plus encrypted P2P sync (Bluetooth for contact cards; direct Bluetooth/LAN for message deltas) with no third-party cloud relays.
6. **On-Demand Media Cache:** Metadata in SQLite; media binaries fetched/cached on demand under a configurable disk limit.

---

## 3. Tech Stack & Runtime Details

* **Desktop & Backend:** Tauri v2 (`tauri = "2"`), Rust (2021), `tokio`, `sqlx` (`0.8`) with SQLite WAL mode and embedded migrations (`src-tauri/migrations/`), `keyring` (`3`), `tracing`.
* **Frontend:** TypeScript, React 19, Vite (`localhost:1420`), `qrcode.react` (`QRCodeSVG`) in `src/components/SettingsModal.tsx`.
* **WhatsApp Bridge & Ingest:**
  * Go `wa-bridge` defaults to `http://127.0.0.1:8787` (`WA_BRIDGE_URL` / `NEXUS_WA_BRIDGE_URL`).
  * Auto-started on demand via `ensure_wa_bridge_running()` (`GET /health` check, mutex spawn lock, `WA_BRIDGE_BIN` + optional `WA_BRIDGE_DIR` or `go run .` in `../wa-bridge`, 30 retries x `250ms`), called prior to `fetch_whatsapp_pair_status()` (`/pair`).
  * Inbound HTTP listener (`spawn_whatsapp_ingest_listener`) defaults to `127.0.0.1:8788` (`NEXUS_WA_INGEST_ADDR`), handles `POST /ingest/whatsapp` via `ingest_whatsapp_inbound`, and emits `whatsapp:message-ingested`.
  * A 30-second poll loop in `lib.rs` `.setup(...)` calls `pull_whatsapp_messages` (`GET .../messages`) for enabled `whatsapp` accounts; currently `GET /messages` returns `404 Not Found` from the bridge and needs route verification or push-only alignment.

---

## 4. Key Source Files

* `src-tauri/src/lib.rs`: Tauri setup, `AppState`, ingest listener spawn, 30s WhatsApp pull loop, IPC command handlers.
* `src-tauri/src/whatsapp_bridge.rs`: Bridge reachability/health check, `ensure_wa_bridge_running`, `fetch_whatsapp_pair_status`, `pull_whatsapp_messages`, `spawn_whatsapp_ingest_listener`, `ingest_whatsapp_inbound`.
* `src-tauri/src/contacts.rs`: `ContactCard`, `ContactEndpoint`, contact listing/creation/merging, draft resolution, staged deletion, vCard import/export; target for folder memberships, archive folder handling, and unread/activity state.
* `src-tauri/src/db.rs` & `src-tauri/migrations/`: SQLite connection pool setup and embedded migrations.
* `src/components/SettingsModal.tsx` & `src/lib/ipc.ts`: Pairing/settings modal with QR rendering and frontend IPC wrappers.

---

## 5. Guidance for Continuing Development

1. Check `PROGRESS.md` and the current active blockers (`GET /messages` returning `404`, folder/chat-state schema & root projection, and frontend folder/archive view).
2. Keep `bridge_base_url()`, `tauri::Emitter`, and `.setup(...)` variable scopes (`app_data_dir`, `pool`, `classifier`) clean when editing `whatsapp_bridge.rs` and `lib.rs`.
3. Never store secrets in SQLite; continue using `SecretStore`.