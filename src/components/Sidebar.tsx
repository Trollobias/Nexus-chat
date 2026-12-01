import { useMemo, useRef, useState } from 'react';
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Search,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  AppFolder,
  HydratedContact,
  WorkspaceState,
} from '../types/nexus';
import { formatTimeShort } from '../lib/ipc';
import { ChannelIcon } from './ChannelIcon';
import { ContactAvatar } from './ContactAvatar';

export type ContactFilter = 'all' | 'unread' | 'groups' | 'drafts';

interface SidebarProps {
  workspace: WorkspaceState;
  selectedContactId: string | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  filter: ContactFilter;
  onFilterChange: (f: ContactFilter) => void;
  onSelectContact: (contactId: string) => void;
  onToggleFolderExpand: (folder: AppFolder) => void;
  onCreateFolder: (name: string) => Promise<void>;
  onDeleteFolder: (folderId: string) => Promise<void>;
  onOpenNewContact: () => void;
  onBulkImportVCard: (files: string[]) => Promise<{
    imported_count: number;
    updated_count: number;
    skipped_count: number;
    total_parsed: number;
  }>;
}

export function Sidebar({
  workspace,
  selectedContactId,
  searchQuery,
  onSearchChange,
  filter,
  onFilterChange,
  onSelectContact,
  onToggleFolderExpand,
  onCreateFolder,
  onDeleteFolder,
  onOpenNewContact,
  onBulkImportVCard,
}: SidebarProps) {
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const vcfInputRef = useRef<HTMLInputElement | null>(null);

  const draftCount = useMemo(
    () => workspace.contacts.filter((c) => c.card.is_draft).length,
    [workspace.contacts]
  );

  const unreadContactsCount = useMemo(
    () => workspace.contacts.filter((c) => c.chat_state.unread_count > 0).length,
    [workspace.contacts]
  );

  const folderNameById = useMemo(
    () => new Map(workspace.folders.map((f) => [f.id, f.name])),
    [workspace.folders]
  );

  const matchingContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workspace.contacts.filter((c) => {
      if (filter === 'unread' && c.chat_state.unread_count === 0) return false;
      if (filter === 'groups' && c.card.kind !== 'group') return false;
      if (filter === 'drafts' && !c.card.is_draft) return false;

      if (!q) return true;
      if (c.card.display_name.toLowerCase().includes(q)) return true;
      if (c.endpoints.some((e) => e.endpoint_value.toLowerCase().includes(q))) return true;
      const contactThreads = workspace.threads.filter((t) => t.contact_card_id === c.card.id);
      if (contactThreads.some((t) => t.title.toLowerCase().includes(q))) return true;
      const contactMsgs = workspace.messages.filter((m) => m.contact_card_id === c.card.id);
      if (
        contactMsgs.some(
          (m) =>
            m.body_text.toLowerCase().includes(q) ||
            (m.subject && m.subject.toLowerCase().includes(q))
        )
      ) {
        return true;
      }
      return false;
    });
  }, [workspace.contacts, workspace.threads, workspace.messages, searchQuery, filter]);

  const useProjectionMode = filter === 'all' && searchQuery.trim() === '';

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    await onCreateFolder(newFolderName.trim());
    setNewFolderName('');
    setCreatingFolder(false);
  };

  const renderContactRow = (
    contact: HydratedContact,
    options?: { nestedInFolder?: boolean; keyPrefix?: string }
  ) => {
    const isSelected = contact.card.id === selectedContactId;
    const unread = contact.chat_state.unread_count;
    const folderLabels = contact.folder_ids
      .map((fid) => folderNameById.get(fid))
      .filter((n): n is string => Boolean(n));

    return (
      <button
        key={`${options?.keyPrefix ?? 'root'}-${contact.card.id}`}
        type="button"
        onClick={() => onSelectContact(contact.card.id)}
        className={`w-full text-left flex items-start gap-2.5 py-2.5 pr-3 transition-colors border-b border-slate-100 dark:border-slate-800/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
          options?.nestedInFolder ? 'pl-8' : 'pl-3'
        } ${
          isSelected
            ? 'bg-teal-50/80 dark:bg-teal-950/35'
            : 'hover:bg-slate-100/70 dark:hover:bg-slate-900/70'
        }`}
      >
        <ContactAvatar
          name={contact.card.display_name}
          kind={contact.card.kind}
          avatarPath={contact.card.avatar_path}
          isDraft={contact.card.is_draft}
          size="md"
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`text-sm truncate ${
                unread > 0 || isSelected
                  ? 'font-semibold text-slate-900 dark:text-slate-100'
                  : 'font-medium text-slate-800 dark:text-slate-200'
              }`}
            >
              {contact.card.display_name}
            </span>
            <span className="text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums whitespace-nowrap shrink-0">
              {formatTimeShort(contact.chat_state.last_message_at)}
            </span>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {contact.chat_state.last_message_preview || 'No messages yet'}
          </p>

          <div className="flex items-center justify-between gap-2 mt-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="flex items-center gap-1 shrink-0">
                {contact.channels.map((ch) => (
                  <ChannelIcon key={ch} channel={ch} size={12} />
                ))}
              </div>
              {contact.card.is_draft && (
                <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
                  · Draft review
                </span>
              )}
              {!options?.nestedInFolder && folderLabels.length > 0 && (
                <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  · {folderLabels.join(', ')}
                </span>
              )}
              {options?.nestedInFolder && folderLabels.length > 1 && (
                <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  · +{folderLabels.length - 1} folder
                </span>
              )}
            </div>

            {unread > 0 && (
              <span className="text-[11px] font-mono font-semibold tabular-nums text-teal-700 dark:text-teal-300 shrink-0">
                {unread}
              </span>
            )}
          </div>
        </div>
      </button>
    );
  };

  return (
    <aside className="w-full md:w-[304px] lg:w-[320px] shrink-0 h-full flex flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
      {/* Search + Quick Actions */}
      <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
        <div className="relative flex items-center">
          <Search
            size={14}
            className="absolute left-2.5 text-slate-400 pointer-events-none"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search contacts, topics, messages..."
            aria-label="Global full-text search"
            className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg bg-slate-100/80 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/40 focus:border-teal-600"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X size={13} />
            </button>
          )}
        </div>

        {/* Segmented Filter Control */}
        <div className="grid grid-cols-4 gap-1 p-0.5 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200/70 dark:border-slate-800">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'unread', label: unreadContactsCount > 0 ? `Unread ${unreadContactsCount}` : 'Unread' },
              { id: 'groups', label: 'Groups' },
              { id: 'drafts', label: draftCount > 0 ? `Drafts ${draftCount}` : 'Drafts' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onFilterChange(tab.id)}
              className={`py-1 px-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap truncate tabular-nums ${
                filter === tab.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Folder, Contact & Bulk .vcf Import Row */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => setCreatingFolder((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-teal-700 dark:hover:text-teal-400 whitespace-nowrap transition-colors"
          >
            <FolderPlus size={13} />
            <span>Folder</span>
          </button>
          <button
            type="button"
            onClick={onOpenNewContact}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-teal-700 dark:hover:text-teal-400 whitespace-nowrap transition-colors"
          >
            <UserPlus size={13} />
            <span>Contact</span>
          </button>
          <input
            ref={vcfInputRef}
            type="file"
            accept=".vcf,text/vcard"
            multiple
            className="hidden"
            onChange={async (e) => {
              const fileList = Array.from(e.target.files ?? []);
              if (fileList.length === 0) return;
              const texts = await Promise.all(fileList.map((f) => f.text()));
              const res = await onBulkImportVCard(texts);
              setImportNotice(
                `Imported ${res.imported_count} new · ${res.updated_count} updated · ${res.skipped_count} unchanged`
              );
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => vcfInputRef.current?.click()}
            className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400 hover:text-teal-800 dark:hover:text-teal-300 whitespace-nowrap transition-colors"
          >
            <Upload size={13} />
            <span>Import .vcf</span>
          </button>
        </div>

        {importNotice && (
          <div className="px-2.5 py-1.5 rounded-md bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-[11px] text-teal-800 dark:text-teal-200 flex items-center justify-between gap-2">
            <span className="truncate">{importNotice}</span>
            <button type="button" onClick={() => setImportNotice(null)} aria-label="Dismiss notice">
              <X size={12} />
            </button>
          </div>
        )}

        {creatingFolder && (
          <form onSubmit={handleCreateFolderSubmit} className="flex items-center gap-1.5 pt-1">
            <input
              type="text"
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder name..."
              className="flex-1 min-w-0 px-2.5 py-1 text-xs rounded-md bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-600"
            />
            <button
              type="submit"
              className="px-2.5 py-1 text-xs font-medium rounded-md bg-teal-700 text-white hover:bg-teal-800 whitespace-nowrap"
            >
              Add
            </button>
            <button
              type="button"
              onClick={() => {
                setCreatingFolder(false);
                setNewFolderName('');
              }}
              className="p-1 text-slate-400 hover:text-slate-600"
              aria-label="Cancel folder"
            >
              <X size={13} />
            </button>
          </form>
        )}
      </div>

      {/* Contact & Folder Root Projection List */}
      <div className="flex-1 overflow-y-auto">
        {useProjectionMode ? (
          <div>
            {workspace.root_projection.map((row) => {
              if (row.row_type === 'folder') {
                const { folder, member_count, unread_count } = row;
                const isArchive = folder.kind === 'archive';

                return (
                  <div
                    key={`folder-${folder.id}`}
                    className={`group flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100 dark:border-slate-800/80 ${
                      isArchive
                        ? 'bg-slate-50/80 dark:bg-slate-900/50'
                        : 'bg-slate-50/40 dark:bg-slate-900/25'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onToggleFolderExpand(folder)}
                      className="flex-1 min-w-0 flex items-center gap-2 text-left focus-visible:outline-none"
                    >
                      {folder.is_expanded ? (
                        <ChevronDown size={14} className="text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight size={14} className="text-slate-400 shrink-0" />
                      )}
                      {isArchive ? (
                        <Archive size={14} className="text-slate-500 dark:text-slate-400 shrink-0" />
                      ) : folder.is_expanded ? (
                        <FolderOpen size={14} className="text-teal-700 dark:text-teal-400 shrink-0" />
                      ) : (
                        <Folder size={14} className="text-slate-500 dark:text-slate-400 shrink-0" />
                      )}
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {folder.name}
                      </span>
                      <span className="text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums shrink-0">
                        ({member_count})
                      </span>
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      {unread_count > 0 && (
                        <span className="text-[11px] font-mono font-semibold tabular-nums text-teal-700 dark:text-teal-300">
                          {unread_count}
                        </span>
                      )}
                      {!folder.is_system && (
                        <button
                          type="button"
                          onClick={() => onDeleteFolder(folder.id)}
                          title="Delete folder"
                          aria-label={`Delete folder ${folder.name}`}
                          className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-rose-600 transition-opacity"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              if (row.row_type === 'folder_contact') {
                return renderContactRow(row.contact, {
                  nestedInFolder: true,
                  keyPrefix: `fld-${row.folder_id}`,
                });
              }

              return renderContactRow(row.contact, {
                nestedInFolder: false,
                keyPrefix: 'root',
              });
            })}

            {workspace.contacts.length === 0 && (
              <div className="p-6 text-center space-y-3 border-b border-slate-100 dark:border-slate-800/70">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Your address book is empty
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Import contacts in bulk from one or more <span className="font-mono">.vcf</span> files, or create a contact manually.
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => vcfInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 whitespace-nowrap"
                  >
                    <Upload size={13} />
                    <span>Bulk Import .vcf</span>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenNewContact}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <UserPlus size={13} />
                    <span>New Contact</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : matchingContacts.length > 0 ? (
          <div>
            {matchingContacts.map((c) =>
              renderContactRow(c, { nestedInFolder: false, keyPrefix: 'filter' })
            )}
          </div>
        ) : (
          <div className="p-6 text-center space-y-2">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              No matching contacts or messages
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Try clearing your search query or switching to the All tab.
            </p>
          </div>
        )}
      </div>
    </aside>
  );
}
