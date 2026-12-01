import { store, type ChannelInboundInput } from '../store.ts';
import {
  pairAndVerifyEmail,
  sendEmailViaAccount,
  syncEmailAccount,
  type EmailPairParams,
} from './email.ts';
import {
  loginInstagramBridge,
  pairInstagramGraph,
  sendInstagramMessage,
  syncInstagramMessages,
  verifyInstagramBridge2FA,
} from './instagram.ts';
import { secretsStore } from './secrets.ts';
import {
  checkSignalLinkCompletion,
  registerSignalPhone,
  sendSignalMessage,
  startSignalQrLink,
  syncSignalMessages,
  verifySignalPhone,
} from './signal.ts';
import {
  connectTelegramBot,
  disconnectTelegramClient,
  restoreTelegramSession,
  sendTelegramMessage,
  sendTelegramPhoneCode,
  startTelegramQrPairing,
  submitTelegramQr2FA,
  syncTelegramMessages,
  verifyTelegramPhoneCode,
} from './telegram.ts';
import {
  disconnectWhatsApp,
  restoreWhatsAppSession,
  sendWhatsAppMessage,
  startWhatsAppPairingCode,
  startWhatsAppQrPairing,
  syncWhatsAppSession,
} from './whatsapp.ts';

const handleInbound = (input: ChannelInboundInput) => {
  store.ingestInboundMessage(input);
};

class BridgeManager {
  async restoreSessions(): Promise<void> {
    for (const [accountId, secret] of secretsStore.entries()) {
      const account = store.getChannelAccount(accountId);
      if (!account || !account.enabled) continue;
      if (secret.kind === 'telegram' && secret.mode === 'mtproto') {
        try {
          await restoreTelegramSession(accountId, handleInbound);
          store.updateChannelAccount(accountId, {
            bridge_status: 'connected',
            pairing_step: 'connected',
            last_error: null,
          });
        } catch (err) {
          store.updateChannelAccount(accountId, {
            bridge_status: 'disconnected',
            pairing_step: 'error',
            last_error: err instanceof Error ? err.message : 'Telegram reconnect failed',
          });
        }
      } else if (secret.kind === 'whatsapp' && secret.mode === 'baileys') {
        try {
          await restoreWhatsAppSession(accountId, handleInbound, {
            onConnected: (phone) => {
              store.updateChannelAccount(accountId, {
                identifier: phone,
                bridge_status: 'connected',
                pairing_step: 'connected',
                qr_payload: undefined,
                pairing_code: undefined,
                last_error: null,
                last_sync_at: new Date().toISOString(),
              });
            },
            onError: (msg) => {
              store.updateChannelAccount(accountId, {
                bridge_status: 'disconnected',
                pairing_step: 'error',
                last_error: msg,
              });
            },
          });
        } catch (err) {
          store.updateChannelAccount(accountId, {
            bridge_status: 'disconnected',
            pairing_step: 'error',
            last_error: err instanceof Error ? err.message : 'WhatsApp reconnect failed',
          });
        }
      }
    }
  }

  async removeAccount(accountId: string): Promise<void> {
    await disconnectTelegramClient(accountId).catch(() => {});
    await disconnectWhatsApp(accountId, true).catch(() => {});
    secretsStore.delete(accountId);
    store.deleteChannelAccount(accountId);
  }

  // ---- EMAIL (IMAP + SMTP) ----
  async pairEmail(
    params: EmailPairParams
  ): Promise<{ inbox_messages: number; uid_next: number }> {
    try {
      const result = await pairAndVerifyEmail(params);
      store.updateChannelAccount(params.accountId, {
        identifier: params.emailAddress.trim(),
        bridge_status: 'connected',
        pairing_method: 'imap_smtp',
        pairing_step: 'connected',
        imap_host: `${params.imap_host}:${params.imap_port}`,
        smtp_host: `${params.smtp_host}:${params.smtp_port}`,
        last_error: null,
        last_sync_at: new Date().toISOString(),
      });
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Email IMAP/SMTP pairing failed';
      store.updateChannelAccount(params.accountId, {
        bridge_status: 'disconnected',
        pairing_method: 'imap_smtp',
        pairing_step: 'error',
        last_error: msg,
      });
      throw err;
    }
  }

  // ---- TELEGRAM (MTProto QR, Phone+OTP+2FA, Bot API) ----
  async startTelegramQr(params: {
    accountId: string;
    apiId?: number | string;
    apiHash?: string;
  }): Promise<{ qr_payload: string }> {
    store.updateChannelAccount(params.accountId, {
      pairing_method: 'mtproto_qr',
      pairing_step: 'awaiting_qr',
      bridge_status: 'qr_pending',
      last_error: null,
    });

    try {
      return await startTelegramQrPairing({
        accountId: params.accountId,
        apiId: params.apiId,
        apiHash: params.apiHash,
        onQrToken: (qrUri) => {
          store.updateChannelAccount(params.accountId, {
            qr_payload: qrUri,
            pairing_step: 'awaiting_qr',
            bridge_status: 'qr_pending',
            last_error: null,
          });
        },
        onNeeds2FA: (hint) => {
          store.updateChannelAccount(params.accountId, {
            pairing_step: 'awaiting_2fa',
            password_hint: hint,
            last_error: null,
          });
        },
        onConnected: (identifier) => {
          store.updateChannelAccount(params.accountId, {
            identifier,
            bridge_status: 'connected',
            pairing_step: 'connected',
            qr_payload: undefined,
            password_hint: undefined,
            last_error: null,
            last_sync_at: new Date().toISOString(),
          });
        },
        onError: (message) => {
          store.updateChannelAccount(params.accountId, {
            bridge_status: 'disconnected',
            pairing_step: 'error',
            last_error: message,
          });
        },
        onInbound: handleInbound,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start Telegram QR pairing';
      store.updateChannelAccount(params.accountId, {
        bridge_status: 'disconnected',
        pairing_step: 'error',
        last_error: msg,
      });
      throw err;
    }
  }

  submitTelegramQr2FA(accountId: string, password: string): void {
    submitTelegramQr2FA(accountId, password);
  }

  async sendTelegramPhoneCode(params: {
    accountId: string;
    apiId?: number | string;
    apiHash?: string;
    phoneNumber: string;
  }): Promise<{ is_code_via_app: boolean }> {
    try {
      const res = await sendTelegramPhoneCode(params);
      store.updateChannelAccount(params.accountId, {
        identifier: params.phoneNumber.trim(),
        pairing_method: 'mtproto_phone',
        pairing_step: 'awaiting_code',
        bridge_status: 'qr_pending',
        last_error: null,
      });
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send Telegram code';
      store.updateChannelAccount(params.accountId, {
        bridge_status: 'disconnected',
        pairing_step: 'error',
        last_error: msg,
      });
      throw err;
    }
  }

  async verifyTelegramPhoneCode(params: {
    accountId: string;
    phoneCode?: string;
    password?: string;
  }): Promise<{ status: 'connected' | 'needs_2fa'; identifier?: string }> {
    try {
      const res = await verifyTelegramPhoneCode({
        ...params,
        onInbound: handleInbound,
      });
      if (res.status === 'needs_2fa') {
        store.updateChannelAccount(params.accountId, {
          pairing_step: 'awaiting_2fa',
          last_error: null,
        });
      } else {
        store.updateChannelAccount(params.accountId, {
          identifier: res.identifier || undefined,
          bridge_status: 'connected',
          pairing_step: 'connected',
          last_error: null,
          last_sync_at: new Date().toISOString(),
        });
      }
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Telegram verification failed';
      store.updateChannelAccount(params.accountId, {
        pairing_step: 'error',
        last_error: msg,
      });
      throw err;
    }
  }

  async connectTelegramBot(params: {
    accountId: string;
    botToken: string;
  }): Promise<{ identifier: string }> {
    try {
      const res = await connectTelegramBot(params);
      store.updateChannelAccount(params.accountId, {
        identifier: res.identifier,
        pairing_method: 'bot_token',
        pairing_step: 'connected',
        bridge_status: 'connected',
        last_error: null,
        last_sync_at: new Date().toISOString(),
      });
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Telegram bot pairing failed';
      store.updateChannelAccount(params.accountId, {
        bridge_status: 'disconnected',
        pairing_step: 'error',
        last_error: msg,
      });
      throw err;
    }
  }

  // ---- SIGNAL (signal-cli-rest-api) ----
  async startSignalQr(params: {
    accountId: string;
    bridgeUrl: string;
    deviceName?: string;
  }): Promise<{ qr_payload: string; bridge_url: string }> {
    try {
      const res = await startSignalQrLink(params);
      store.updateChannelAccount(params.accountId, {
        pairing_method: 'signal_qr',
        pairing_step: 'awaiting_qr',
        bridge_status: 'qr_pending',
        bridge_url: res.bridge_url,
        qr_payload: res.qr_payload,
        last_error: null,
      });
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Signal QR link failed';
      store.updateChannelAccount(params.accountId, {
        bridge_status: 'disconnected',
        pairing_step: 'error',
        last_error: msg,
      });
      throw err;
    }
  }

  async checkSignalLink(params: {
    accountId: string;
    bridgeUrl: string;
    preferredNumber?: string;
  }): Promise<{ connected: boolean; phone_number?: string; accounts: string[] }> {
    try {
      const res = await checkSignalLinkCompletion(params);
      if (res.connected && res.phone_number) {
        store.updateChannelAccount(params.accountId, {
          identifier: res.phone_number,
          bridge_url: params.bridgeUrl,
          bridge_status: 'connected',
          pairing_step: 'connected',
          qr_payload: undefined,
          last_error: null,
          last_sync_at: new Date().toISOString(),
        });
      }
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Signal status check failed';
      store.updateChannelAccount(params.accountId, {
        last_error: msg,
      });
      throw err;
    }
  }

  async registerSignalPhone(params: {
    accountId: string;
    bridgeUrl: string;
    phoneNumber: string;
    captcha?: string;
    useVoice?: boolean;
  }): Promise<{ phone_number: string; bridge_url: string }> {
    try {
      const res = await registerSignalPhone(params);
      store.updateChannelAccount(params.accountId, {
        identifier: res.phone_number,
        bridge_url: res.bridge_url,
        pairing_method: 'signal_register',
        pairing_step: 'awaiting_code',
        bridge_status: 'qr_pending',
        last_error: null,
      });
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Signal registration failed';
      store.updateChannelAccount(params.accountId, {
        bridge_status: 'disconnected',
        pairing_step: 'error',
        last_error: msg,
      });
      throw err;
    }
  }

  async verifySignalPhone(params: {
    accountId: string;
    code: string;
    pin?: string;
  }): Promise<{ phone_number: string; bridge_url: string }> {
    try {
      const res = await verifySignalPhone(params);
      store.updateChannelAccount(params.accountId, {
        identifier: res.phone_number,
        bridge_url: res.bridge_url,
        bridge_status: 'connected',
        pairing_step: 'connected',
        last_error: null,
        last_sync_at: new Date().toISOString(),
      });
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Signal verification failed';
      store.updateChannelAccount(params.accountId, {
        pairing_step: 'error',
        last_error: msg,
      });
      throw err;
    }
  }

  // ---- INSTAGRAM (Graph API + Local instagrapi Bridge) ----
  async pairInstagramGraph(params: {
    accountId: string;
    accessToken: string;
  }): Promise<{ ig_user_id: string; username: string }> {
    try {
      const res = await pairInstagramGraph(params);
      store.updateChannelAccount(params.accountId, {
        identifier: res.username,
        pairing_method: 'instagram_graph',
        pairing_step: 'connected',
        bridge_status: 'connected',
        last_error: null,
        last_sync_at: new Date().toISOString(),
      });
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Instagram Graph API pairing failed';
      store.updateChannelAccount(params.accountId, {
        bridge_status: 'disconnected',
        pairing_step: 'error',
        last_error: msg,
      });
      throw err;
    }
  }

  async loginInstagramBridge(params: {
    accountId: string;
    bridgeUrl: string;
    username: string;
    password: string;
    verificationCode?: string;
  }): Promise<{ status: 'connected' | 'needs_2fa'; username: string; bridge_url: string }> {
    try {
      const res = await loginInstagramBridge(params);
      if (res.status === 'needs_2fa') {
        store.updateChannelAccount(params.accountId, {
          identifier: res.username,
          bridge_url: res.bridge_url,
          pairing_method: 'instagram_bridge',
          pairing_step: 'awaiting_2fa',
          bridge_status: 'qr_pending',
          last_error: null,
        });
      } else {
        store.updateChannelAccount(params.accountId, {
          identifier: res.username,
          bridge_url: res.bridge_url,
          pairing_method: 'instagram_bridge',
          pairing_step: 'connected',
          bridge_status: 'connected',
          last_error: null,
          last_sync_at: new Date().toISOString(),
        });
      }
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Instagram bridge login failed';
      store.updateChannelAccount(params.accountId, {
        bridge_status: 'disconnected',
        pairing_step: 'error',
        last_error: msg,
      });
      throw err;
    }
  }

  async verifyInstagramBridge2FA(params: {
    accountId: string;
    code: string;
  }): Promise<{ username: string; bridge_url: string }> {
    try {
      const res = await verifyInstagramBridge2FA(params);
      store.updateChannelAccount(params.accountId, {
        identifier: res.username,
        bridge_url: res.bridge_url,
        pairing_step: 'connected',
        bridge_status: 'connected',
        last_error: null,
        last_sync_at: new Date().toISOString(),
      });
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Instagram 2FA verification failed';
      store.updateChannelAccount(params.accountId, {
        pairing_step: 'error',
        last_error: msg,
      });
      throw err;
    }
  }

  // ---- WHATSAPP (IN-PROCESS BAILEYS MULTI-DEVICE) ----
  async startWhatsAppQr(accountId: string): Promise<{ qr_payload: string }> {
    store.updateChannelAccount(accountId, {
      pairing_method: 'whatsapp_qr',
      pairing_step: 'awaiting_qr',
      bridge_status: 'qr_pending',
      pairing_code: undefined,
      last_error: null,
    });

    try {
      return await startWhatsAppQrPairing({
        accountId,
        onQr: (qrPayload) => {
          store.updateChannelAccount(accountId, {
            qr_payload: qrPayload,
            pairing_step: 'awaiting_qr',
            bridge_status: 'qr_pending',
            last_error: null,
          });
        },
        onConnected: (phoneNumber) => {
          store.updateChannelAccount(accountId, {
            identifier: phoneNumber,
            bridge_status: 'connected',
            pairing_step: 'connected',
            qr_payload: undefined,
            pairing_code: undefined,
            last_error: null,
            last_sync_at: new Date().toISOString(),
          });
        },
        onError: (msg) => {
          store.updateChannelAccount(accountId, {
            bridge_status: 'disconnected',
            pairing_step: 'error',
            last_error: msg,
          });
        },
        onInbound: handleInbound,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start WhatsApp QR pairing';
      store.updateChannelAccount(accountId, {
        bridge_status: 'disconnected',
        pairing_step: 'error',
        last_error: msg,
      });
      throw err;
    }
  }

  async startWhatsAppPhoneCode(params: {
    accountId: string;
    phoneNumber: string;
  }): Promise<{ pairing_code: string; phone_number: string }> {
    store.updateChannelAccount(params.accountId, {
      pairing_method: 'whatsapp_code',
      pairing_step: 'awaiting_code',
      bridge_status: 'qr_pending',
      qr_payload: undefined,
      pairing_code: undefined,
      last_error: null,
    });

    try {
      const res = await startWhatsAppPairingCode({
        accountId: params.accountId,
        phoneNumber: params.phoneNumber,
        onConnected: (phoneNumber) => {
          store.updateChannelAccount(params.accountId, {
            identifier: phoneNumber,
            bridge_status: 'connected',
            pairing_step: 'connected',
            qr_payload: undefined,
            pairing_code: undefined,
            last_error: null,
            last_sync_at: new Date().toISOString(),
          });
        },
        onError: (msg) => {
          store.updateChannelAccount(params.accountId, {
            bridge_status: 'disconnected',
            pairing_step: 'error',
            last_error: msg,
          });
        },
        onInbound: handleInbound,
      });

      store.updateChannelAccount(params.accountId, {
        identifier: res.phone_number,
        pairing_code: res.pairing_code,
        pairing_step: 'awaiting_code',
        bridge_status: 'qr_pending',
        last_error: null,
      });
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate WhatsApp pairing code';
      store.updateChannelAccount(params.accountId, {
        bridge_status: 'disconnected',
        pairing_step: 'error',
        last_error: msg,
      });
      throw err;
    }
  }

  // ---- UNIFIED SYNC & REAL OUTBOUND DELIVERY ----
  async syncAccount(accountId: string): Promise<{ synced_count: number }> {
    const account = store.getChannelAccount(accountId);
    if (!account) throw new Error('Account not found');

    let result = { synced_count: 0 };
    if (account.channel_type === 'email') {
      result = await syncEmailAccount(accountId, handleInbound);
    } else if (account.channel_type === 'telegram') {
      result = await syncTelegramMessages(accountId, handleInbound);
    } else if (account.channel_type === 'signal') {
      result = await syncSignalMessages(accountId, handleInbound);
    } else if (account.channel_type === 'instagram') {
      result = await syncInstagramMessages(accountId, handleInbound);
    } else if (account.channel_type === 'whatsapp') {
      result = await syncWhatsAppSession(accountId, handleInbound);
    } else {
      throw new Error(`Direct sync is not supported for ${account.channel_type}.`);
    }

    store.updateChannelAccount(accountId, {
      last_sync_at: new Date().toISOString(),
      last_error: null,
    });
    return result;
  }

  async sendViaBridgeIfPaired(params: {
    accountId: string;
    contactCardId: string;
    subject?: string | null;
    bodyText: string;
  }): Promise<{ delivered_over_bridge: boolean; external_id?: string }> {
    const account = store.getChannelAccount(params.accountId);
    if (!account) throw new Error('Channel account not found');
    const secret = secretsStore.get(params.accountId);
    if (!secret) {
      return { delivered_over_bridge: false };
    }

    const recipient = store.resolveOutboundRecipient(
      params.contactCardId,
      account.channel_type
    );
    if (!recipient.target) {
      throw new Error(
        `No ${account.channel_type} endpoint found on this Contact Card to deliver to.`
      );
    }

    if (secret.kind === 'email') {
      const res = await sendEmailViaAccount(
        params.accountId,
        recipient.target,
        params.subject,
        params.bodyText
      );
      return { delivered_over_bridge: true, external_id: res.external_id };
    }
    if (secret.kind === 'telegram') {
      const res = await sendTelegramMessage(
        params.accountId,
        recipient.target,
        params.bodyText,
        handleInbound
      );
      return { delivered_over_bridge: true, external_id: res.external_id };
    }
    if (secret.kind === 'signal') {
      const res = await sendSignalMessage(
        params.accountId,
        recipient.target,
        params.bodyText
      );
      return { delivered_over_bridge: true, external_id: res.external_id };
    }
    if (secret.kind === 'instagram') {
      const res = await sendInstagramMessage(
        params.accountId,
        recipient.target,
        params.bodyText
      );
      return { delivered_over_bridge: true, external_id: res.external_id };
    }
    if (secret.kind === 'whatsapp') {
      const res = await sendWhatsAppMessage(
        params.accountId,
        recipient.target,
        params.bodyText,
        handleInbound
      );
      return { delivered_over_bridge: true, external_id: res.external_id };
    }
    return { delivered_over_bridge: false };
  }
}

export const bridgeManager = new BridgeManager();
