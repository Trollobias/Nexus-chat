# Folder & Archive Contact View Plan

## Scope & Core Model

* Folders operate in the **chat/contact overview**, and **Archive** is modeled as a system folder (`kind = 'archive'`, `is_system = true`) rather than a separate special-case mode.
* A single contact can belong to **multiple folders** (N:M relationship).
* New contacts or contacts with no folder assignments remain on the **root level** by default.
* Underlying message history and threads remain intact regardless of folder or archive membership.

## Database Schema (`src-tauri/migrations/`)

Add tables to manage folders, N:M contact memberships, and per-chat unread/activity state:

* `app_folders`: `id`, `our_jid`, `name`, `kind` (`'custom'` | `'archive'`), `is_system`, `is_expanded`, `sort_order`, `created_at`.
* `app_folder_contacts`: composite primary key `(folder_id, contact_jid)` plus `our_jid` and `added_at` so a contact can belong to multiple folders.
* `app_chat_state`: primary key `(our_jid, chat_jid)` storing `unread_count`, `last_message_at`, and `last_message_preview`.

## Root-Level Projection Rules

1. **Unassigned Contacts:** Contacts with no rows in `app_folder_contacts` appear on the root level (`root_contact`).
2. **Folder Projection on Expand:** Every folder (`folder`, including the Archive folder) appears on the root level. When `is_expanded = true`, its member contacts are projected directly beneath that folder row (`folder_contact`). When `is_expanded = false`, those projected rows are removed from the root projection.
3. **Multi-Folder & Unread Aggregation:** A folder's unread badge aggregates `unread_count` across its member contacts. If a contact is in both a custom folder and the Archive folder, opening the chat clears `unread_count` once and updates the aggregated counter across every folder containing that contact.