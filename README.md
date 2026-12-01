# Nexus Chat — User & Operator Manual

**Nexus Chat** is a local-first, cross-platform unified messenger workspace. It aggregates **WhatsApp**, **Signal**, **Telegram**, **Email (IMAP/SMTP)**, and **Instagram** conversations under **Contact Cards** and **Topic Threads** on a single local server, without cloud telemetry or external AI dependencies.

---

## 1. Quick Start

### Prerequisites
- Node.js 20+ and npm

### Install & Run
```bash
npm install
npm run dev
```
Open `http://localhost:3000` in your browser.

### Production Build & Start
```bash
npm run build
npm start
```

### Local Data Persistence
All workspace state—contacts, channel endpoints, folders, topic threads, messages, attachment metadata, bridge accounts, and P2P peers—is stored locally on disk at:
```text
data/nexus-store.json
```
Nexus Chat starts completely clean (zero mock contacts, zero sample messages, and only the built-in **Archive** system folder). Deleting `data/nexus-store.json` resets the workspace to an empty state on the next server start.

---

## 2. Importing Contacts in Bulk (`.vcf`)

Nexus Chat supports **vCard 3.0 and 4.0** imports, including multi-contact address book exports (e.g., Apple Contacts, Google Contacts, Thunderbird, or previous Nexus Chat backups) and selecting multiple `.vcf` files at once.

### Where to Import
1. **Sidebar**: Click **Import .vcf** in the quick-actions row (or in the empty-workspace card).
2. **Center Empty State**: When no contacts exist yet, click **Bulk Import .vcf**.
3. **Settings**: Open **Bridges & Settings → Storage & vCard**, then click **Bulk Import (.vcf)**.

### Supported vCard Properties
| vCard Property | Mapped To |
| --- | --- |
| `FN`, `N`, `ORG` | Contact display name (`FN` preferred, falls back to `N`, `ORG`, or first endpoint) |
| `KIND:group` | Group Contact Card (otherwise `person`) |
| `TEL` (including `WAID=`), `X-WHATSAPP` | WhatsApp endpoint |
| `EMAIL` | Email endpoint |
| `X-SIGNAL`, `IMPP:signal:...` | Signal endpoint |
| `X-TELEGRAM`, `IMPP:telegram:...`, `https://t.me/...` | Telegram endpoint |
| `X-INSTAGRAM`, `X-SOCIALPROFILE` (`instagram.com/...`) | Instagram endpoint |
| `X-GROUP-BINDING` | Group platform JID bindings |
| `X-FOLDERS`, `CATEGORIES` | Nexus Folder memberships (auto-created if missing) |
| `NOTE` | Contact notes |

Apple/Google `ITEMn.` line prefixes (e.g., `ITEM1.EMAIL`) and RFC folded lines are handled automatically.

### Deduplication & Merging
When importing one or more `.vcf` files, Nexus Chat checks existing Contact Cards by:
1. Matching `(channel_type, normalized endpoint)` (case-insensitive; phone numbers ignore spaces/dashes/parentheses), or
2. Exact case-insensitive `display_name`.

If a match is found, only **missing endpoints**, **group bindings**, **folder memberships**, and **empty notes** are merged onto the existing Contact Card. The UI reports `imported` (new cards), `updated` (merged into existing cards), and `skipped` (already up to date).

### Exporting a Backup
Open **Bridges & Settings → Storage & vCard → Export All (.vcf)** (or `GET /api/vcard/export`) to download a vCard 4.0 backup preserving all custom `X-` channel and folder properties.

---

## 3. Connecting Bridges & Accounts

Open **Bridges & Settings → Channels & Bridges** and click **Add & Pair Account** to configure live protocol connections:
- **Email (IMAP/SMTP)**: Choose a provider preset (Gmail, Fastmail, Outlook, iCloud, Proton Mail Bridge, GMX, or Custom), enter your email address and password / app password, and click **Verify & Pair IMAP/SMTP**. Supports live inbox sync (**Sync**) and real outbound SMTP delivery.
- **Telegram (MTProto / Bot)**:
  - **Personal QR Scan (MTProto)**: Enter your `api_id` and `api_hash` from `my.telegram.org` (or set `TELEGRAM_API_ID` / `TELEGRAM_API_HASH` in `.env`) and scan the live `tg://login?token=...` QR code in Telegram → *Settings → Devices*. Supports 2FA passwords.
  - **Phone + Code (MTProto)**: Request a login code to your Telegram app/SMS and verify (+ optional 2FA).
  - **Bot Token**: Paste a `@BotFather` token to pair via the Telegram Bot API.
- **Signal (`signal-cli-rest-api`)**: Point to your local `signal-cli` REST bridge (default `http://127.0.0.1:8080`, or `SIGNAL_BRIDGE_URL` in `.env`), then either **Link Device (QR)** in Signal Mobile → *Linked Devices* or **Register Number** with SMS/Voice verification.
- **Instagram**: Connect via an official **Instagram Graph API** User Access Token (`graph.instagram.com`) or a local **`instagrapi` HTTP Bridge** (default `http://127.0.0.1:8790`) with username, password, and 2FA/challenge verification.
- **WhatsApp (Built-In Multi-Device)**: Runs directly inside the Nexus Chat server (no external daemon needed). Add a **WhatsApp Multi-Device** account and choose either **QR Code Scan** (scan in WhatsApp → *Settings → Linked Devices → Link a Device*) or **Phone Number (8-Digit Code)** (*Link with phone number instead*).

> **Encrypted Session Persistence:** Credentials and session strings stay strictly on the server (never sent to the browser). Set `NEXUS_SECRETS_KEY` in `.env` to persist paired credentials across restarts encrypted with AES-256-GCM at `data/nexus-secrets.enc`.

---

## 4. Folders & Archive

Contacts can belong to **zero, one, or multiple Folders** (N:M membership):
- **Root Level**: Contacts with no folders—or contacts belonging to folders that are currently collapsed—remain visible at the root of the sidebar.
- **Expanded Folders**: Expanding a folder reveals its member Contact Cards nested underneath; if a contact belongs to multiple expanded folders, it appears under each one while sharing the exact same underlying conversation history.
- **Aggregated Folder Counters**: Collapsed folders display the combined unread count across their members.
- **Archive**: Built-in system folder. Archiving a contact adds it to the **Archive** folder rather than hiding or deleting history; unarchiving removes it from Archive.

---

## 5. Topic Threads & Local Classification

Every Contact Card organizes cross-channel messages into **Topic Threads** while keeping a single chronological **All Messages** timeline option.

### Topic List Layout
- The header shows the active topic filter, quick rename/merge actions (when a specific topic is selected), `+ New Topic`, and a **Topics** toggle button.
- Clicking **Topics** unfolds the topic list **downwards** with search filtering and **chronological ascending order**—so the topic with the most recent message always sits at the **bottom** of the list.

### On-Device Topic Classifier
Inbound messages are classified locally on-device (no cloud calls) using:
- **Heuristic + TF-IDF** mode (keyword/subject matching + cosine similarity against existing thread vocabulary, configurable confidence threshold in **Bridges & Settings → On-Device Classifier**), or
- **Exact Keyword Match** mode.

Messages below the confidence threshold fall back to the **`General`** topic thread.

### Reassigning, Splitting, Renaming & Merging
- Every message card lets you **move** the message to another topic or **split** it into a brand-new topic thread (`Split into new topic`).
- Manual reassignments reinforce the local classifier's vocabulary for that topic.
- Use **Rename** or **Merge** in the topic bar to consolidate threads (the `General` fallback thread cannot be deleted or merged away).

---

## 6. Reply Routing & Attribution

When composing a reply in the bottom composer, Nexus Chat resolves the default **Send via** account using a deterministic hierarchy:
1. **Thread Pin**: If you pinned a specific channel account to the current Topic Thread (via the pin control in the topic header).
2. **Recent Inbound Reply**: The channel account of the most recent inbound message in the current Topic Thread (or across the Contact Card).
3. **Highest-Priority Enabled Account**: Fallback to the first enabled account matching the contact's channels.

You can override the **Send via** dropdown on any reply without changing the thread pin.

### Group Chats & Draft Contact Cards
- **Unknown Senders (Drafts)**: Inbound messages from unrecognized endpoints automatically create a **Draft** Contact Card flagged in the **Drafts** filter. Open the card and click **Promote / Merge Draft** to either promote it to a named contact or merge its history into an existing Contact Card.
- **Bubble Corner Attribution**: In **Group Chats** and **Draft (unknown number/handle)** chats, each inbound bubble displays the sender's display name (or endpoint) in the **upper-right corner** of the bubble for quick speaker identification.

---

## 7. Inbound Bridge Webhook Endpoints

External bridge daemons (`whatsapp-web.js` / Baileys, `signal-cli`, Telegram TDLib/Bot bridge, IMAP pollers) can push inbound messages directly to the Nexus Chat HTTP server on port `3000`:

- `POST /api/ingest/whatsapp`
  Accepts `{ sender_endpoint | from, sender_display_name | push_name, group_jid?, group_name?, body_text | text, external_message_id?, attachment? }`
- `POST /api/ingest/signal`
  Accepts `{ sender_endpoint | source, sender_display_name | sourceName, group_jid?, group_name?, body_text | message, external_message_id?, attachment? }`
- `POST /api/ingest/telegram`
  Accepts `{ sender_endpoint | username, sender_display_name | first_name, group_jid?, group_name?, body_text | text, external_message_id?, attachment? }`
- `POST /api/ingest/simulate`
  Multi-channel test endpoint (also accessible via **Ingest Test** in the top bar) supporting `whatsapp`, `signal`, `telegram`, `email`, and `instagram`.

---

## 8. Media Cache & P2P Sync

- **On-Demand Media Cache**: Attachment metadata is stored immediately on message arrival, while payload caching happens only when you click **Download to Cache**. Configure the max cache cap (128 MB – 4096 MB) or purge cached files in **Bridges & Settings → Storage & vCard** without deleting message metadata.
- **P2P Sync**: Pair secondary desktop peers (Bluetooth or LAN Direct) via Ed25519 / SAS verification and trigger encrypted delta syncs under **Bridges & Settings → P2P Delta Sync**.
