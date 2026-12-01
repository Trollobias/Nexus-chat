import { useState } from 'react';
import { GitMerge, Plus, Trash2, UserCheck, X } from 'lucide-react';
import type { ChannelType, HydratedContact, WorkspaceState } from '../types/nexus';

interface ContactEditorModalProps {
  workspace: WorkspaceState;
  editingContact: HydratedContact | null;
  onClose: () => void;
  onSave: (payload: {
    id?: string;
    display_name: string;
    kind: 'person' | 'group';
    notes: string;
    endpoints: Array<{ channel_type: ChannelType; endpoint_value: string; label?: string }>;
    folder_ids: string[];
  }) => Promise<void>;
}

export function ContactEditorModal({
  workspace,
  editingContact,
  onClose,
  onSave,
}: ContactEditorModalProps) {
  const [displayName, setDisplayName] = useState(
    editingContact?.card.display_name ?? ''
  );
  const [kind, setKind] = useState<'person' | 'group'>(
    editingContact?.card.kind ?? 'person'
  );
  const [notes, setNotes] = useState(editingContact?.card.notes ?? '');
  const [endpoints, setEndpoints] = useState<
    Array<{ channel_type: ChannelType; endpoint_value: string; label: string }>
  >(
    editingContact?.endpoints.map((e) => ({
      channel_type: e.channel_type,
      endpoint_value: e.endpoint_value,
      label: e.label,
    })) ?? [{ channel_type: 'whatsapp', endpoint_value: '', label: 'WhatsApp' }]
  );
  const [folderIds, setFolderIds] = useState<string[]>(
    editingContact?.folder_ids ?? []
  );

  const toggleFolder = (fid: string) => {
    setFolderIds((prev) =>
      prev.includes(fid) ? prev.filter((x) => x !== fid) : [...prev, fid]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) return;
    await onSave({
      id: editingContact?.card.id,
      display_name: displayName.trim(),
      kind,
      notes,
      endpoints: endpoints.filter((e) => e.endpoint_value.trim()),
      folder_ids: folderIds,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {editingContact ? 'Edit Contact Card' : 'New Contact Card'}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close">
            <X size={16} className="text-slate-500" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2 space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Display Name
              </label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Name or Group title..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Card Kind
              </label>
              <select
                disabled={Boolean(editingContact)}
                value={kind}
                onChange={(e) => setKind(e.target.value as 'person' | 'group')}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 disabled:opacity-60"
              >
                <option value="person">Person</option>
                <option value="group">Group Chat</option>
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Channel Endpoints
              </label>
              <button
                type="button"
                onClick={() =>
                  setEndpoints((prev) => [
                    ...prev,
                    { channel_type: 'email', endpoint_value: '', label: 'Email' },
                  ])
                }
                className="inline-flex items-center gap-1 text-xs text-teal-700 dark:text-teal-400 font-medium"
              >
                <Plus size={12} />
                <span>Add Endpoint</span>
              </button>
            </div>

            <div className="space-y-2">
              {endpoints.map((ep, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <select
                    value={ep.channel_type}
                    onChange={(e) => {
                      const next = [...endpoints];
                      next[idx].channel_type = e.target.value as ChannelType;
                      setEndpoints(next);
                    }}
                    className="w-28 px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    <option value="whatsapp">WhatsApp</option>
                    <option value="signal">Signal</option>
                    <option value="telegram">Telegram</option>
                    <option value="email">Email</option>
                    <option value="instagram">Instagram</option>
                  </select>
                  <input
                    type="text"
                    value={ep.endpoint_value}
                    onChange={(e) => {
                      const next = [...endpoints];
                      next[idx].endpoint_value = e.target.value;
                      setEndpoints(next);
                    }}
                    placeholder="+41..., user@domain.ch, @handle"
                    className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
                  />
                  {endpoints.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setEndpoints((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="p-1.5 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Folder Memberships (leave unchecked for Root Level)
            </label>
            <div className="flex flex-wrap gap-2">
              {workspace.folders.map((folder) => {
                const selected = folderIds.includes(folder.id);
                return (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => toggleFolder(folder.id)}
                    className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${
                      selected
                        ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200 font-medium'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {folder.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Notes
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800"
            >
              Save Contact
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface ResolveDraftModalProps {
  workspace: WorkspaceState;
  draft: HydratedContact;
  onClose: () => void;
  onResolve: (
    action:
      | { mode: 'promote'; display_name: string }
      | { mode: 'merge'; target_contact_id: string }
  ) => Promise<void>;
}

export function ResolveDraftModal({
  workspace,
  draft,
  onClose,
  onResolve,
}: ResolveDraftModalProps) {
  const [mode, setMode] = useState<'merge' | 'promote'>('merge');
  const [promoteName, setPromoteName] = useState(draft.card.display_name);
  const existingContacts = workspace.contacts.filter(
    (c) => !c.card.is_draft && c.card.id !== draft.card.id && c.card.kind === 'person'
  );
  const [targetId, setTargetId] = useState(existingContacts[0]?.card.id ?? '');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'promote') {
      await onResolve({ mode: 'promote', display_name: promoteName.trim() });
    } else if (targetId) {
      await onResolve({ mode: 'merge', target_contact_id: targetId });
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Resolve Draft Contact Card
          </h2>
          <button type="button" onClick={onClose} aria-label="Close">
            <X size={16} className="text-slate-500" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="text-xs text-slate-600 dark:text-slate-300">
            Endpoint: <span className="font-mono font-medium">{draft.endpoints[0]?.endpoint_value}</span>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setMode('merge')}
              className={`py-1.5 text-xs font-medium rounded-md ${
                mode === 'merge'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              Merge into Existing
            </button>
            <button
              type="button"
              onClick={() => setMode('promote')}
              className={`py-1.5 text-xs font-medium rounded-md ${
                mode === 'promote'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              Promote as New Contact
            </button>
          </div>

          {mode === 'merge' ? (
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Target Contact Card (relinks endpoints & history)
              </label>
              <select
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                {existingContacts.map((c) => (
                  <option key={c.card.id} value={c.card.id}>
                    {c.card.display_name} ({c.endpoints[0]?.endpoint_value})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Contact Display Name
              </label>
              <input
                type="text"
                required
                value={promoteName}
                onChange={(e) => setPromoteName(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>
          )}

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800"
            >
              {mode === 'merge' ? <GitMerge size={13} /> : <UserCheck size={13} />}
              <span>{mode === 'merge' ? 'Merge Contact' : 'Promote Contact'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface SimulateIngestModalProps {
  workspace: WorkspaceState;
  initialContact: HydratedContact | null;
  onClose: () => void;
  onSimulate: (payload: {
    channel_type: ChannelType;
    sender_endpoint: string;
    sender_display_name?: string;
    group_jid?: string;
    subject?: string | null;
    body_text: string;
    attachment?: { filename: string; mime_type: string; size_bytes: number } | null;
  }) => Promise<void>;
}

export function SimulateIngestModal({
  workspace,
  initialContact,
  onClose,
  onSimulate,
}: SimulateIngestModalProps) {
  const defaultEp = initialContact?.endpoints[0];
  const [channelType, setChannelType] = useState<ChannelType>(
    defaultEp?.channel_type ?? 'whatsapp'
  );
  const [senderEndpoint, setSenderEndpoint] = useState(
    initialContact?.card.kind === 'group' ? '' : defaultEp?.endpoint_value ?? ''
  );
  const [senderName, setSenderName] = useState(
    initialContact?.card.kind === 'group'
      ? ''
      : initialContact?.card.display_name ?? ''
  );
  const [groupJid, setGroupJid] = useState(
    initialContact?.card.kind === 'group' ? initialContact.card.contact_jid : ''
  );
  const [subject, setSubject] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [includeAttachment, setIncludeAttachment] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!senderEndpoint.trim() || !bodyText.trim()) return;
    await onSimulate({
      channel_type: channelType,
      sender_endpoint: senderEndpoint.trim(),
      sender_display_name: senderName.trim() || undefined,
      group_jid: groupJid.trim() || undefined,
      subject: channelType === 'email' && subject.trim() ? subject.trim() : null,
      body_text: bodyText.trim(),
      attachment: includeAttachment
        ? {
            filename: 'attachment.pdf',
            mime_type: 'application/pdf',
            size_bytes: 1640000,
          }
        : null,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Simulate Local Bridge Inbound Push
            </h2>
            <p className="text-xs text-slate-500">
              Tests POST /api/ingest/simulate, Draft Contact resolution, and On-Device Topic Classification.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close">
            <X size={16} className="text-slate-500" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Channel
              </label>
              <select
                value={channelType}
                onChange={(e) => setChannelType(e.target.value as ChannelType)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                <option value="whatsapp">WhatsApp Bridge</option>
                <option value="signal">Signal Bridge</option>
                <option value="telegram">Telegram Bridge</option>
                <option value="email">Email (IMAP)</option>
                <option value="instagram">Instagram Bridge</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Sender Endpoint
              </label>
              <input
                type="text"
                required
                value={senderEndpoint}
                onChange={(e) => setSenderEndpoint(e.target.value)}
                placeholder="+41 79..., user@domain.ch, @handle"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Sender Display Name
              </label>
              <input
                type="text"
                value={senderName}
                onChange={(e) => setSenderName(e.target.value)}
                placeholder="Optional display name"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Group JID (optional)
              </label>
              <select
                value={groupJid}
                onChange={(e) => setGroupJid(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                <option value="">1:1 Direct Message</option>
                {workspace.contacts
                  .filter((c) => c.card.kind === 'group')
                  .map((g) => (
                    <option key={g.card.id} value={g.card.contact_jid}>
                      Group: {g.card.display_name}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          {channelType === 'email' && (
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Email Subject
              </label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Optional subject header..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>
          )}

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Message Body
            </label>
            <textarea
              rows={3}
              required
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              placeholder="Enter inbound message text..."
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includeAttachment}
              onChange={(e) => setIncludeAttachment(e.target.checked)}
              className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span>Include remote-only attachment metadata (test On-Demand Media Cache)</span>
          </label>

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800"
            >
              Ingest Message
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
