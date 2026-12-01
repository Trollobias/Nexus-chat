import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface EmailSecret {
  kind: 'email';
  imap_host: string;
  imap_port: number;
  imap_secure: boolean;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: boolean;
  username: string;
  password: string;
  from_address: string;
  last_uid: number;
}

export interface TelegramSecret {
  kind: 'telegram';
  mode: 'mtproto' | 'bot';
  api_id?: number;
  api_hash?: string;
  session_string?: string;
  bot_token?: string;
  update_offset?: number;
}

export interface SignalSecret {
  kind: 'signal';
  bridge_url: string;
  phone_number: string;
}

export interface InstagramSecret {
  kind: 'instagram';
  mode: 'graph' | 'bridge';
  access_token?: string;
  ig_user_id?: string;
  bridge_url?: string;
  username?: string;
  session_token?: string;
}

export interface WhatsAppSecret {
  kind: 'whatsapp';
  mode: 'baileys';
  auth_dir: string;
  phone_number: string;
}

export type AccountSecret =
  | EmailSecret
  | TelegramSecret
  | SignalSecret
  | InstagramSecret
  | WhatsAppSecret;

const DATA_DIR = path.resolve(process.cwd(), 'data');
const SECRETS_FILE = path.join(DATA_DIR, 'nexus-secrets.enc');

function deriveAesKey(): Buffer | null {
  const passphrase = process.env.NEXUS_SECRETS_KEY?.trim();
  if (!passphrase) return null;
  return crypto.createHash('sha256').update(passphrase, 'utf8').digest();
}

export function isSecretsPersistenceEnabled(): boolean {
  return Boolean(deriveAesKey());
}

export function validateBridgeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Bridge URL is required');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid bridge URL format');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Bridge URL must use http:// or https://');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    host.startsWith('169.254.') ||
    host === '0.0.0.0'
  ) {
    throw new Error('Disallowed bridge host address');
  }
  return parsed.toString().replace(/\/$/, '');
}

class SecretsStore {
  private secrets = new Map<string, AccountSecret>();

  constructor() {
    this.loadFromEncryptedDisk();
  }

  private loadFromEncryptedDisk(): void {
    const key = deriveAesKey();
    if (!key || !fs.existsSync(SECRETS_FILE)) return;

    try {
      const payload = JSON.parse(fs.readFileSync(SECRETS_FILE, 'utf8')) as {
        iv: string;
        tag: string;
        data: string;
      };
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        key,
        Buffer.from(payload.iv, 'base64')
      );
      decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(payload.data, 'base64')),
        decipher.final(),
      ]).toString('utf8');
      const obj = JSON.parse(decrypted) as Record<string, AccountSecret>;
      for (const [id, secret] of Object.entries(obj)) {
        this.secrets.set(id, secret);
      }
    } catch {
      // If NEXUS_SECRETS_KEY changed or file is unreadable, start with empty secret map
    }
  }

  private persistToEncryptedDisk(): void {
    const key = deriveAesKey();
    if (!key) return;

    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const plaintext = JSON.stringify(Object.fromEntries(this.secrets.entries()));
    const encrypted = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    const tmp = `${SECRETS_FILE}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify({
        iv: iv.toString('base64'),
        tag: tag.toString('base64'),
        data: encrypted.toString('base64'),
      }),
      { encoding: 'utf8', mode: 0o600 }
    );
    fs.renameSync(tmp, SECRETS_FILE);
  }

  get(accountId: string): AccountSecret | undefined {
    return this.secrets.get(accountId);
  }

  set(accountId: string, secret: AccountSecret): void {
    this.secrets.set(accountId, secret);
    this.persistToEncryptedDisk();
  }

  delete(accountId: string): void {
    if (this.secrets.delete(accountId)) {
      this.persistToEncryptedDisk();
    }
  }

  entries(): Array<[string, AccountSecret]> {
    return Array.from(this.secrets.entries());
  }
}

export const secretsStore = new SecretsStore();
