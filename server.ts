import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { bridgeManager } from './server/bridges/manager.ts';
import { store } from './server/store.ts';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'nexus-chat-core' });
  });

  app.get('/api/state', (_req, res) => {
    res.json(store.getWorkspaceState());
  });

  app.post('/api/folders', (req, res) => {
    try {
      const folder = store.createFolder(String(req.body?.name ?? ''));
      res.status(201).json({ folder, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create folder' });
    }
  });

  app.patch('/api/folders/:id', (req, res) => {
    try {
      const folder = store.updateFolder(req.params.id, {
        name: req.body?.name,
        is_expanded: req.body?.is_expanded,
      });
      res.json({ folder, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update folder' });
    }
  });

  app.delete('/api/folders/:id', (req, res) => {
    try {
      store.deleteFolder(req.params.id);
      res.json({ state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete folder' });
    }
  });

  app.post('/api/contacts', (req, res) => {
    try {
      const card = store.createContact({
        display_name: String(req.body?.display_name ?? ''),
        kind: req.body?.kind === 'group' ? 'group' : 'person',
        notes: typeof req.body?.notes === 'string' ? req.body.notes : '',
        endpoints: Array.isArray(req.body?.endpoints) ? req.body.endpoints : [],
        folder_ids: Array.isArray(req.body?.folder_ids) ? req.body.folder_ids : [],
      });
      res.status(201).json({ contact: card, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create contact' });
    }
  });

  app.patch('/api/contacts/:id', (req, res) => {
    try {
      const card = store.updateContact(req.params.id, {
        display_name: req.body?.display_name,
        notes: req.body?.notes,
        endpoints: req.body?.endpoints,
      });
      res.json({ contact: card, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update contact' });
    }
  });

  app.delete('/api/contacts/:id', (req, res) => {
    store.deleteContact(req.params.id);
    res.json({ state: store.getWorkspaceState() });
  });

  app.post('/api/contacts/:id/folders', (req, res) => {
    try {
      const folderIds = Array.isArray(req.body?.folder_ids) ? req.body.folder_ids : [];
      store.setContactFolders(req.params.id, folderIds);
      res.json({ state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update folders' });
    }
  });

  app.post('/api/contacts/:id/read', (req, res) => {
    store.markContactRead(req.params.id);
    res.json({ state: store.getWorkspaceState() });
  });

  app.post('/api/contacts/:id/resolve-draft', (req, res) => {
    try {
      const targetId = store.resolveDraft(req.params.id, req.body);
      res.json({ contact_id: targetId, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to resolve draft' });
    }
  });

  app.post('/api/contacts/:id/threads', (req, res) => {
    try {
      const thread = store.createTopicThread(req.params.id, String(req.body?.title ?? ''));
      res.status(201).json({ thread, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create thread' });
    }
  });

  app.patch('/api/threads/:id', (req, res) => {
    try {
      const thread = store.updateTopicThread(req.params.id, {
        title: req.body?.title,
        pinned_channel_account_id: req.body?.pinned_channel_account_id,
      });
      res.json({ thread, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update thread' });
    }
  });

  app.post('/api/threads/merge', (req, res) => {
    try {
      store.mergeTopicThreads(
        String(req.body?.source_thread_id ?? ''),
        String(req.body?.target_thread_id ?? '')
      );
      res.json({ state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to merge threads' });
    }
  });

  app.post('/api/messages/send', async (req, res) => {
    try {
      const contactCardId = String(req.body?.contact_card_id ?? '');
      const topicThreadId = String(req.body?.topic_thread_id ?? '');
      const channelAccountId = String(req.body?.channel_account_id ?? '');
      const bodyText = String(req.body?.body_text ?? '');
      const subject = req.body?.subject ?? null;

      const message = store.sendMessage({
        contact_card_id: contactCardId,
        topic_thread_id: topicThreadId,
        channel_account_id: channelAccountId,
        body_text: bodyText,
        subject,
      });

      try {
        const delivery = await bridgeManager.sendViaBridgeIfPaired({
          accountId: channelAccountId,
          contactCardId,
          subject: message.subject,
          bodyText,
        });
        if (delivery.delivered_over_bridge) {
          store.setMessageDeliveryStatus(message.id, 'delivered', delivery.external_id);
        }
      } catch (deliveryErr) {
        store.setMessageDeliveryStatus(message.id, 'failed');
        res.status(400).json({
          error:
            deliveryErr instanceof Error
              ? deliveryErr.message
              : 'Live bridge delivery failed',
          message,
          state: store.getWorkspaceState(),
        });
        return;
      }

      res.status(201).json({ message, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to send message' });
    }
  });

  app.patch('/api/messages/:id/reassign', (req, res) => {
    try {
      const message = store.reassignMessageThread(
        req.params.id,
        String(req.body?.topic_thread_id ?? '')
      );
      res.json({ message, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to reassign message' });
    }
  });

  app.post('/api/messages/:id/split-thread', (req, res) => {
    try {
      const result = store.splitMessageToNewThread(
        req.params.id,
        String(req.body?.title ?? '')
      );
      res.status(201).json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to split thread' });
    }
  });

  app.post('/api/media/:id/cache', (req, res) => {
    try {
      const attachment = store.cacheMediaAttachment(req.params.id);
      res.json({ attachment, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to cache attachment' });
    }
  });

  app.post('/api/media/purge', (_req, res) => {
    const cleared = store.purgeMediaCache();
    res.json({ cleared, state: store.getWorkspaceState() });
  });

  // Inbound ingestion route (aligned with POST /ingest/whatsapp & multi-channel bridge push)
  app.post('/api/ingest/whatsapp', (req, res) => {
    try {
      const result = store.ingestInboundMessage({
        channel_type: 'whatsapp',
        channel_account_id: req.body?.channel_account_id,
        sender_endpoint: String(req.body?.sender_endpoint ?? req.body?.from ?? ''),
        sender_display_name: req.body?.sender_display_name ?? req.body?.push_name,
        group_jid: req.body?.group_jid,
        group_name: req.body?.group_name,
        body_text: String(req.body?.body_text ?? req.body?.text ?? ''),
        external_message_id: req.body?.external_message_id ?? req.body?.id,
        attachment: req.body?.attachment ?? null,
      });
      res.status(201).json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Ingest failed' });
    }
  });

  app.post('/api/ingest/signal', (req, res) => {
    try {
      const result = store.ingestInboundMessage({
        channel_type: 'signal',
        channel_account_id: req.body?.channel_account_id,
        sender_endpoint: String(req.body?.sender_endpoint ?? req.body?.source ?? ''),
        sender_display_name: req.body?.sender_display_name ?? req.body?.sourceName,
        group_jid: req.body?.group_jid,
        group_name: req.body?.group_name,
        body_text: String(req.body?.body_text ?? req.body?.message ?? ''),
        external_message_id: req.body?.external_message_id ?? req.body?.timestamp,
        attachment: req.body?.attachment ?? null,
      });
      res.status(201).json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Signal ingest failed' });
    }
  });

  app.post('/api/ingest/telegram', (req, res) => {
    try {
      const result = store.ingestInboundMessage({
        channel_type: 'telegram',
        channel_account_id: req.body?.channel_account_id,
        sender_endpoint: String(req.body?.sender_endpoint ?? req.body?.username ?? ''),
        sender_display_name: req.body?.sender_display_name ?? req.body?.first_name,
        group_jid: req.body?.group_jid,
        group_name: req.body?.group_name,
        body_text: String(req.body?.body_text ?? req.body?.text ?? ''),
        external_message_id: req.body?.external_message_id ?? req.body?.message_id,
        attachment: req.body?.attachment ?? null,
      });
      res.status(201).json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Telegram ingest failed' });
    }
  });

  app.post('/api/ingest/simulate', (req, res) => {
    try {
      const result = store.ingestInboundMessage({
        channel_type: req.body?.channel_type ?? 'whatsapp',
        channel_account_id: req.body?.channel_account_id,
        sender_endpoint: String(req.body?.sender_endpoint ?? ''),
        sender_display_name: req.body?.sender_display_name,
        group_jid: req.body?.group_jid,
        group_name: req.body?.group_name,
        subject: req.body?.subject ?? null,
        body_text: String(req.body?.body_text ?? ''),
        external_message_id: req.body?.external_message_id,
        attachment: req.body?.attachment ?? null,
      });
      res.status(201).json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Simulation failed' });
    }
  });

  app.post('/api/accounts', (req, res) => {
    try {
      const account = store.addChannelAccount({
        channel_type: req.body?.channel_type ?? 'email',
        label: String(req.body?.label ?? ''),
        identifier: String(req.body?.identifier ?? ''),
        pairing_method: req.body?.pairing_method,
        bridge_url: req.body?.bridge_url,
      });
      res.status(201).json({ account, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add account' });
    }
  });

  app.delete('/api/accounts/:id', async (req, res) => {
    try {
      await bridgeManager.removeAccount(req.params.id);
      res.json({ state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to remove account' });
    }
  });

  app.post('/api/accounts/:id/toggle', (req, res) => {
    try {
      const account = store.toggleChannelAccount(req.params.id);
      res.json({ account, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to toggle account' });
    }
  });

  app.post('/api/accounts/:id/pair', (req, res) => {
    try {
      const account = store.pairChannelAccount(req.params.id);
      res.json({ account, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to pair account' });
    }
  });

  app.post('/api/accounts/:id/sync', async (req, res) => {
    try {
      const result = await bridgeManager.syncAccount(req.params.id);
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to sync account',
        state: store.getWorkspaceState(),
      });
    }
  });

  // ---- EMAIL IMAP / SMTP PAIRING ----
  app.post('/api/bridges/email/:id/pair', async (req, res) => {
    try {
      const result = await bridgeManager.pairEmail({
        accountId: req.params.id,
        emailAddress: String(req.body?.email_address ?? ''),
        username: req.body?.username ? String(req.body.username) : undefined,
        password: String(req.body?.password ?? ''),
        imap_host: String(req.body?.imap_host ?? ''),
        imap_port: Number(req.body?.imap_port ?? 993),
        imap_secure: req.body?.imap_secure !== false,
        smtp_host: String(req.body?.smtp_host ?? ''),
        smtp_port: Number(req.body?.smtp_port ?? 465),
        smtp_secure: req.body?.smtp_secure !== false,
      });
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Email IMAP/SMTP pairing failed',
        state: store.getWorkspaceState(),
      });
    }
  });

  // ---- TELEGRAM MTPROTO (QR + PHONE/CODE/2FA) & BOT API ----
  app.post('/api/bridges/telegram/:id/qr/start', async (req, res) => {
    try {
      const result = await bridgeManager.startTelegramQr({
        accountId: req.params.id,
        apiId: req.body?.api_id,
        apiHash: req.body?.api_hash,
      });
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to start Telegram QR login',
        state: store.getWorkspaceState(),
      });
    }
  });

  app.post('/api/bridges/telegram/:id/qr/2fa', (req, res) => {
    try {
      bridgeManager.submitTelegramQr2FA(req.params.id, String(req.body?.password ?? ''));
      res.json({ ok: true, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to submit 2FA password',
        state: store.getWorkspaceState(),
      });
    }
  });

  app.post('/api/bridges/telegram/:id/phone/send-code', async (req, res) => {
    try {
      const result = await bridgeManager.sendTelegramPhoneCode({
        accountId: req.params.id,
        apiId: req.body?.api_id,
        apiHash: req.body?.api_hash,
        phoneNumber: String(req.body?.phone_number ?? ''),
      });
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to send Telegram code',
        state: store.getWorkspaceState(),
      });
    }
  });

  app.post('/api/bridges/telegram/:id/phone/verify', async (req, res) => {
    try {
      const result = await bridgeManager.verifyTelegramPhoneCode({
        accountId: req.params.id,
        phoneCode: req.body?.phone_code ? String(req.body.phone_code) : undefined,
        password: req.body?.password ? String(req.body.password) : undefined,
      });
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Telegram phone verification failed',
        state: store.getWorkspaceState(),
      });
    }
  });

  app.post('/api/bridges/telegram/:id/bot', async (req, res) => {
    try {
      const result = await bridgeManager.connectTelegramBot({
        accountId: req.params.id,
        botToken: String(req.body?.bot_token ?? ''),
      });
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Telegram bot pairing failed',
        state: store.getWorkspaceState(),
      });
    }
  });

  // ---- SIGNAL (signal-cli-rest-api) ----
  app.post('/api/bridges/signal/:id/qr/start', async (req, res) => {
    try {
      const result = await bridgeManager.startSignalQr({
        accountId: req.params.id,
        bridgeUrl: String(req.body?.bridge_url ?? ''),
        deviceName: req.body?.device_name ? String(req.body.device_name) : 'Nexus Chat',
      });
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Signal QR link start failed',
        state: store.getWorkspaceState(),
      });
    }
  });

  app.post('/api/bridges/signal/:id/qr/check', async (req, res) => {
    try {
      const result = await bridgeManager.checkSignalLink({
        accountId: req.params.id,
        bridgeUrl: String(req.body?.bridge_url ?? ''),
        preferredNumber: req.body?.preferred_number ? String(req.body.preferred_number) : undefined,
      });
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Signal status check failed',
        state: store.getWorkspaceState(),
      });
    }
  });

  app.post('/api/bridges/signal/:id/register', async (req, res) => {
    try {
      const result = await bridgeManager.registerSignalPhone({
        accountId: req.params.id,
        bridgeUrl: String(req.body?.bridge_url ?? ''),
        phoneNumber: String(req.body?.phone_number ?? ''),
        captcha: req.body?.captcha ? String(req.body.captcha) : undefined,
        useVoice: Boolean(req.body?.use_voice),
      });
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Signal phone registration failed',
        state: store.getWorkspaceState(),
      });
    }
  });

  app.post('/api/bridges/signal/:id/verify', async (req, res) => {
    try {
      const result = await bridgeManager.verifySignalPhone({
        accountId: req.params.id,
        code: String(req.body?.code ?? ''),
        pin: req.body?.pin ? String(req.body.pin) : undefined,
      });
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Signal verification failed',
        state: store.getWorkspaceState(),
      });
    }
  });

  // ---- INSTAGRAM (GRAPH API & LOCAL INSTAGRAPI BRIDGE) ----
  app.post('/api/bridges/instagram/:id/graph', async (req, res) => {
    try {
      const result = await bridgeManager.pairInstagramGraph({
        accountId: req.params.id,
        accessToken: String(req.body?.access_token ?? ''),
      });
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Instagram Graph API pairing failed',
        state: store.getWorkspaceState(),
      });
    }
  });

  app.post('/api/bridges/instagram/:id/bridge/login', async (req, res) => {
    try {
      const result = await bridgeManager.loginInstagramBridge({
        accountId: req.params.id,
        bridgeUrl: String(req.body?.bridge_url ?? ''),
        username: String(req.body?.username ?? ''),
        password: String(req.body?.password ?? ''),
        verificationCode: req.body?.verification_code
          ? String(req.body.verification_code)
          : undefined,
      });
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Instagram bridge login failed',
        state: store.getWorkspaceState(),
      });
    }
  });

  app.post('/api/bridges/instagram/:id/bridge/2fa', async (req, res) => {
    try {
      const result = await bridgeManager.verifyInstagramBridge2FA({
        accountId: req.params.id,
        code: String(req.body?.code ?? ''),
      });
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Instagram 2FA verification failed',
        state: store.getWorkspaceState(),
      });
    }
  });

  // ---- WHATSAPP (IN-PROCESS BAILEYS MULTI-DEVICE) ----
  app.post('/api/bridges/whatsapp/:id/qr/start', async (req, res) => {
    try {
      const result = await bridgeManager.startWhatsAppQr(req.params.id);
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to start WhatsApp QR pairing',
        state: store.getWorkspaceState(),
      });
    }
  });

  app.post('/api/bridges/whatsapp/:id/phone-code', async (req, res) => {
    try {
      const result = await bridgeManager.startWhatsAppPhoneCode({
        accountId: req.params.id,
        phoneNumber: String(req.body?.phone_number ?? ''),
      });
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to generate WhatsApp pairing code',
        state: store.getWorkspaceState(),
      });
    }
  });

  app.patch('/api/settings', (req, res) => {
    store.updateSettings({
      classifier_settings: req.body?.classifier_settings,
      max_cache_mb: req.body?.max_cache_mb,
      wa_bridge_url: req.body?.wa_bridge_url,
      signal_bridge_url: req.body?.signal_bridge_url,
      instagram_bridge_url: req.body?.instagram_bridge_url,
    });
    res.json({ state: store.getWorkspaceState() });
  });

  app.post('/api/p2p/pair', (req, res) => {
    try {
      const peer = store.pairP2PPeer({
        device_name: String(req.body?.device_name ?? 'Secondary Device'),
        platform: req.body?.platform ?? 'linux',
        transport: req.body?.transport ?? 'bluetooth',
      });
      res.status(201).json({ peer, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to pair P2P peer' });
    }
  });

  app.post('/api/p2p/:id/sync', (req, res) => {
    try {
      const peer = store.syncP2PPeer(req.params.id);
      res.json({ peer, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to sync peer' });
    }
  });

  app.get('/api/vcard/export', (_req, res) => {
    const vcf = store.exportVCard();
    res.setHeader('Content-Type', 'text/vcard; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="nexus-contacts.vcf"');
    res.send(vcf);
  });

  app.post('/api/vcard/import', (req, res) => {
    try {
      const files = Array.isArray(req.body?.files)
        ? req.body.files.map((x: unknown) => String(x ?? ''))
        : [String(req.body?.vcf ?? '')];
      const result = store.importVCard(files);
      res.json({ ...result, state: store.getWorkspaceState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to import vCard' });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd || !fs.existsSync(distDir)) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  const httpServer = app.listen(port, '0.0.0.0', () => {
    console.log(`Nexus Chat server listening on http://0.0.0.0:${port}`);
    void bridgeManager.restoreSessions();
  });

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `Port ${port} is already in use. Stop the existing server on port ${port} or run with PORT=3001 npm run dev.`
      );
      process.exit(1);
    }
    throw err;
  });
}

startServer();
