import { useCallback, useEffect, useMemo, useState } from 'react';
import { Moon, Radio, Settings, Sun } from 'lucide-react';
import type {
  AppFolder,
  ChannelType,
  ClassifierMode,
  HydratedContact,
  WorkspaceState,
} from './types/nexus';
import { nexusIpc } from './lib/ipc';
import { Sidebar, type ContactFilter } from './components/Sidebar';
import { ThreadTimeline } from './components/ThreadTimeline';
import { SettingsModal } from './components/SettingsModal';
import {
  ContactEditorModal,
  ResolveDraftModal,
  SimulateIngestModal,
} from './components/Modals';

export default function App() {
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const [activeThreadId, setActiveThreadId] = useState<string | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<ContactFilter>('all');

  const [darkMode, setDarkMode] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [contactEditorTarget, setContactEditorTarget] = useState<
    'new' | HydratedContact | null
  >(null);
  const [resolvingDraft, setResolvingDraft] = useState<HydratedContact | null>(null);
  const [simulateTarget, setSimulateTarget] = useState<
    HydratedContact | 'open' | null
  >(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const loadInitialState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const state = await nexusIpc.getState();
      setWorkspace(state);
      if (state.contacts.length > 0) {
        setSelectedContactId((prev) => prev ?? state.contacts[0].card.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load workspace');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInitialState();
  }, [loadInitialState]);

  const selectedContact = useMemo(() => {
    if (!workspace || !selectedContactId) return null;
    return workspace.contacts.find((c) => c.card.id === selectedContactId) ?? null;
  }, [workspace, selectedContactId]);

  const handleSelectContact = async (contactId: string) => {
    setSelectedContactId(contactId);
    setActiveThreadId('all');
    const target = workspace?.contacts.find((c) => c.card.id === contactId);
    if (target && target.chat_state.unread_count > 0) {
      const { state } = await nexusIpc.markContactRead(contactId);
      setWorkspace(state);
    }
  };

  const handleToggleFolderExpand = async (folder: AppFolder) => {
    const { state } = await nexusIpc.updateFolder(folder.id, {
      is_expanded: !folder.is_expanded,
    });
    setWorkspace(state);
  };

  const handleCreateFolder = async (name: string) => {
    const { state } = await nexusIpc.createFolder(name);
    setWorkspace(state);
  };

  const handleDeleteFolder = async (folderId: string) => {
    const { state } = await nexusIpc.deleteFolder(folderId);
    setWorkspace(state);
  };

  const handleToggleArchive = async (contact: HydratedContact) => {
    if (!workspace) return;
    const archiveFolder = workspace.folders.find((f) => f.kind === 'archive');
    if (!archiveFolder) return;
    const currentlyArchived = contact.folder_ids.includes(archiveFolder.id);
    const nextFolders = currentlyArchived
      ? contact.folder_ids.filter((id) => id !== archiveFolder.id)
      : [...contact.folder_ids, archiveFolder.id];
    const { state } = await nexusIpc.setContactFolders(contact.card.id, nextFolders);
    setWorkspace(state);
  };

  const handleUpdateContactFolders = async (
    contactId: string,
    folderIds: string[]
  ) => {
    const { state } = await nexusIpc.setContactFolders(contactId, folderIds);
    setWorkspace(state);
  };

  const handleDeleteContact = async (contactId: string) => {
    const { state } = await nexusIpc.deleteContact(contactId);
    setWorkspace(state);
    if (selectedContactId === contactId) {
      setSelectedContactId(state.contacts[0]?.card.id ?? null);
    }
  };

  const handleSaveContact = async (payload: {
    id?: string;
    display_name: string;
    kind: 'person' | 'group';
    notes: string;
    endpoints: Array<{ channel_type: ChannelType; endpoint_value: string; label?: string }>;
    folder_ids: string[];
  }) => {
    if (payload.id) {
      await nexusIpc.updateContact(payload.id, {
        display_name: payload.display_name,
        notes: payload.notes,
        endpoints: payload.endpoints,
      });
      const { state } = await nexusIpc.setContactFolders(
        payload.id,
        payload.folder_ids
      );
      setWorkspace(state);
    } else {
      const { contact, state } = await nexusIpc.createContact({
        display_name: payload.display_name,
        kind: payload.kind,
        notes: payload.notes,
        endpoints: payload.endpoints,
        folder_ids: payload.folder_ids,
      });
      setWorkspace(state);
      setSelectedContactId(contact.id);
      setActiveThreadId('all');
    }
  };

  const handleResolveDraft = async (
    action:
      | { mode: 'promote'; display_name: string }
      | { mode: 'merge'; target_contact_id: string }
  ) => {
    if (!resolvingDraft) return;
    const { contact_id, state } = await nexusIpc.resolveDraft(
      resolvingDraft.card.id,
      action
    );
    setWorkspace(state);
    setSelectedContactId(contact_id);
    setActiveThreadId('all');
  };

  const handleSimulateInbound = async (payload: {
    channel_type: ChannelType;
    sender_endpoint: string;
    sender_display_name?: string;
    group_jid?: string;
    subject?: string | null;
    body_text: string;
    attachment?: { filename: string; mime_type: string; size_bytes: number } | null;
  }) => {
    const { contact_id, state } = await nexusIpc.simulateInbound(payload);
    setWorkspace(state);
    setSelectedContactId(contact_id);
    setActiveThreadId('all');
  };

  const handleBulkImportVCard = async (files: string[]) => {
    const { state, ...counts } = await nexusIpc.importVCard(files);
    setWorkspace(state);
    if (!selectedContactId && state.contacts.length > 0) {
      setSelectedContactId(state.contacts[0].card.id);
      setActiveThreadId('all');
    }
    return counts;
  };

  if (loading && !workspace) {
    return (
      <div className="h-screen flex flex-col bg-slate-50 dark:bg-slate-950">
        <div className="h-14 border-b border-slate-200 dark:border-slate-800 px-5 flex items-center justify-between">
          <div className="h-5 w-28 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
          <div className="h-8 w-44 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
        </div>
        <div className="flex-1 flex">
          <div className="w-80 border-r border-slate-200 dark:border-slate-800 p-4 space-y-3">
            {[1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="h-14 rounded-lg bg-slate-200/70 dark:bg-slate-900 animate-pulse"
              />
            ))}
          </div>
          <div className="flex-1 p-6 space-y-4">
            <div className="h-12 w-1/3 rounded-lg bg-slate-200/70 dark:bg-slate-900 animate-pulse" />
            <div className="h-32 w-2/3 rounded-xl bg-slate-200/70 dark:bg-slate-900 animate-pulse" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !workspace) {
    return (
      <div className="h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="max-w-md text-center space-y-3">
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Unable to connect to Nexus Chat core
          </h1>
          <p className="text-sm text-slate-500">{error}</p>
          <button
            type="button"
            onClick={loadInitialState}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-teal-700 text-white"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Top Workspace Header */}
      <header className="h-14 shrink-0 px-4 md:px-5 bg-white dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-8">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
            Nexus Chat
          </span>
          <span className="hidden sm:inline text-xs text-slate-400 dark:text-slate-500 truncate">
            / {workspace.channel_accounts.filter((a) => a.enabled).length} Personal Bridges · {workspace.contacts.length} Contact Cards
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
          >
            {darkMode ? <Sun size={15} /> : <Moon size={15} />}
          </button>

          <button
            type="button"
            onClick={() => setSimulateTarget('open')}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 whitespace-nowrap shrink-0 transition-colors"
          >
            <Radio size={13} />
            <span>Ingest Test</span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 whitespace-nowrap shrink-0 transition-colors"
          >
            <Settings size={13} />
            <span>Bridges & Settings</span>
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
        <Sidebar
          workspace={workspace}
          selectedContactId={selectedContactId}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          filter={filter}
          onFilterChange={setFilter}
          onSelectContact={handleSelectContact}
          onToggleFolderExpand={handleToggleFolderExpand}
          onCreateFolder={handleCreateFolder}
          onDeleteFolder={handleDeleteFolder}
          onOpenNewContact={() => setContactEditorTarget('new')}
          onBulkImportVCard={handleBulkImportVCard}
        />

        <ThreadTimeline
          workspace={workspace}
          contact={selectedContact}
          activeThreadId={activeThreadId}
          onSelectThread={setActiveThreadId}
          onToggleArchive={handleToggleArchive}
          onUpdateContactFolders={handleUpdateContactFolders}
          onOpenEditContact={(c) => setContactEditorTarget(c)}
          onOpenResolveDraft={(c) => setResolvingDraft(c)}
          onOpenSimulateForContact={(c) => setSimulateTarget(c)}
          onDeleteContact={handleDeleteContact}
          onCreateThread={async (cid, title) => {
            const { thread, state } = await nexusIpc.createTopicThread(cid, title);
            setWorkspace(state);
            return thread;
          }}
          onRenameThread={async (tid, title) => {
            const { state } = await nexusIpc.updateTopicThread(tid, { title });
            setWorkspace(state);
          }}
          onMergeThreads={async (src, dst) => {
            const { state } = await nexusIpc.mergeTopicThreads(src, dst);
            setWorkspace(state);
          }}
          onPinThreadAccount={async (tid, accountId) => {
            const { state } = await nexusIpc.updateTopicThread(tid, {
              pinned_channel_account_id: accountId,
            });
            setWorkspace(state);
          }}
          onSendMessage={async (payload) => {
            const { state } = await nexusIpc.sendMessage(payload);
            setWorkspace(state);
          }}
          onReassignMessage={async (msgId, targetThreadId) => {
            const { state } = await nexusIpc.reassignMessage(msgId, targetThreadId);
            setWorkspace(state);
          }}
          onSplitMessageToNewThread={async (msgId, title) => {
            const { thread, state } = await nexusIpc.splitMessageToNewThread(
              msgId,
              title
            );
            setWorkspace(state);
            setActiveThreadId(thread.id);
          }}
          onCacheMedia={async (attId) => {
            const { state } = await nexusIpc.cacheMedia(attId);
            setWorkspace(state);
          }}
          onOpenNewContact={() => setContactEditorTarget('new')}
          onOpenSettings={() => setSettingsOpen(true)}
          onBulkImportVCard={handleBulkImportVCard}
        />
      </div>

      {/* Modals */}
      {settingsOpen && (
        <SettingsModal
          workspace={workspace}
          onClose={() => setSettingsOpen(false)}
          onWorkspaceUpdate={(next) => setWorkspace(next)}
          onAddAccount={async (payload) => {
            const { account, state } = await nexusIpc.addAccount(payload);
            setWorkspace(state);
            return account.id;
          }}
          onDeleteAccount={async (id) => {
            const { state } = await nexusIpc.deleteAccount(id);
            setWorkspace(state);
          }}
          onToggleAccount={async (id) => {
            const { state } = await nexusIpc.toggleAccount(id);
            setWorkspace(state);
          }}
          onPairAccount={async (id) => {
            const { state } = await nexusIpc.pairAccount(id);
            setWorkspace(state);
          }}
          onSyncAccount={async (id) => {
            const { synced_count, state } = await nexusIpc.syncAccount(id);
            setWorkspace(state);
            return synced_count;
          }}
          onUpdateSettings={async (patch: {
            classifier_settings?: { mode?: ClassifierMode; confidence_threshold?: number };
            max_cache_mb?: number;
            wa_bridge_url?: string;
            signal_bridge_url?: string;
            instagram_bridge_url?: string;
          }) => {
            const { state } = await nexusIpc.updateSettings(patch);
            setWorkspace(state);
          }}
          onPurgeCache={async () => {
            const { cleared, state } = await nexusIpc.purgeMediaCache();
            setWorkspace(state);
            return cleared;
          }}
          onPairP2PPeer={async (payload) => {
            const { state } = await nexusIpc.pairP2PPeer(payload);
            setWorkspace(state);
          }}
          onSyncP2PPeer={async (peerId) => {
            const { state } = await nexusIpc.syncP2PPeer(peerId);
            setWorkspace(state);
          }}
          onImportVCard={handleBulkImportVCard}
        />
      )}

      {contactEditorTarget && (
        <ContactEditorModal
          workspace={workspace}
          editingContact={
            contactEditorTarget === 'new' ? null : contactEditorTarget
          }
          onClose={() => setContactEditorTarget(null)}
          onSave={handleSaveContact}
        />
      )}

      {resolvingDraft && (
        <ResolveDraftModal
          workspace={workspace}
          draft={resolvingDraft}
          onClose={() => setResolvingDraft(null)}
          onResolve={handleResolveDraft}
        />
      )}

      {simulateTarget && (
        <SimulateIngestModal
          workspace={workspace}
          initialContact={simulateTarget === 'open' ? selectedContact : simulateTarget}
          onClose={() => setSimulateTarget(null)}
          onSimulate={handleSimulateInbound}
        />
      )}
    </div>
  );
}
