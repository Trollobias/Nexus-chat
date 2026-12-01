import { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, KeyRound, Loader2, QrCode, RefreshCw, X } from 'lucide-react';
import type { ChannelAccount, WorkspaceState } from '../types/nexus';
import { nexusIpc } from '../lib/ipc';
import { ChannelIcon, channelLabel } from './ChannelIcon';

interface ChannelPairingPanelProps {
  account: ChannelAccount;
  workspace: WorkspaceState;
  onWorkspaceUpdate: (state: WorkspaceState) => void;
  onNotice: (message: string) => void;
  onClose: () => void;
}

const EMAIL_PRESETS = {
  gmail: {
    label: 'Gmail (App Password)',
    imap_host: 'imap.gmail.com',
    imap_port: 993,
    imap_secure: true,
    smtp_host: 'smtp.gmail.com',
    smtp_port: 465,
    smtp_secure: true,
  },
  fastmail: {
    label: 'Fastmail',
    imap_host: 'imap.fastmail.com',
    imap_port: 993,
    imap_secure: true,
    smtp_host: 'smtp.fastmail.com',
    smtp_port: 465,
    smtp_secure: true,
  },
  outlook: {
    label: 'Outlook / Office 365',
    imap_host: 'outlook.office365.com',
    imap_port: 993,
    imap_secure: true,
    smtp_host: 'smtp.office365.com',
    smtp_port: 587,
    smtp_secure: false,
  },
  icloud: {
    label: 'iCloud Mail (App Password)',
    imap_host: 'imap.mail.me.com',
    imap_port: 993,
    imap_secure: true,
    smtp_host: 'smtp.mail.me.com',
    smtp_port: 587,
    smtp_secure: false,
  },
  proton: {
    label: 'Proton Mail Bridge (Local)',
    imap_host: '127.0.0.1',
    imap_port: 1143,
    imap_secure: false,
    smtp_host: '127.0.0.1',
    smtp_port: 1025,
    smtp_secure: false,
  },
  gmx: {
    label: 'GMX',
    imap_host: 'imap.gmx.net',
    imap_port: 993,
    imap_secure: true,
    smtp_host: 'mail.gmx.net',
    smtp_port: 465,
    smtp_secure: true,
  },
  custom: {
    label: 'Custom IMAP / SMTP',
    imap_host: '',
    imap_port: 993,
    imap_secure: true,
    smtp_host: '',
    smtp_port: 465,
    smtp_secure: true,
  },
} as const;

type EmailPresetKey = keyof typeof EMAIL_PRESETS;

export function ChannelPairingPanel({
  account,
  workspace,
  onWorkspaceUpdate,
  onNotice,
  onClose,
}: ChannelPairingPanelProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(account.last_error ?? null);

  // Email state
  const [emailPreset, setEmailPreset] = useState<EmailPresetKey>('gmail');
  const [emailAddr, setEmailAddr] = useState(
    account.identifier && account.identifier !== 'pending-pairing' ? account.identifier : ''
  );
  const [emailUsername, setEmailUsername] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [imapHost, setImapHost] = useState('imap.gmail.com');
  const [imapPort, setImapPort] = useState(993);
  const [imapSecure, setImapSecure] = useState(true);
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState(465);
  const [smtpSecure, setSmtpSecure] = useState(true);

  // Telegram state
  const [tgMode, setTgMode] = useState<'qr' | 'phone' | 'bot'>(
    account.pairing_method === 'bot_token'
      ? 'bot'
      : account.pairing_method === 'mtproto_phone'
        ? 'phone'
        : 'qr'
  );
  const [tgApiId, setTgApiId] = useState('');
  const [tgApiHash, setTgApiHash] = useState('');
  const [tgPhone, setTgPhone] = useState(
    account.identifier.startsWith('+') ? account.identifier : ''
  );
  const [tgCode, setTgCode] = useState('');
  const [tgPassword, setTgPassword] = useState('');
  const [tgBotToken, setTgBotToken] = useState('');

  // Signal state
  const [sigMode, setSigMode] = useState<'qr' | 'register'>(
    account.pairing_method === 'signal_register' ? 'register' : 'qr'
  );
  const [sigBridgeUrl, setSigBridgeUrl] = useState(
    account.bridge_url || workspace.bridge_config.signal_bridge_url || 'http://127.0.0.1:8080'
  );
  const [sigDeviceName, setSigDeviceName] = useState('Nexus Chat');
  const [sigPhone, setSigPhone] = useState(
    account.identifier.startsWith('+') ? account.identifier : ''
  );
  const [sigCaptcha, setSigCaptcha] = useState('');
  const [sigCode, setSigCode] = useState('');
  const [sigPin, setSigPin] = useState('');

  // Instagram state
  const [igMode, setIgMode] = useState<'graph' | 'bridge'>(
    account.pairing_method === 'instagram_bridge' ? 'bridge' : 'graph'
  );
  const [igToken, setIgToken] = useState('');
  const [igBridgeUrl, setIgBridgeUrl] = useState(
    account.bridge_url || workspace.bridge_config.instagram_bridge_url || 'http://127.0.0.1:8790'
  );
  const [igUsername, setIgUsername] = useState(
    account.identifier && account.identifier !== 'pending-pairing'
      ? account.identifier.replace(/^@/, '')
      : ''
  );
  const [igPassword, setIgPassword] = useState('');
  const [ig2faCode, setIg2faCode] = useState('');

  // WhatsApp state
  const [waMode, setWaMode] = useState<'qr' | 'code'>(
    account.pairing_method === 'whatsapp_code' ? 'code' : 'qr'
  );
  const [waPhone, setWaPhone] = useState(
    account.identifier.startsWith('+') ? account.identifier : ''
  );

  // Poll workspace while waiting for Telegram QR, Signal QR, or WhatsApp QR / 8-digit code
  useEffect(() => {
    const waitingTelegramOrSignal =
      account.pairing_step === 'awaiting_qr' &&
      (account.channel_type === 'telegram' || account.channel_type === 'signal');
    const waitingWhatsApp =
      account.channel_type === 'whatsapp' &&
      (account.pairing_step === 'awaiting_qr' || account.pairing_step === 'awaiting_code');

    if (!waitingTelegramOrSignal && !waitingWhatsApp) return;

    const timer = window.setInterval(async () => {
      try {
        if (account.channel_type === 'signal') {
          const res = await nexusIpc.checkSignalLink(account.id, {
            bridge_url: sigBridgeUrl,
            preferred_number: sigPhone || undefined,
          });
          onWorkspaceUpdate(res.state);
          if (res.connected) {
            onNotice(`Signal paired cleanly as ${res.phone_number}.`);
          }
        } else {
          const next = await nexusIpc.getState();
          onWorkspaceUpdate(next);
          const updated = next.channel_accounts.find((a) => a.id === account.id);
          if (updated?.bridge_status === 'connected') {
            const label =
              account.channel_type === 'whatsapp' ? 'WhatsApp' : 'Telegram';
            onNotice(`${label} paired as ${updated.identifier}.`);
            onClose();
          } else if (updated?.pairing_step === 'error' && updated.last_error) {
            setError(updated.last_error);
          }
        }
      } catch {
        // Ignore transient poll errors while user is scanning
      }
    }, 2500);

    return () => window.clearInterval(timer);
  }, [account.id, account.channel_type, account.pairing_step, sigBridgeUrl, sigPhone, onNotice, onWorkspaceUpdate]);

  const applyEmailPreset = (key: EmailPresetKey) => {
    setEmailPreset(key);
    const p = EMAIL_PRESETS[key];
    if (key !== 'custom') {
      setImapHost(p.imap_host);
      setImapPort(p.imap_port);
      setImapSecure(p.imap_secure);
      setSmtpHost(p.smtp_host);
      setSmtpPort(p.smtp_port);
      setSmtpSecure(p.smtp_secure);
    }
  };

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pairing action failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-teal-200 dark:border-teal-800/80 bg-slate-50/80 dark:bg-slate-950/80 p-4 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <ChannelIcon channel={account.channel_type} size={15} />
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
            Pair {channelLabel(account.channel_type)} — {account.label}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close pairing panel"
          className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
        >
          <X size={14} />
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* EMAIL (IMAP / SMTP) */}
      {account.channel_type === 'email' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runAction(async () => {
              const res = await nexusIpc.pairEmail(account.id, {
                email_address: emailAddr,
                username: emailUsername || undefined,
                password: emailPassword,
                imap_host: imapHost,
                imap_port: imapPort,
                imap_secure: imapSecure,
                smtp_host: smtpHost,
                smtp_port: smtpPort,
                smtp_secure: smtpSecure,
              });
              onWorkspaceUpdate(res.state);
              onNotice(
                `Email IMAP & SMTP verified (${res.inbox_messages} messages in INBOX).`
              );
              onClose();
            });
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Provider Preset
              </label>
              <select
                value={emailPreset}
                onChange={(e) => applyEmailPreset(e.target.value as EmailPresetKey)}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {Object.entries(EMAIL_PRESETS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Email Address
              </label>
              <input
                type="email"
                required
                value={emailAddr}
                onChange={(e) => setEmailAddr(e.target.value)}
                placeholder="you@domain.com"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Username (optional, defaults to email)
              </label>
              <input
                type="text"
                value={emailUsername}
                onChange={(e) => setEmailUsername(e.target.value)}
                placeholder={emailAddr || 'username'}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Password / App Password
              </label>
              <input
                type="password"
                required
                value={emailPassword}
                onChange={(e) => setEmailPassword(e.target.value)}
                placeholder="IMAP/SMTP password or app password"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
            <div className="col-span-2 sm:col-span-2 space-y-1">
              <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                IMAP Host
              </label>
              <input
                type="text"
                required
                value={imapHost}
                onChange={(e) => setImapHost(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Port
              </label>
              <input
                type="number"
                required
                value={imapPort}
                onChange={(e) => setImapPort(Number(e.target.value))}
                className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
              />
            </div>
            <div className="col-span-2 sm:col-span-2 space-y-1">
              <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                SMTP Host
              </label>
              <input
                type="text"
                required
                value={smtpHost}
                onChange={(e) => setSmtpHost(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Port
              </label>
              <input
                type="number"
                required
                value={smtpPort}
                onChange={(e) => setSmtpPort(Number(e.target.value))}
                className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600 dark:text-slate-300">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={imapSecure}
                onChange={(e) => setImapSecure(e.target.checked)}
                className="accent-teal-700"
              />
              <span>IMAP Implicit TLS (993)</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={smtpSecure}
                onChange={(e) => setSmtpSecure(e.target.checked)}
                className="accent-teal-700"
              />
              <span>SMTP Implicit TLS (465; uncheck for 587 STARTTLS)</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
            <span>Verify &amp; Pair IMAP/SMTP</span>
          </button>
        </form>
      )}

      {/* TELEGRAM (MTPROTO QR / PHONE / BOT) */}
      {account.channel_type === 'telegram' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'qr', label: 'Personal QR Scan (MTProto)' },
                { id: 'phone', label: 'Phone + Code (MTProto)' },
                { id: 'bot', label: 'Bot Token (@BotFather)' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setTgMode(m.id)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md border whitespace-nowrap ${
                  tgMode === m.id
                    ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {tgMode !== 'bot' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  Telegram API ID{' '}
                  {workspace.bridge_config.telegram_env_configured
                    ? '(optional — env set)'
                    : '(from my.telegram.org)'}
                </label>
                <input
                  type="text"
                  value={tgApiId}
                  onChange={(e) => setTgApiId(e.target.value)}
                  placeholder="e.g. 12345678"
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  Telegram API Hash
                </label>
                <input
                  type="password"
                  value={tgApiHash}
                  onChange={(e) => setTgApiHash(e.target.value)}
                  placeholder="32-character api_hash"
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
            </div>
          )}

          {tgMode === 'qr' && (
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <div className="space-y-2 flex-1">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Open Telegram on your phone → Settings → Devices → Link Desktop Device, then scan the live MTProto QR code.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      const res = await nexusIpc.startTelegramQr(account.id, {
                        api_id: tgApiId || undefined,
                        api_hash: tgApiHash || undefined,
                      });
                      onWorkspaceUpdate(res.state);
                      onNotice('Telegram MTProto QR ready — scan in Telegram Devices.');
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {busy ? <Loader2 size={13} className="animate-spin" /> : <QrCode size={13} />}
                  <span>{account.qr_payload ? 'Refresh Login QR' : 'Generate Login QR'}</span>
                </button>

                {account.pairing_step === 'awaiting_2fa' && (
                  <div className="flex items-center gap-2 pt-2">
                    <input
                      type="password"
                      value={tgPassword}
                      onChange={(e) => setTgPassword(e.target.value)}
                      placeholder={
                        account.password_hint
                          ? `2FA Password (Hint: ${account.password_hint})`
                          : 'Telegram 2FA Password'
                      }
                      className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                    <button
                      type="button"
                      disabled={busy || !tgPassword}
                      onClick={() =>
                        void runAction(async () => {
                          const res = await nexusIpc.submitTelegramQr2FA(account.id, tgPassword);
                          onWorkspaceUpdate(res.state);
                          setTgPassword('');
                        })
                      }
                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 whitespace-nowrap"
                    >
                      Unlock 2FA
                    </button>
                  </div>
                )}
              </div>

              {account.qr_payload && account.qr_payload.startsWith('tg://') && (
                <div className="p-2.5 rounded-lg bg-white border border-slate-200 shrink-0">
                  <QRCodeSVG value={account.qr_payload} size={112} level="M" />
                </div>
              )}
            </div>
          )}

          {tgMode === 'phone' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={tgPhone}
                  onChange={(e) => setTgPhone(e.target.value)}
                  placeholder="+41795550142"
                  className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <button
                  type="button"
                  disabled={busy || !tgPhone.trim()}
                  onClick={() =>
                    void runAction(async () => {
                      const res = await nexusIpc.sendTelegramPhoneCode(account.id, {
                        api_id: tgApiId || undefined,
                        api_hash: tgApiHash || undefined,
                        phone_number: tgPhone,
                      });
                      onWorkspaceUpdate(res.state);
                      onNotice(
                        res.is_code_via_app
                          ? 'Verification code sent inside your Telegram app.'
                          : 'Verification code sent via SMS.'
                      );
                    })
                  }
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 disabled:opacity-50 whitespace-nowrap"
                >
                  Send Code
                </button>
              </div>

              {(account.pairing_step === 'awaiting_code' ||
                account.pairing_step === 'awaiting_2fa') && (
                <div className="flex flex-wrap items-center gap-2">
                  {account.pairing_step === 'awaiting_code' && (
                    <input
                      type="text"
                      value={tgCode}
                      onChange={(e) => setTgCode(e.target.value)}
                      placeholder="Login code (e.g. 12345)"
                      className="w-40 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  )}
                  <input
                    type="password"
                    value={tgPassword}
                    onChange={(e) => setTgPassword(e.target.value)}
                    placeholder={
                      account.pairing_step === 'awaiting_2fa'
                        ? '2FA Password (required)'
                        : '2FA Password (if enabled)'
                    }
                    className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        const res = await nexusIpc.verifyTelegramPhoneCode(account.id, {
                          phone_code: tgCode || undefined,
                          password: tgPassword || undefined,
                        });
                        onWorkspaceUpdate(res.state);
                        if (res.status === 'connected') {
                          onNotice(`Telegram paired as ${res.identifier}.`);
                          onClose();
                        } else {
                          onNotice('2FA password required by Telegram.');
                        }
                      })
                    }
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    Verify &amp; Connect
                  </button>
                </div>
              )}
            </div>
          )}

          {tgMode === 'bot' && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="password"
                value={tgBotToken}
                onChange={(e) => setTgBotToken(e.target.value)}
                placeholder="123456789:AAH... (@BotFather token)"
                className="flex-1 min-w-[220px] px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
              <button
                type="button"
                disabled={busy || !tgBotToken.trim()}
                onClick={() =>
                  void runAction(async () => {
                    const res = await nexusIpc.connectTelegramBot(account.id, tgBotToken);
                    onWorkspaceUpdate(res.state);
                    onNotice(`Telegram Bot connected as ${res.identifier}.`);
                    onClose();
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
              >
                <KeyRound size={13} />
                <span>Verify Bot</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* SIGNAL (signal-cli-rest-api) */}
      {account.channel_type === 'signal' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                signal-cli REST Bridge URL
              </label>
              <input
                type="url"
                value={sigBridgeUrl}
                onChange={(e) => setSigBridgeUrl(e.target.value)}
                placeholder="http://127.0.0.1:8080"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Pairing Method
              </label>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setSigMode('qr')}
                  className={`flex-1 py-1.5 text-[11px] font-medium rounded-lg border ${
                    sigMode === 'qr'
                      ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Link Device (QR)
                </button>
                <button
                  type="button"
                  onClick={() => setSigMode('register')}
                  className={`flex-1 py-1.5 text-[11px] font-medium rounded-lg border ${
                    sigMode === 'register'
                      ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Register Number
                </button>
              </div>
            </div>
          </div>

          {sigMode === 'qr' ? (
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <div className="space-y-2 flex-1">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Fetch a linking QR from your local <span className="font-mono">signal-cli-rest-api</span> daemon and scan it in Signal Mobile → Linked Devices.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={sigDeviceName}
                    onChange={(e) => setSigDeviceName(e.target.value)}
                    placeholder="Device name"
                    className="w-36 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        const res = await nexusIpc.startSignalQr(account.id, {
                          bridge_url: sigBridgeUrl,
                          device_name: sigDeviceName,
                        });
                        onWorkspaceUpdate(res.state);
                        onNotice('Signal linking QR fetched from signal-cli.');
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    <QrCode size={13} />
                    <span>Fetch Link QR</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        const res = await nexusIpc.checkSignalLink(account.id, {
                          bridge_url: sigBridgeUrl,
                          preferred_number: sigPhone || undefined,
                        });
                        onWorkspaceUpdate(res.state);
                        if (res.connected) {
                          onNotice(`Signal linked as ${res.phone_number}.`);
                          onClose();
                        } else {
                          setError('No linked Signal number detected on bridge yet.');
                        }
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 whitespace-nowrap"
                  >
                    <RefreshCw size={12} />
                    <span>Verify Link</span>
                  </button>
                </div>
              </div>

              {account.qr_payload && (
                <div className="p-2 rounded-lg bg-white border border-slate-200 shrink-0">
                  {/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(account.qr_payload) ? (
                    <img
                      src={account.qr_payload}
                      alt="Signal link QR code"
                      className="w-28 h-28 object-contain"
                    />
                  ) : (
                    <QRCodeSVG value={account.qr_payload} size={112} level="M" />
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={sigPhone}
                  onChange={(e) => setSigPhone(e.target.value)}
                  placeholder="+41795550188"
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <input
                  type="text"
                  value={sigCaptcha}
                  onChange={(e) => setSigCaptcha(e.target.value)}
                  placeholder="signalcaptcha://... (if required)"
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <button
                  type="button"
                  disabled={busy || !sigPhone.trim()}
                  onClick={() =>
                    void runAction(async () => {
                      const res = await nexusIpc.registerSignalPhone(account.id, {
                        bridge_url: sigBridgeUrl,
                        phone_number: sigPhone,
                        captcha: sigCaptcha || undefined,
                      });
                      onWorkspaceUpdate(res.state);
                      onNotice(`SMS verification requested for ${res.phone_number}.`);
                    })
                  }
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 disabled:opacity-50 whitespace-nowrap"
                >
                  Request SMS Code
                </button>
              </div>

              {account.pairing_step === 'awaiting_code' && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={sigCode}
                    onChange={(e) => setSigCode(e.target.value)}
                    placeholder="SMS code (e.g. 123-456)"
                    className="w-40 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                  <input
                    type="password"
                    value={sigPin}
                    onChange={(e) => setSigPin(e.target.value)}
                    placeholder="Registration Lock PIN (optional)"
                    className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                  <button
                    type="button"
                    disabled={busy || !sigCode.trim()}
                    onClick={() =>
                      void runAction(async () => {
                        const res = await nexusIpc.verifySignalPhone(account.id, {
                          code: sigCode,
                          pin: sigPin || undefined,
                        });
                        onWorkspaceUpdate(res.state);
                        onNotice(`Signal verified for ${res.phone_number}.`);
                        onClose();
                      })
                    }
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    Verify &amp; Connect
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* INSTAGRAM (GRAPH API OR LOCAL INSTAGRAPI BRIDGE) */}
      {account.channel_type === 'instagram' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setIgMode('graph')}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md border whitespace-nowrap ${
                igMode === 'graph'
                  ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              Instagram Graph API Token (Official)
            </button>
            <button
              type="button"
              onClick={() => setIgMode('bridge')}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md border whitespace-nowrap ${
                igMode === 'bridge'
                  ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              Local instagrapi Bridge (Login + 2FA)
            </button>
          </div>

          {igMode === 'graph' ? (
            <div className="space-y-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Enter an Instagram Login / Meta Graph API User Access Token with <span className="font-mono">instagram_business_manage_messages</span> permission. Verified directly against <span className="font-mono">graph.instagram.com</span>.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="password"
                  value={igToken}
                  onChange={(e) => setIgToken(e.target.value)}
                  placeholder="IGAA... or EAAG... access token"
                  className="flex-1 min-w-[220px] px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <button
                  type="button"
                  disabled={busy || !igToken.trim()}
                  onClick={() =>
                    void runAction(async () => {
                      const res = await nexusIpc.pairInstagramGraph(account.id, igToken);
                      onWorkspaceUpdate(res.state);
                      onNotice(`Instagram Graph API connected as ${res.username}.`);
                      onClose();
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
                >
                  <KeyRound size={13} />
                  <span>Verify &amp; Connect</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="url"
                  value={igBridgeUrl}
                  onChange={(e) => setIgBridgeUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8790"
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <input
                  type="text"
                  value={igUsername}
                  onChange={(e) => setIgUsername(e.target.value)}
                  placeholder="Instagram username"
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <input
                  type="password"
                  value={igPassword}
                  onChange={(e) => setIgPassword(e.target.value)}
                  placeholder="Password"
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy || !igUsername.trim() || !igPassword}
                  onClick={() =>
                    void runAction(async () => {
                      const res = await nexusIpc.loginInstagramBridge(account.id, {
                        bridge_url: igBridgeUrl,
                        username: igUsername,
                        password: igPassword,
                      });
                      onWorkspaceUpdate(res.state);
                      if (res.status === 'connected') {
                        onNotice(`Instagram bridge connected as ${res.username}.`);
                        onClose();
                      } else {
                        onNotice('Enter the 2FA / Challenge verification code.');
                      }
                    })
                  }
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
                >
                  Login via Bridge
                </button>

                {account.pairing_step === 'awaiting_2fa' && (
                  <>
                    <input
                      type="text"
                      value={ig2faCode}
                      onChange={(e) => setIg2faCode(e.target.value)}
                      placeholder="2FA / Challenge code"
                      className="w-40 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                    <button
                      type="button"
                      disabled={busy || !ig2faCode.trim()}
                      onClick={() =>
                        void runAction(async () => {
                          const res = await nexusIpc.verifyInstagramBridge2FA(
                            account.id,
                            ig2faCode
                          );
                          onWorkspaceUpdate(res.state);
                          onNotice(`Instagram verified as ${res.username}.`);
                          onClose();
                        })
                      }
                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 whitespace-nowrap"
                    >
                      Submit 2FA
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* WHATSAPP (IN-PROCESS BAILEYS MULTI-DEVICE) */}
      {account.channel_type === 'whatsapp' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setWaMode('qr')}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md border whitespace-nowrap ${
                waMode === 'qr'
                  ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              QR Code Scan (Linked Devices)
            </button>
            <button
              type="button"
              onClick={() => setWaMode('code')}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md border whitespace-nowrap ${
                waMode === 'code'
                  ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              Phone Number (8-Digit Code)
            </button>
          </div>

          {waMode === 'qr' ? (
            <div className="flex flex-col sm:flex-row items-start justify-between gap-5">
              <div className="space-y-3 flex-1">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Runs directly inside the local server. Generate a WhatsApp Web QR code, open WhatsApp on your phone, and scan it under <span className="font-semibold text-slate-700 dark:text-slate-200">Settings → Linked Devices → Link a Device</span>.
                </p>
                <div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        const res = await nexusIpc.startWhatsAppQr(account.id);
                        onWorkspaceUpdate(res.state);
                        onNotice('WhatsApp Web QR ready — scan with WhatsApp on your phone.');
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    {busy ? <Loader2 size={13} className="animate-spin" /> : <QrCode size={13} />}
                    <span>{account.qr_payload ? 'Regenerate QR Code' : 'Generate WhatsApp QR'}</span>
                  </button>
                </div>

                {account.pairing_step === 'awaiting_qr' && account.qr_payload && (
                  <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 pt-1">
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                    </span>
                    <span>Ready for scan. QR rotates automatically every 20s.</span>
                  </div>
                )}
              </div>

              {account.qr_payload && (
                <div className="p-3 rounded-xl bg-white border border-slate-200 shadow-xs shrink-0 flex flex-col items-center gap-1.5">
                  <QRCodeSVG
                    value={account.qr_payload}
                    size={220}
                    level="M"
                    marginSize={2}
                  />
                  <span className="text-[10px] text-slate-400 font-mono">Scan in WhatsApp → Linked Devices</span>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Enter your WhatsApp phone number with international country code (e.g. <span className="font-mono text-slate-700 dark:text-slate-200">+49170...</span> or <span className="font-mono text-slate-700 dark:text-slate-200">+4179...</span>), then type the 8-character pairing code on your phone.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={waPhone}
                  onChange={(e) => setWaPhone(e.target.value)}
                  placeholder="+491701234567 or +41795550142"
                  className="flex-1 min-w-[210px] px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <button
                  type="button"
                  disabled={busy || !waPhone.trim()}
                  onClick={() =>
                    void runAction(async () => {
                      const res = await nexusIpc.startWhatsAppPairingCode(
                        account.id,
                        waPhone
                      );
                      onWorkspaceUpdate(res.state);
                      onNotice(
                        `Enter code ${res.pairing_code} in WhatsApp → Linked Devices.`
                      );
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {busy ? <Loader2 size={13} className="animate-spin" /> : <KeyRound size={13} />}
                  <span>Get 8-Digit Pairing Code</span>
                </button>
              </div>

              {account.pairing_code && (
                <div className="rounded-xl border border-teal-200 dark:border-teal-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      Enter on your phone:
                    </span>
                    <span className="text-2xl font-mono font-bold tracking-[0.25em] text-teal-700 dark:text-teal-300 select-all">
                      {account.pairing_code}
                    </span>
                  </div>

                  <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1 border-t border-slate-100 dark:border-slate-800 pt-2.5">
                    <div className="font-medium text-slate-800 dark:text-slate-200">How to enter on WhatsApp:</div>
                    <div>1. Open WhatsApp on your phone</div>
                    <div>2. Go to <span className="font-medium text-slate-800 dark:text-slate-200">Settings</span> (or ⋮ on Android) → <span className="font-medium text-slate-800 dark:text-slate-200">Linked Devices</span></div>
                    <div>3. Tap <span className="font-medium text-slate-800 dark:text-slate-200">Link a Device</span></div>
                    <div>4. Tap <span className="font-medium text-teal-700 dark:text-teal-400">"Link with phone number instead"</span> at the bottom</div>
                    <div>5. Enter the code <span className="font-mono font-semibold">{account.pairing_code}</span></div>
                  </div>

                  <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 pt-1">
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                    </span>
                    <span>Waiting for code entry on your phone...</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
