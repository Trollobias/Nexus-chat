import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  FolderInput,
  GitMerge,
  HardDrive,
  Layers,
  Paperclip,
  Pin,
  PinOff,
  Plus,
  Radio,
  Search,
  Send,
  Settings,
  Split,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import type {
  HydratedContact,
  Message,
  TopicThread,
  WorkspaceState,
} from '../types/nexus';
import {
  formatBytes,
  formatTimeShort,
  resolveDefaultReplyAccount,
} from '../lib/ipc';
import { ChannelIcon, channelLabel } from './ChannelIcon';
import { ContactAvatar } from './ContactAvatar';

interface ThreadTimelineProps {
  workspace: WorkspaceState;
  contact: HydratedContact | null;
  activeThreadId: string | 'all';
  onSelectThread: (threadId: string | 'all') => void;
  onToggleArchive: (contact: HydratedContact) => Promise<void>;
  onUpdateContactFolders: (contactId: string, folderIds: string[]) => Promise<void>;
  onOpenEditContact: (contact: HydratedContact) => void;
  onOpenResolveDraft: (contact: HydratedContact) => void;
  onOpenSimulateForContact: (contact: HydratedContact) => void;
  onDeleteContact: (contactId: string) => Promise<void>;
  onCreateThread: (contactId: string, title: string) => Promise<TopicThread>;
  onRenameThread: (threadId: string, title: string) => Promise<void>;
  onMergeThreads: (sourceThreadId: string, targetThreadId: string) => Promise<void>;
  onPinThreadAccount: (threadId: string, accountId: string | null) => Promise<void>;
  onSendMessage: (payload: {
    contact_card_id: string;
    topic_thread_id: string;
    channel_account_id: string;
    body_text: string;
    subject?: string | null;
  }) => Promise<void>;
  onReassignMessage: (messageId: string, targetThreadId: string) => Promise<void>;
  onSplitMessageToNewThread: (messageId: string, title: string) => Promise<void>;
  onCacheMedia: (attachmentId: string) => Promise<void>;
  onOpenNewContact?: () => void;
  onOpenSettings?: () => void;
  onBulkImportVCard?: (files: string[]) => Promise<{
    imported_count: number;
    updated_count: number;
    skipped_count: number;
    total_parsed: number;
  }>;
}

export function ThreadTimeline({
  workspace,
  contact,
  activeThreadId,
  onSelectThread,
  onToggleArchive,
  onUpdateContactFolders,
  onOpenEditContact,
  onOpenResolveDraft,
  onOpenSimulateForContact,
  onDeleteContact,
  onCreateThread,
  onRenameThread,
  onMergeThreads,
  onPinThreadAccount,
  onSendMessage,
  onReassignMessage,
  onSplitMessageToNewThread,
  onCacheMedia,
  onOpenNewContact,
  onOpenSettings,
  onBulkImportVCard,
}: ThreadTimelineProps) {
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [topicsExpanded, setTopicsExpanded] = useState(false);
  const [topicFilter, setTopicFilter] = useState('');
  const [addingTopic, setAddingTopic] = useState(false);
  const [newTopicTitle, setNewTopicTitle] = useState('');
  const [renamingThread, setRenamingThread] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergingThread, setMergingThread] = useState(false);

  const [splittingMessageId, setSplittingMessageId] = useState<string | null>(null);
  const [splitTitle, setSplitTitle] = useState('');

  const [overrideAccountId, setOverrideAccountId] = useState<string | null>(null);
  const [emailSubject, setEmailSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [emptyImportNotice, setEmptyImportNotice] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const topicListEndRef = useRef<HTMLDivElement | null>(null);
  const emptyVcfInputRef = useRef<HTMLInputElement | null>(null);

  const archiveFolder = useMemo(
    () => workspace.folders.find((f) => f.kind === 'archive'),
    [workspace.folders]
  );

  const isArchived = Boolean(
    contact && archiveFolder && contact.folder_ids.includes(archiveFolder.id)
  );

  // Topics ordered chronologically ascending so the topic with the most recent message is at the bottom
  const contactThreads = useMemo(() => {
    if (!contact) return [];
    return workspace.threads
      .filter((t) => t.contact_card_id === contact.card.id)
      .sort((a, b) => a.last_message_at.localeCompare(b.last_message_at));
  }, [workspace.threads, contact]);

  const filteredTopics = useMemo(() => {
    const q = topicFilter.trim().toLowerCase();
    if (!q) return contactThreads;
    return contactThreads.filter((t) => t.title.toLowerCase().includes(q));
  }, [contactThreads, topicFilter]);

  const threadById = useMemo(
    () => new Map(contactThreads.map((t) => [t.id, t])),
    [contactThreads]
  );

  const contactMessages = useMemo(() => {
    if (!contact) return [];
    return workspace.messages.filter((m) => m.contact_card_id === contact.card.id);
  }, [workspace.messages, contact]);

  const visibleMessages = useMemo(() => {
    if (activeThreadId === 'all') return contactMessages;
    return contactMessages.filter((m) => m.topic_thread_id === activeThreadId);
  }, [contactMessages, activeThreadId]);

  const activeThread = useMemo(() => {
    if (activeThreadId === 'all') {
      return contactThreads.find((t) => t.is_general) ?? contactThreads[contactThreads.length - 1] ?? null;
    }
    return threadById.get(activeThreadId) ?? contactThreads[0] ?? null;
  }, [activeThreadId, contactThreads, threadById]);

  const replyResolution = useMemo(() => {
    if (!contact) return { account: null, reason: 'fallback' as const };
    return resolveDefaultReplyAccount({
      activeThread,
      contactMessages,
      threadMessages: visibleMessages,
      contactChannels: contact.channels,
      accounts: workspace.channel_accounts,
    });
  }, [contact, activeThread, contactMessages, visibleMessages, workspace.channel_accounts]);

  const selectedAccount = useMemo(() => {
    if (overrideAccountId) {
      return (
        workspace.channel_accounts.find((a) => a.id === overrideAccountId) ??
        replyResolution.account
      );
    }
    return replyResolution.account;
  }, [overrideAccountId, workspace.channel_accounts, replyResolution.account]);

  useEffect(() => {
    setOverrideAccountId(null);
    setFolderMenuOpen(false);
    setAddingTopic(false);
    setRenamingThread(false);
    setMergingThread(false);
    setSplittingMessageId(null);
    setErrorBanner(null);
  }, [contact?.card.id, activeThreadId]);

  useEffect(() => {
    setTopicsExpanded(false);
    setTopicFilter('');
  }, [contact?.card.id]);

  useEffect(() => {
    if (topicsExpanded) {
      topicListEndRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [topicsExpanded]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [visibleMessages.length]);

  if (!contact) {
    const isWorkspaceEmpty = workspace.contacts.length === 0;
    return (
      <main className="flex-1 flex flex-col items-center justify-center p-8 bg-slate-50 dark:bg-slate-950 text-center">
        <div className="max-w-md space-y-4">
          <div className="space-y-2">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {isWorkspaceEmpty ? 'Your Nexus Chat workspace is ready' : 'Select a Contact Card'}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {isWorkspaceEmpty
                ? 'Import existing contacts from one or more .vcf address book files, create a Contact Card manually, or configure your messaging bridges.'
                : 'Choose a person, group, or expanded folder contact from the sidebar to inspect cross-channel topic threads and route replies.'}
            </p>
          </div>

          {emptyImportNotice && (
            <div className="rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 px-3 py-2 text-xs text-teal-800 dark:text-teal-200">
              {emptyImportNotice}
            </div>
          )}

          {isWorkspaceEmpty && (
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              {onBulkImportVCard && (
                <>
                  <input
                    ref={emptyVcfInputRef}
                    type="file"
                    accept=".vcf,text/vcard"
                    multiple
                    className="hidden"
                    onChange={async (e) => {
                      const files = Array.from(e.target.files ?? []);
                      if (files.length === 0) return;
                      const contents = await Promise.all(files.map((f) => f.text()));
                      const res = await onBulkImportVCard(contents);
                      setEmptyImportNotice(
                        `Imported ${res.imported_count} new, updated ${res.updated_count} existing, skipped ${res.skipped_count} unchanged.`
                      );
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => emptyVcfInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Upload size={13} />
                    <span>Bulk Import .vcf</span>
                  </button>
                </>
              )}

              {onOpenNewContact && (
                <button
                  type="button"
                  onClick={onOpenNewContact}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
                >
                  <UserPlus size={13} />
                  <span>New Contact</span>
                </button>
              )}

              {onOpenSettings && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Settings size={13} />
                  <span>Bridges &amp; Settings</span>
                </button>
              )}
            </div>
          )}
        </div>
      </main>
    );
  }

  const accountById = new Map(workspace.channel_accounts.map((a) => [a.id, a]));
  const folderNameById = new Map(workspace.folders.map((f) => [f.id, f.name]));
  const showBubbleCornerName = contact.card.kind === 'group' || contact.card.is_draft;

  const handleToggleFolderMembership = async (folderId: string) => {
    const exists = contact.folder_ids.includes(folderId);
    const next = exists
      ? contact.folder_ids.filter((id) => id !== folderId)
      : [...contact.folder_ids, folderId];
    await onUpdateContactFolders(contact.card.id, next);
  };

  const handleCreateTopicSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTopicTitle.trim()) return;
    const created = await onCreateThread(contact.card.id, newTopicTitle.trim());
    setNewTopicTitle('');
    setAddingTopic(false);
    onSelectThread(created.id);
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || !renameValue.trim()) return;
    await onRenameThread(activeThread.id, renameValue.trim());
    setRenamingThread(false);
  };

  const handleMergeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || !mergeTargetId) return;
    await onMergeThreads(activeThread.id, mergeTargetId);
    setMergingThread(false);
    onSelectThread(mergeTargetId);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftBody.trim() || !selectedAccount || !activeThread) return;
    setSending(true);
    setErrorBanner(null);
    try {
      await onSendMessage({
        contact_card_id: contact.card.id,
        topic_thread_id: activeThread.id,
        channel_account_id: selectedAccount.id,
        body_text: draftBody.trim(),
        subject: selectedAccount.channel_type === 'email' ? emailSubject.trim() || null : null,
      });
      setDraftBody('');
      setEmailSubject('');
      setOverrideAccountId(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setSending(false);
    }
  };

  const handleCacheClick = async (attId: string) => {
    setErrorBanner(null);
    try {
      await onCacheMedia(attId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Media cache error');
    }
  };

  const isPinnedToCurrent = Boolean(
    activeThread &&
      selectedAccount &&
      activeThread.pinned_channel_account_id === selectedAccount.id
  );

  const selectedTopicLabel =
    activeThreadId === 'all'
      ? `All Topics (${contactMessages.length})`
      : `${activeThread?.title ?? 'General'} (${visibleMessages.length})`;

  return (
    <main className="flex-1 min-w-0 h-full flex flex-col bg-slate-50/70 dark:bg-slate-950">
      {/* Contact Card Header */}
      <header className="px-5 py-3.5 bg-white dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <ContactAvatar
            name={contact.card.display_name}
            kind={contact.card.kind}
            avatarPath={contact.card.avatar_path}
            isDraft={contact.card.is_draft}
            size="lg"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                {contact.card.display_name}
              </h2>
              <span className="text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap">
                · {contact.card.kind === 'group' ? 'Group Contact Card' : 'Person'}
              </span>
              {contact.folder_ids.length > 0 && (
                <span className="text-xs text-slate-500 dark:text-slate-400 truncate hidden sm:inline">
                  · {contact.folder_ids.map((id) => folderNameById.get(id)).filter(Boolean).join(', ')}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {contact.endpoints.map((ep) => (
                <span key={ep.id} className="inline-flex items-center gap-1 whitespace-nowrap">
                  <ChannelIcon channel={ep.channel_type} size={12} />
                  <span className="font-mono text-[11px]">{ep.endpoint_value}</span>
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Header Actions */}
        <div className="flex items-center gap-2 shrink-0 relative">
          <button
            type="button"
            onClick={() => onOpenSimulateForContact(contact)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
          >
            <Radio size={13} />
            <span>Simulate Inbound</span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setFolderMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
            >
              <FolderInput size={13} />
              <span>Folders</span>
            </button>

            {folderMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-60 z-30 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg p-2 space-y-1">
                <div className="px-2 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Assign to folders (multi-folder)
                </div>
                {workspace.folders.map((folder) => {
                  const checked = contact.folder_ids.includes(folder.id);
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => handleToggleFolderMembership(folder.id)}
                      className="w-full flex items-center justify-between gap-2 px-2 py-1.5 text-xs rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-left text-slate-800 dark:text-slate-200"
                    >
                      <span className="truncate">{folder.name}</span>
                      {checked && <Check size={13} className="text-teal-700 dark:text-teal-400 shrink-0" />}
                    </button>
                  );
                })}
                <div className="pt-1 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 px-2">
                  Unchecking all returns contact to root level.
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onToggleArchive(contact)}
            title={isArchived ? 'Unarchive contact' : 'Move to Archive folder'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
          >
            {isArchived ? <ArchiveRestore size={13} /> : <Archive size={13} />}
            <span>{isArchived ? 'Unarchive' : 'Archive'}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenEditContact(contact)}
            aria-label="Edit contact card"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 transition-colors"
          >
            <Edit3 size={14} />
          </button>

          <button
            type="button"
            onClick={() => onDeleteContact(contact.card.id)}
            aria-label="Delete contact card"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 shrink-0 transition-colors"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </header>

      {/* Draft Review Banner */}
      {contact.card.is_draft && (
        <div className="px-5 py-2.5 bg-amber-50/90 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800/70 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-amber-900 dark:text-amber-200">
            <span className="font-semibold">Draft Contact Card:</span>{' '}
            Auto-created from an unknown sender endpoint so no message is dropped. Promote to a contact or merge into an existing card.
          </div>
          <button
            type="button"
            onClick={() => onOpenResolveDraft(contact)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-800 text-white hover:bg-amber-900 whitespace-nowrap shrink-0 transition-colors"
          >
            <UserCheck size={13} />
            <span>Promote or Merge Draft</span>
          </button>
        </div>
      )}

      {/* Unfolding Topic List Bar (clean non-overlapping row) */}
      <div className="bg-white dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
        <div className="px-5 py-2 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setTopicsExpanded((v) => !v)}
            className="inline-flex items-center gap-2 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
          >
            <Layers size={13} className="text-teal-700 dark:text-teal-400" />
            <span className="tabular-nums">{selectedTopicLabel}</span>
            <span className="text-slate-400 dark:text-slate-500 font-normal tabular-nums">
              · {contactThreads.length} {contactThreads.length === 1 ? 'topic' : 'topics'}
            </span>
            {topicsExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {addingTopic ? (
              <form onSubmit={handleCreateTopicSubmit} className="inline-flex items-center gap-1.5">
                <input
                  type="text"
                  autoFocus
                  value={newTopicTitle}
                  onChange={(e) => setNewTopicTitle(e.target.value)}
                  placeholder="New topic title..."
                  className="w-40 px-2.5 py-1 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-600"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1 text-xs font-medium rounded-md bg-teal-700 text-white whitespace-nowrap shrink-0"
                >
                  Create
                </button>
                <button
                  type="button"
                  onClick={() => setAddingTopic(false)}
                  className="px-2 py-1 text-xs text-slate-500 whitespace-nowrap shrink-0"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setAddingTopic(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/30 rounded-md whitespace-nowrap shrink-0"
              >
                <Plus size={13} />
                <span>New Topic</span>
              </button>
            )}

            {activeThreadId !== 'all' && activeThread && !activeThread.is_general && (
              <>
                {renamingThread ? (
                  <form onSubmit={handleRenameSubmit} className="inline-flex items-center gap-1.5">
                    <input
                      type="text"
                      autoFocus
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      className="w-36 px-2 py-1 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <button
                      type="submit"
                      className="px-2.5 py-1 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-md whitespace-nowrap shrink-0"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingThread(false)}
                      className="px-2 py-1 text-xs text-slate-500 whitespace-nowrap shrink-0"
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setRenameValue(activeThread.title);
                      setRenamingThread(true);
                    }}
                    className="px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-900 rounded-md whitespace-nowrap shrink-0"
                  >
                    Rename
                  </button>
                )}

                {contactThreads.length > 1 && (
                  mergingThread ? (
                    <form onSubmit={handleMergeSubmit} className="inline-flex items-center gap-1.5">
                      <select
                        value={mergeTargetId}
                        onChange={(e) => setMergeTargetId(e.target.value)}
                        className="px-2 py-1 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      >
                        <option value="">Merge into...</option>
                        {contactThreads
                          .filter((t) => t.id !== activeThread.id)
                          .map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.title}
                            </option>
                          ))}
                      </select>
                      <button
                        type="submit"
                        className="px-2.5 py-1 text-xs font-medium bg-teal-700 text-white rounded-md whitespace-nowrap shrink-0"
                      >
                        Merge
                      </button>
                      <button
                        type="button"
                        onClick={() => setMergingThread(false)}
                        className="px-2 py-1 text-xs text-slate-500 whitespace-nowrap shrink-0"
                      >
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setMergeTargetId('');
                        setMergingThread(true);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-900 rounded-md whitespace-nowrap shrink-0"
                    >
                      <GitMerge size={12} />
                      <span>Merge</span>
                    </button>
                  )
                )}
              </>
            )}
          </div>
        </div>

        {/* Downward-Unfolding Topic List (most recently active topic at the bottom) */}
        {topicsExpanded && (
          <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50">
            {contactThreads.length > 4 && (
              <div className="px-5 py-2 border-b border-slate-200/70 dark:border-slate-800 flex items-center gap-2">
                <Search size={13} className="text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={topicFilter}
                  onChange={(e) => setTopicFilter(e.target.value)}
                  placeholder={`Filter ${contactThreads.length} topics...`}
                  className="flex-1 bg-transparent text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                />
              </div>
            )}

            <div className="max-h-64 overflow-y-auto divide-y divide-slate-200/60 dark:divide-slate-800/70">
              <button
                type="button"
                onClick={() => {
                  onSelectThread('all');
                  setTopicsExpanded(false);
                }}
                className={`w-full px-5 py-2 flex items-center justify-between gap-4 text-left transition-colors ${
                  activeThreadId === 'all'
                    ? 'bg-teal-50/90 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                    : 'hover:bg-slate-100/70 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                }`}
              >
                <span className="text-xs font-semibold">All Topics (Unified Timeline)</span>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {contactMessages.length} msgs
                </span>
              </button>

              {filteredTopics.map((thread, idx) => {
                const threadMsgs = contactMessages.filter(
                  (m) => m.topic_thread_id === thread.id
                );
                const latestMsg = threadMsgs[threadMsgs.length - 1];
                const selected = activeThreadId === thread.id;
                const isBottomMostRecent = idx === filteredTopics.length - 1;

                return (
                  <button
                    key={thread.id}
                    type="button"
                    onClick={() => {
                      onSelectThread(thread.id);
                      setTopicsExpanded(false);
                    }}
                    className={`w-full px-5 py-2.5 flex items-center justify-between gap-4 text-left transition-colors ${
                      selected
                        ? 'bg-teal-50/90 dark:bg-teal-950/40'
                        : 'hover:bg-slate-100/70 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        {thread.pinned_channel_account_id && (
                          <Pin size={11} className="text-teal-700 dark:text-teal-400 shrink-0" />
                        )}
                        <span
                          className={`text-xs font-semibold truncate ${
                            selected
                              ? 'text-teal-800 dark:text-teal-200'
                              : 'text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {thread.title}
                        </span>
                        {isBottomMostRecent && (
                          <span className="text-[11px] text-teal-700 dark:text-teal-400 shrink-0">
                            · Latest
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {latestMsg ? latestMsg.body_text : 'No messages yet'}
                      </p>
                    </div>

                    <div className="flex items-center gap-3 shrink-0 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      <span>{threadMsgs.length}</span>
                      <span>{formatTimeShort(thread.last_message_at)}</span>
                    </div>
                  </button>
                );
              })}
              <div ref={topicListEndRef} />
            </div>
          </div>
        )}
      </div>

      {/* Unified Message Stream */}
      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
        {visibleMessages.length === 0 ? (
          <div className="py-16 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No messages in this topic thread yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Send a reply below or simulate an incoming message to test on-device topic classification.
            </p>
          </div>
        ) : (
          visibleMessages.map((msg: Message) => {
            const isOutbound = msg.direction === 'outbound';
            const thread = threadById.get(msg.topic_thread_id);
            const account = accountById.get(msg.channel_account_id);
            const suggestedThread = msg.suggested_topic_thread_id
              ? threadById.get(msg.suggested_topic_thread_id)
              : null;
            const cornerAuthorName =
              showBubbleCornerName && !isOutbound
                ? msg.sender_display_name || msg.sender_endpoint
                : null;

            return (
              <article
                key={msg.id}
                className={`group flex flex-col ${isOutbound ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-2xl w-full sm:w-auto min-w-[280px] rounded-xl px-4 py-3 border transition-colors ${
                    isOutbound
                      ? 'bg-slate-900 dark:bg-slate-800 text-white border-slate-900 dark:border-slate-700'
                      : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {/* Unboxed Message Header: Channel/Time on left, Sender DisplayName in upper-right for Groups & Unknown chats */}
                  <div className="flex items-start justify-between gap-4 mb-1.5">
                    <div
                      className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] ${
                        isOutbound ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1 font-medium">
                        <ChannelIcon channel={msg.channel_type} size={12} />
                        <span>{channelLabel(msg.channel_type)}</span>
                      </span>
                      {account && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{account.label}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatTimeShort(msg.sent_at)}
                      </span>
                      {thread && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              isOutbound
                                ? 'text-teal-300'
                                : 'text-teal-700 dark:text-teal-400 font-medium'
                            }
                          >
                            {thread.title}
                          </span>
                        </>
                      )}
                    </div>

                    {cornerAuthorName && (
                      <span className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 text-right whitespace-nowrap shrink-0">
                        {cornerAuthorName}
                      </span>
                    )}
                  </div>

                  {msg.subject && (
                    <div
                      className={`text-xs font-semibold mb-1 ${
                        isOutbound ? 'text-slate-100' : 'text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {msg.subject}
                    </div>
                  )}

                  <p className="text-sm leading-relaxed whitespace-pre-wrap">
                    {msg.body_text}
                  </p>

                  {/* On-Demand Media Attachments */}
                  {msg.attachments.length > 0 && (
                    <div className="mt-2.5 pt-2.5 border-t border-slate-200/30 dark:border-slate-700/60 space-y-1.5">
                      {msg.attachments.map((att) => (
                        <div
                          key={att.id}
                          className={`flex items-center justify-between gap-3 text-xs rounded-lg px-2.5 py-2 border ${
                            isOutbound
                              ? 'bg-slate-800/80 border-slate-700 text-slate-200'
                              : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Paperclip size={13} className="shrink-0 text-slate-400" />
                            <div className="min-w-0">
                              <div className="font-medium truncate">{att.filename}</div>
                              <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                                {att.mime_type} · {formatBytes(att.size_bytes)}
                              </div>
                            </div>
                          </div>

                          {att.cache_status === 'cached' ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
                              <HardDrive size={12} />
                              <span>Cached locally</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleCacheClick(att.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-teal-700 text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
                            >
                              <Download size={12} />
                              <span>Fetch & Cache</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Local Classifier Reason & Thread Reassignment Footer */}
                  <div
                    className={`mt-2 pt-1.5 flex flex-wrap items-center justify-between gap-3 text-[11px] ${
                      isOutbound ? 'text-slate-400' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    <span>
                      {msg.classification_reason}
                      {msg.direction === 'inbound' && (
                        <span className="font-mono tabular-nums">
                          {' '}· {Math.round(msg.topic_confidence * 100)}%
                        </span>
                      )}
                    </span>

                    <div className="flex items-center gap-2 opacity-80 group-hover:opacity-100 transition-opacity">
                      {suggestedThread &&
                        suggestedThread.id !== msg.topic_thread_id && (
                          <button
                            type="button"
                            onClick={() => onReassignMessage(msg.id, suggestedThread.id)}
                            className="text-teal-700 dark:text-teal-400 hover:underline whitespace-nowrap"
                          >
                            Accept "{suggestedThread.title}"
                          </button>
                        )}

                      <select
                        aria-label="Move message to topic thread"
                        value={msg.topic_thread_id}
                        onChange={(e) => onReassignMessage(msg.id, e.target.value)}
                        className={`text-[11px] rounded px-1.5 py-0.5 border focus:outline-none ${
                          isOutbound
                            ? 'bg-slate-800 border-slate-700 text-slate-200'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {contactThreads.map((t) => (
                          <option key={t.id} value={t.id}>
                            Move: {t.title}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => {
                          setSplittingMessageId(msg.id);
                          setSplitTitle('');
                        }}
                        title="Split message into new topic thread"
                        className="inline-flex items-center gap-1 hover:text-teal-600 dark:hover:text-teal-400 whitespace-nowrap"
                      >
                        <Split size={11} />
                        <span>Split</span>
                      </button>
                    </div>
                  </div>

                  {splittingMessageId === msg.id && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!splitTitle.trim()) return;
                        const t = splitTitle.trim();
                        setSplittingMessageId(null);
                        await onSplitMessageToNewThread(msg.id, t);
                      }}
                      className="mt-2 pt-2 border-t border-slate-200/40 flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={splitTitle}
                        onChange={(e) => setSplitTitle(e.target.value)}
                        placeholder="New topic name..."
                        className="flex-1 px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="submit"
                        className="px-2.5 py-1 text-xs font-medium rounded bg-teal-700 text-white"
                      >
                        Split
                      </button>
                      <button
                        type="button"
                        onClick={() => setSplittingMessageId(null)}
                        className="px-2 py-1 text-xs text-slate-400"
                      >
                        Cancel
                      </button>
                    </form>
                  )}
                </div>
              </article>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Channel-Aware Smart Composer */}
      <footer className="p-4 bg-white dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800">
        {errorBanner && (
          <div className="mb-2.5 px-3 py-2 text-xs rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300">
            {errorBanner}
          </div>
        )}

        <form onSubmit={handleSend} className="space-y-2.5">
          {/* Reply Routing Status & Override Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              {selectedAccount && (
                <>
                  <ChannelIcon channel={selectedAccount.channel_type} size={14} />
                  <span className="font-medium text-slate-700 dark:text-slate-200">
                    Replying via {selectedAccount.label} ({selectedAccount.identifier})
                  </span>
                  <span className="text-slate-400 dark:text-slate-500">
                    ·{' '}
                    {overrideAccountId
                      ? 'One-off channel override'
                      : replyResolution.reason === 'pinned'
                        ? 'Pinned to thread'
                        : replyResolution.reason === 'last_inbound'
                          ? 'Defaulted from last incoming message'
                          : 'Default contact channel'}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <select
                aria-label="Override reply channel and account"
                value={selectedAccount?.id ?? ''}
                onChange={(e) => setOverrideAccountId(e.target.value)}
                className="px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 focus:outline-none focus:border-teal-600"
              >
                {workspace.channel_accounts
                  .filter((a) => a.enabled)
                  .map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {channelLabel(acc.channel_type)} · {acc.label}
                    </option>
                  ))}
              </select>

              {activeThread && selectedAccount && (
                <button
                  type="button"
                  onClick={() =>
                    onPinThreadAccount(
                      activeThread.id,
                      isPinnedToCurrent ? null : selectedAccount.id
                    )
                  }
                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    isPinnedToCurrent
                      ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900'
                  }`}
                >
                  {isPinnedToCurrent ? <PinOff size={12} /> : <Pin size={12} />}
                  <span>{isPinnedToCurrent ? 'Unpin' : 'Pin to Thread'}</span>
                </button>
              )}
            </div>
          </div>

          {selectedAccount?.channel_type === 'email' && (
            <input
              type="text"
              value={emailSubject}
              onChange={(e) => setEmailSubject(e.target.value)}
              placeholder={
                activeThread && !activeThread.is_general
                  ? `Subject: Re: ${activeThread.title}`
                  : 'Email Subject...'
              }
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-600"
            />
          )}

          <div className="flex items-end gap-2">
            <textarea
              rows={2}
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend(e);
                }
              }}
              placeholder={
                activeThread
                  ? `Write to ${contact.card.display_name} in "${activeThread.title}"...`
                  : 'Write a message...'
              }
              className="flex-1 resize-none px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-600"
            />
            <button
              type="submit"
              disabled={sending || !draftBody.trim() || !selectedAccount}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium rounded-xl bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 transition-colors"
            >
              <Send size={15} />
              <span>Send</span>
            </button>
          </div>
        </form>
      </footer>
    </main>
  );
}
