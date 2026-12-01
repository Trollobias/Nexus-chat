import { useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Bluetooth,
  Check,
  Cpu,
  Download,
  HardDrive,
  Laptop,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import type { ChannelType, ClassifierMode, WorkspaceState } from '../types/nexus';
import { formatBytes } from '../lib/ipc';
import { ChannelIcon, channelLabel } from './ChannelIcon';
import { ChannelPairingPanel } from './ChannelPairingPanel';

interface SettingsModalProps {
  workspace: WorkspaceState;
  onClose: () => void;
  onWorkspaceUpdate: (state: WorkspaceState) => void;
  onAddAccount: (payload: {
    channel_type: ChannelType;
    label: string;
    identifier: string;
  }) => Promise<string>;
  onDeleteAccount: (id: string) => Promise<void>;
  onToggleAccount: (id: string) => Promise<void>;
  onPairAccount: (id: string) => Promise<void>;
  onSyncAccount: (id: string) => Promise<number>;
  onUpdateSettings: (patch: {
    classifier_settings?: { mode?: ClassifierMode; confidence_threshold?: number };
    max_cache_mb?: number;
    wa_bridge_url?: string;
    signal_bridge_url?: string;
    instagram_bridge_url?: string;
  }) => Promise<void>;
  onPurgeCache: () => Promise<number>;
  onPairP2PPeer: (payload: {
    device_name: string;
    platform: 'linux' | 'macos' | 'windows';
    transport: 'bluetooth' | 'lan_direct';
  }) => Promise<void>;
  onSyncP2PPeer: (peerId: string) => Promise<void>;
  onImportVCard: (files: string[]) => Promise<{
    imported_count: number;
    updated_count: number;
    skipped_count: number;
    total_parsed: number;
  }>;
}

type SettingsTab = 'accounts' | 'classifier' | 'p2p' | 'storage';

export function SettingsModal({
  workspace,
  onClose,
  onWorkspaceUpdate,
  onAddAccount,
  onDeleteAccount,
  onToggleAccount,
  onPairAccount,
  onSyncAccount,
  onUpdateSettings,
  onPurgeCache,
  onPairP2PPeer,
  onSyncP2PPeer,
  onImportVCard,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>('accounts');
  const [newChannel, setNewChannel] = useState<ChannelType>('email');
  const [newLabel, setNewLabel] = useState('');
  const [newIdentifier, setNewIdentifier] = useState('');
  const [pairingAccountId, setPairingAccountId] = useState<string | null>(null);
  const [syncingAccountId, setSyncingAccountId] = useState<string | null>(null);

  const [peerName, setPeerName] = useState('');
  const [peerPlatform, setPeerPlatform] = useState<'linux' | 'macos' | 'windows'>('linux');
  const [peerTransport, setPeerTransport] = useState<'bluetooth' | 'lan_direct'>('bluetooth');

  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const pairingAccount =
    workspace.channel_accounts.find((a) => a.id === pairingAccountId) ?? null;

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = newLabel.trim() || `${channelLabel(newChannel)} Account`;
    const createdId = await onAddAccount({
      channel_type: newChannel,
      label,
      identifier: newIdentifier.trim() || 'pending-pairing',
    });
    setNewLabel('');
    setNewIdentifier('');
    setPairingAccountId(createdId);
    setStatusNotice(`Added ${label}. Complete pairing below.`);
  };

  const handlePairPeer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!peerName.trim()) return;
    await onPairP2PPeer({
      device_name: peerName.trim(),
      platform: peerPlatform,
      transport: peerTransport,
    });
    setPeerName('');
    setStatusNotice('Trusted P2P peer paired via Ed25519 / SAS.');
  };

  const handleVcfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files ?? []);
    if (selectedFiles.length === 0) return;
    const contents = await Promise.all(selectedFiles.map((file) => file.text()));
    const result = await onImportVCard(contents);
    setStatusNotice(
      `Imported ${result.imported_count} new, updated ${result.updated_count} existing, skipped ${result.skipped_count} unchanged (${result.total_parsed} parsed).`
    );
    e.target.value = '';
  };

  const cachePercent = Math.min(
    100,
    Math.round(
      (workspace.media_cache.used_cache_bytes /
        (workspace.media_cache.max_cache_mb * 1024 * 1024)) *
        100
    )
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Settings & Local Bridges
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Personal protocol bridges, on-device classifier, P2P device sync, and vCard 4.0 backups
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X size={16} />
          </button>
        </div>

        {/* Tab Strip */}
        <div className="px-6 py-2.5 bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 overflow-x-auto">
          {(
            [
              { id: 'accounts', label: 'Channels & Bridges' },
              { id: 'classifier', label: 'Local Topic Classifier' },
              { id: 'p2p', label: 'P2P Sync & Pairing' },
              { id: 'storage', label: 'Media Cache & vCard 4.0' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setStatusNotice(null);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
                tab === item.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {statusNotice && (
            <div className="px-3.5 py-2 text-xs rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-200 flex items-center justify-between">
              <span>{statusNotice}</span>
              <button type="button" onClick={() => setStatusNotice(null)}>
                <X size={13} />
              </button>
            </div>
          )}

          {tab === 'accounts' && (
            <div className="space-y-6">
              {/* Configured Accounts */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Configured Personal Accounts ({workspace.channel_accounts.length})
                  </h3>
                  {!workspace.bridge_config.secrets_persistent && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      In-memory sessions · set <span className="font-mono">NEXUS_SECRETS_KEY</span> for encrypted persistence
                    </span>
                  )}
                </div>

                {workspace.channel_accounts.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400">
                    No channel accounts configured yet. Add WhatsApp, Email, Telegram, Signal, or Instagram below to start pairing.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                    {workspace.channel_accounts.map((acc) => {
                      const statusText =
                        acc.bridge_status === 'connected'
                          ? 'Connected'
                          : acc.pairing_step === 'awaiting_2fa'
                            ? '2FA Required'
                            : acc.pairing_step === 'awaiting_code'
                              ? 'Awaiting Code'
                              : acc.pairing_step === 'awaiting_qr'
                                ? 'Awaiting QR Scan'
                                : acc.pairing_step === 'error'
                                  ? 'Error'
                                  : 'Not Paired';
                      const canSync = acc.bridge_status === 'connected';

                      return (
                        <div
                          key={acc.id}
                          className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <ChannelIcon channel={acc.channel_type} size={16} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                                  {acc.label}
                                </span>
                                <span
                                  className={`text-[11px] font-medium whitespace-nowrap ${
                                    acc.bridge_status === 'connected'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : acc.pairing_step === 'error'
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-amber-700 dark:text-amber-400'
                                  }`}
                                >
                                  · {statusText}
                                </span>
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                                {channelLabel(acc.channel_type)} · {acc.identifier}
                                {acc.imap_host ? ` · ${acc.imap_host}` : ''}
                                {acc.bridge_url ? ` · ${acc.bridge_url}` : ''}
                              </div>
                              {acc.last_error && (
                                <div className="text-[11px] text-rose-600 dark:text-rose-400 truncate mt-0.5">
                                  {acc.last_error}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                            {canSync && (
                              <button
                                type="button"
                                disabled={syncingAccountId === acc.id}
                                onClick={async () => {
                                  setSyncingAccountId(acc.id);
                                  try {
                                    const count = await onSyncAccount(acc.id);
                                    setStatusNotice(
                                      `Synced ${count} new message${count === 1 ? '' : 's'} from ${acc.label}.`
                                    );
                                  } catch (err) {
                                    setStatusNotice(
                                      err instanceof Error ? err.message : 'Sync failed'
                                    );
                                  } finally {
                                    setSyncingAccountId(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                              >
                                <RefreshCw
                                  size={11}
                                  className={syncingAccountId === acc.id ? 'animate-spin' : ''}
                                />
                                <span>Sync</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                setPairingAccountId((prev) =>
                                  prev === acc.id ? null : acc.id
                                )
                              }
                              className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                                acc.bridge_status === 'connected'
                                  ? 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                                  : 'bg-teal-700 text-white hover:bg-teal-800'
                              }`}
                            >
                              {acc.bridge_status === 'connected' ? 'Configure' : 'Pair'}
                            </button>

                            <button
                              type="button"
                              onClick={() => onToggleAccount(acc.id)}
                              className={`px-2.5 py-1 text-xs font-medium rounded-md border whitespace-nowrap ${
                                acc.enabled
                                  ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-500'
                              }`}
                            >
                              {acc.enabled ? 'Enabled' : 'Disabled'}
                            </button>

                            <button
                              type="button"
                              aria-label={`Remove ${acc.label}`}
                              onClick={async () => {
                                await onDeleteAccount(acc.id);
                                if (pairingAccountId === acc.id) {
                                  setPairingAccountId(null);
                                }
                                setStatusNotice(`Removed ${acc.label}.`);
                              }}
                              className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {pairingAccount && (
                <ChannelPairingPanel
                  account={pairingAccount}
                  workspace={workspace}
                  onWorkspaceUpdate={onWorkspaceUpdate}
                  onNotice={(msg) => setStatusNotice(msg)}
                  onClose={() => setPairingAccountId(null)}
                />
              )}

              {/* Add Personal Account */}
              <form
                onSubmit={handleAddAccount}
                className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3"
              >
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Connect Personal Account
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <select
                    value={newChannel}
                    onChange={(e) => setNewChannel(e.target.value as ChannelType)}
                    className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    <option value="email">Email (IMAP/SMTP)</option>
                    <option value="telegram">Telegram (MTProto / Bot)</option>
                    <option value="signal">Signal (signal-cli Bridge)</option>
                    <option value="instagram">Instagram (Graph / Bridge)</option>
                    <option value="whatsapp">WhatsApp Multi-Device</option>
                  </select>
                  <input
                    type="text"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder="Account label (e.g. Work Email)"
                    className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                  <input
                    type="text"
                    value={newIdentifier}
                    onChange={(e) => setNewIdentifier(e.target.value)}
                    placeholder="Address, +phone, or @handle (optional)"
                    className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 whitespace-nowrap"
                >
                  <Plus size={13} />
                  <span>Add &amp; Pair Account</span>
                </button>
              </form>
            </div>
          )}

          {tab === 'classifier' && (
            <div className="space-y-5">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Cpu size={16} className="text-teal-700 dark:text-teal-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    On-Device Topic Thread Classifier
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Messages are analyzed strictly locally ({workspace.classifier_settings.model_name}) with zero external AI API calls. Reassigning a message updates the local contact topic prototype immediately.
                </p>

                <div className="pt-2 space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        Routing Mode
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Choose whether incoming messages auto-sort or land in General with a suggestion.
                      </div>
                    </div>
                    <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                      {(
                        [
                          { id: 'auto_sort', label: 'Auto-Sort' },
                          { id: 'suggest_only', label: 'Suggest Only' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              classifier_settings: { mode: m.id },
                            })
                          }
                          className={`px-3 py-1 text-xs font-medium rounded-md ${
                            workspace.classifier_settings.mode === m.id
                              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                              : 'text-slate-500'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        Confidence Threshold ("General" Fallback)
                      </span>
                      <span className="font-mono tabular-nums text-teal-700 dark:text-teal-400 font-semibold">
                        {Math.round(workspace.classifier_settings.confidence_threshold * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={0.9}
                      step={0.05}
                      value={workspace.classifier_settings.confidence_threshold}
                      onChange={(e) =>
                        onUpdateSettings({
                          classifier_settings: {
                            confidence_threshold: Number(e.target.value),
                          },
                        })
                      }
                      className="w-full accent-teal-700"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'p2p' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <Shield size={16} className="text-teal-700 dark:text-teal-400" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      This Device Identity (Zero-Cloud E2EE)
                    </h3>
                  </div>
                  <div className="text-xs font-mono text-slate-600 dark:text-slate-300">
                    {workspace.device_fingerprint}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Contact Cards sync directly via Bluetooth RFCOMM/BLE; missing message deltas reconcile over direct paired Bluetooth or LAN.
                  </p>
                </div>
                <div className="p-2 rounded-lg bg-white border border-slate-200 shrink-0">
                  <QRCodeSVG
                    value={`nexus-p2p://${workspace.device_fingerprint}`}
                    size={88}
                    level="M"
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Paired Trusted Devices ({workspace.p2p_peers.length})
                </h3>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                  {workspace.p2p_peers.map((peer) => (
                    <div
                      key={peer.id}
                      className="px-4 py-3 flex items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Laptop size={16} className="text-slate-500 shrink-0" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                            <span className="truncate">{peer.device_name}</span>
                            <span className="text-xs text-slate-400 font-normal">
                              · {peer.platform} · SAS {peer.sas_code}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate tabular-nums">
                            {peer.fingerprint} · {peer.contacts_synced} contacts · {peer.messages_synced} msgs
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                          {peer.transport === 'bluetooth' ? (
                            <Bluetooth size={12} />
                          ) : (
                            <Wifi size={12} />
                          )}
                          <span>{peer.transport === 'bluetooth' ? 'Bluetooth' : 'Direct LAN'}</span>
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            await onSyncP2PPeer(peer.id);
                            setStatusNotice(`Synchronized deltas with ${peer.device_name}.`);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <RefreshCw size={12} />
                          <span>Sync Now</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <form
                onSubmit={handlePairPeer}
                className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3"
              >
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Pair New Device
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    value={peerName}
                    onChange={(e) => setPeerName(e.target.value)}
                    placeholder="Device name (e.g. Travel Laptop)"
                    className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                  <select
                    value={peerPlatform}
                    onChange={(e) =>
                      setPeerPlatform(e.target.value as 'linux' | 'macos' | 'windows')
                    }
                    className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    <option value="linux">Linux</option>
                    <option value="macos">macOS</option>
                    <option value="windows">Windows</option>
                  </select>
                  <select
                    value={peerTransport}
                    onChange={(e) =>
                      setPeerTransport(e.target.value as 'bluetooth' | 'lan_direct')
                    }
                    className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    <option value="bluetooth">Bluetooth (Contacts + Deltas)</option>
                    <option value="lan_direct">Direct LAN (mDNS)</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800"
                >
                  <Check size={13} />
                  <span>Pair & Verify SAS</span>
                </button>
              </form>
            </div>
          )}

          {tab === 'storage' && (
            <div className="space-y-6">
              {/* On-Demand Media Cache */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2">
                    <HardDrive size={16} className="text-teal-700 dark:text-teal-400" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      On-Demand Local Media Cache
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const cleared = await onPurgeCache();
                      setStatusNotice(`Purged ${cleared} cached media file(s). Metadata preserved in SQLite.`);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Trash2 size={12} />
                    <span>Purge Cached Files</span>
                  </button>
                </div>

                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Using {formatBytes(workspace.media_cache.used_cache_bytes)} of{' '}
                  {workspace.media_cache.max_cache_mb} MB limit ({workspace.media_cache.cached_items_count} cached files)
                </div>

                <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-teal-700 transition-all"
                    style={{ width: `${cachePercent}%` }}
                  />
                </div>

                <div className="flex items-center justify-between gap-4 pt-1 text-xs">
                  <span className="text-slate-600 dark:text-slate-300">Max Cache Cap (MB)</span>
                  <select
                    value={workspace.media_cache.max_cache_mb}
                    onChange={(e) =>
                      onUpdateSettings({ max_cache_mb: Number(e.target.value) })
                    }
                    className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono tabular-nums"
                  >
                    <option value={128}>128 MB</option>
                    <option value={256}>256 MB</option>
                    <option value={512}>512 MB</option>
                    <option value={1024}>1024 MB</option>
                    <option value={4096}>4096 MB</option>
                  </select>
                </div>
              </div>

              {/* vCard 3.0 / 4.0 Interop & Bulk Import */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  vCard (.vcf) Bulk Import &amp; Backup
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Select one or multiple <span className="font-mono">.vcf</span> files (multi-entry address book exports supported). Deduplicates across existing contacts and maps <span className="font-mono">TEL</span>, <span className="font-mono">EMAIL</span>, <span className="font-mono">IMPP</span>, <span className="font-mono">CATEGORIES</span>, <span className="font-mono">X-WHATSAPP</span>, <span className="font-mono">X-SIGNAL</span>, <span className="font-mono">X-TELEGRAM</span>, <span className="font-mono">X-INSTAGRAM</span>, <span className="font-mono">X-GROUP-BINDING</span>, and <span className="font-mono">X-FOLDERS</span>.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <a
                    href="/api/vcard/export"
                    download="nexus-contacts.vcf"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 whitespace-nowrap shrink-0"
                  >
                    <Download size={13} />
                    <span>Export All (.vcf)</span>
                  </a>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".vcf,text/vcard"
                    multiple
                    onChange={handleVcfUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Upload size={13} />
                    <span>Bulk Import (.vcf)</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
