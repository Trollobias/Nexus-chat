import type {
  AppFolder,
  ChannelType,
  HydratedContact,
} from '../src/types/nexus.ts';

function escapeVCard(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function unescapeVCard(value: string): string {
  return value
    .replace(/\\n/gi, '\n')
    .replace(/\\;/g, ';')
    .replace(/\\,/g, ',')
    .replace(/\\\\/g, '\\');
}

export function exportContactsToVCard(
  contacts: HydratedContact[],
  folders: AppFolder[]
): string {
  const folderById = new Map(folders.map((f) => [f.id, f]));
  const blocks: string[] = [];

  for (const item of contacts) {
    if (item.card.is_draft) continue;
    const lines: string[] = [
      'BEGIN:VCARD',
      'VERSION:4.0',
      `UID:urn:uuid:${item.card.id}`,
      `FN:${escapeVCard(item.card.display_name)}`,
      `KIND:${item.card.kind === 'group' ? 'group' : 'individual'}`,
    ];

    for (const ep of item.endpoints) {
      if (ep.channel_type === 'email') {
        lines.push(`EMAIL;TYPE=${ep.label || 'work'}:${escapeVCard(ep.endpoint_value)}`);
      } else if (ep.channel_type === 'whatsapp') {
        lines.push(`TEL;TYPE=cell:${escapeVCard(ep.endpoint_value)}`);
        lines.push(`X-WHATSAPP:${escapeVCard(ep.endpoint_value)}`);
      } else if (ep.channel_type === 'instagram') {
        lines.push(`X-INSTAGRAM:${escapeVCard(ep.endpoint_value)}`);
      } else if (ep.channel_type === 'signal') {
        lines.push(`X-SIGNAL:${escapeVCard(ep.endpoint_value)}`);
      } else if (ep.channel_type === 'telegram') {
        lines.push(`X-TELEGRAM:${escapeVCard(ep.endpoint_value)}`);
      }
    }

    if (item.card.group_platform_bindings.length > 0) {
      lines.push(
        `X-GROUP-BINDING:${item.card.group_platform_bindings.map(escapeVCard).join(',')}`
      );
    }

    const folderNames = item.folder_ids
      .map((id) => folderById.get(id)?.name)
      .filter((name): name is string => Boolean(name));

    if (folderNames.length > 0) {
      lines.push(`X-FOLDERS:${folderNames.map(escapeVCard).join(',')}`);
    }

    if (item.card.notes) {
      lines.push(`NOTE:${escapeVCard(item.card.notes)}`);
    }

    lines.push('END:VCARD');
    blocks.push(lines.join('\r\n'));
  }

  return blocks.join('\r\n');
}

export interface ParsedVCardEntry {
  display_name: string;
  kind: 'person' | 'group';
  notes: string;
  endpoints: Array<{ channel_type: ChannelType; endpoint_value: string; label: string }>;
  group_platform_bindings: string[];
  folder_names: string[];
}

export function decodeQuotedPrintable(input: string, charset = 'utf-8'): string {
  // Remove QP soft line breaks (`=\r\n` or `=\n`)
  const cleaned = input.replace(/=\r?\n/g, '');
  const bytes: number[] = [];

  for (let i = 0; i < cleaned.length; i += 1) {
    if (cleaned[i] === '=' && i + 2 < cleaned.length) {
      const hex = cleaned.slice(i + 1, i + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    const charBytes = Buffer.from(cleaned[i], 'utf8');
    for (const b of charBytes) {
      bytes.push(b);
    }
  }

  const buf = new Uint8Array(bytes);
  const normalizedCharset = charset.trim().toLowerCase();
  if (
    normalizedCharset === 'iso-8859-1' ||
    normalizedCharset === 'iso_8859-1' ||
    normalizedCharset === 'latin1' ||
    normalizedCharset === 'windows-1252'
  ) {
    return new TextDecoder(normalizedCharset === 'windows-1252' ? 'windows-1252' : 'iso-8859-1').decode(buf);
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('iso-8859-1').decode(buf);
  }
}

export function maybeDecodeQuotedPrintable(value: string): string {
  // Repair unflagged QP-encoded strings containing at least two =XX hex byte sequences
  if (!/(=[0-9A-Fa-f]{2}){2,}/.test(value)) {
    return value;
  }
  return decodeQuotedPrintable(value);
}

function splitUnescapedSemicolons(value: string): string[] {
  const parts: string[] = [];
  let current = '';
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === '\\' && value[i + 1] === ';') {
      current += '\\;';
      i += 1;
    } else if (value[i] === ';') {
      parts.push(current);
      current = '';
    } else {
      current += value[i];
    }
  }
  parts.push(current);
  return parts;
}

function parseStructuredName(nValue: string, isQP: boolean, charset: string): string {
  // N:Last;First;Middle;Prefix;Suffix
  const rawParts = splitUnescapedSemicolons(nValue);
  const parts = rawParts.map((p) => {
    const decoded = isQP
      ? decodeQuotedPrintable(p, charset)
      : maybeDecodeQuotedPrintable(p);
    return unescapeVCard(decoded).trim();
  });
  const first = parts[1] ?? '';
  const middle = parts[2] ?? '';
  const last = parts[0] ?? '';
  return [first, middle, last].filter(Boolean).join(' ').trim();
}

function unfoldVCardLines(body: string): string[] {
  const rawLines = body.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const logicalLines: string[] = [];

  for (const rawLine of rawLines) {
    if (!rawLine) continue;

    // RFC 6350 / 2426 line folding: continuation starts with space or horizontal tab
    if ((rawLine.startsWith(' ') || rawLine.startsWith('\t')) && logicalLines.length > 0) {
      logicalLines[logicalLines.length - 1] += rawLine.slice(1);
      continue;
    }

    // RFC 2045 / vCard 2.1 Quoted-Printable soft line break: previous QP line ends with '='
    if (logicalLines.length > 0) {
      const prev = logicalLines[logicalLines.length - 1];
      const colonIdx = prev.indexOf(':');
      if (colonIdx !== -1) {
        const keyHeader = prev.slice(0, colonIdx).toUpperCase();
        const isPrevQP =
          keyHeader.includes('QUOTED-PRINTABLE') &&
          prev.endsWith('=') &&
          !/=[0-9A-Fa-f]{2}$/.test(prev);
        if (isPrevQP) {
          logicalLines[logicalLines.length - 1] = prev.slice(0, -1) + rawLine;
          continue;
        }
      }
    }

    logicalLines.push(rawLine);
  }

  return logicalLines.map((l) => l.trim()).filter(Boolean);
}

export function parseVCardText(vcfText: string): ParsedVCardEntry[] {
  const normalized = vcfText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawBlocks = normalized.split(/BEGIN:VCARD/i).slice(1);
  const entries: ParsedVCardEntry[] = [];

  for (const rawBlock of rawBlocks) {
    const body = rawBlock.split(/END:VCARD/i)[0] ?? '';
    const lines = unfoldVCardLines(body);

    let displayName = '';
    let fallbackName = '';
    let orgName = '';
    let kind: 'person' | 'group' = 'person';
    let notes = '';
    const endpoints: Array<{ channel_type: ChannelType; endpoint_value: string; label: string }> = [];
    const seenEndpoints = new Set<string>();
    const groupBindings: string[] = [];
    const folderNames: string[] = [];

    for (const line of lines) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const rawKeyPart = line.slice(0, colonIdx).toUpperCase();
      // Strip Apple/Google item prefixes like ITEM1.TEL -> TEL
      const keyPart = rawKeyPart.replace(/^ITEM\d+\./, '');
      const rawValue = line.slice(colonIdx + 1).trim();
      if (!rawValue) continue;

      const segments = keyPart.split(';');
      const baseKey = segments[0];
      const isQP = segments.some(
        (s) => s === 'QUOTED-PRINTABLE' || s === 'ENCODING=QUOTED-PRINTABLE'
      );
      const charsetSeg = segments.find((s) => s.startsWith('CHARSET='));
      const charset = charsetSeg ? charsetSeg.slice('CHARSET='.length) : 'utf-8';

      // Decode N separately per field so QP-encoded semicolons stay intact inside parts
      if (baseKey === 'N') {
        fallbackName = parseStructuredName(rawValue, isQP, charset);
        continue;
      }

      const qpDecoded = isQP
        ? decodeQuotedPrintable(rawValue, charset)
        : maybeDecodeQuotedPrintable(rawValue);
      const val = unescapeVCard(qpDecoded).trim();
      if (!val) continue;

      // Check for WhatsApp WAID parameter on TEL lines (e.g. TEL;TYPE=CELL;WAID=41795550142:+41 79 555 0142)
      const waidParam = segments.find((s) => s.startsWith('WAID='));

      if (baseKey === 'FN') {
        displayName = val;
      } else if (baseKey === 'ORG') {
        orgName = val.split(';')[0]?.trim() ?? '';
      } else if (baseKey === 'KIND') {
        kind = val.toLowerCase() === 'group' ? 'group' : 'person';
      } else if (baseKey === 'NOTE') {
        notes = val;
      } else if (baseKey === 'EMAIL') {
        const dedup = `email:${val.toLowerCase()}`;
        if (!seenEndpoints.has(dedup)) {
          seenEndpoints.add(dedup);
          endpoints.push({ channel_type: 'email', endpoint_value: val, label: 'Email' });
        }
      } else if (baseKey === 'X-WHATSAPP' || baseKey === 'TEL') {
        const cleanPhone = val.replace(/^tel:/i, '').trim();
        if (cleanPhone) {
          const dedup = `whatsapp:${cleanPhone.toLowerCase()}`;
          if (!seenEndpoints.has(dedup)) {
            seenEndpoints.add(dedup);
            endpoints.push({
              channel_type: 'whatsapp',
              endpoint_value: cleanPhone,
              label: waidParam ? 'WhatsApp' : baseKey === 'X-WHATSAPP' ? 'WhatsApp' : 'Phone / WA',
            });
          }
        }
      } else if (baseKey === 'X-INSTAGRAM') {
        const handle = val.startsWith('@') ? val : `@${val}`;
        const dedup = `instagram:${handle.toLowerCase()}`;
        if (!seenEndpoints.has(dedup)) {
          seenEndpoints.add(dedup);
          endpoints.push({ channel_type: 'instagram', endpoint_value: handle, label: 'Instagram' });
        }
      } else if (baseKey === 'X-SIGNAL') {
        const dedup = `signal:${val.toLowerCase()}`;
        if (!seenEndpoints.has(dedup)) {
          seenEndpoints.add(dedup);
          endpoints.push({ channel_type: 'signal', endpoint_value: val, label: 'Signal' });
        }
      } else if (baseKey === 'X-TELEGRAM') {
        const handle = val.startsWith('@') || val.startsWith('+') ? val : `@${val}`;
        const dedup = `telegram:${handle.toLowerCase()}`;
        if (!seenEndpoints.has(dedup)) {
          seenEndpoints.add(dedup);
          endpoints.push({ channel_type: 'telegram', endpoint_value: handle, label: 'Telegram' });
        }
      } else if (baseKey === 'IMPP' || baseKey === 'X-SOCIALPROFILE') {
        const lower = val.toLowerCase();
        if (lower.startsWith('telegram:') || lower.includes('t.me/')) {
          const rawHandle = val.replace(/^telegram:/i, '').replace(/^https?:\/\/t\.me\//i, '').trim();
          const handle = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
          const dedup = `telegram:${handle.toLowerCase()}`;
          if (!seenEndpoints.has(dedup)) {
            seenEndpoints.add(dedup);
            endpoints.push({ channel_type: 'telegram', endpoint_value: handle, label: 'Telegram' });
          }
        } else if (lower.startsWith('signal:')) {
          const clean = val.replace(/^signal:/i, '').trim();
          const dedup = `signal:${clean.toLowerCase()}`;
          if (!seenEndpoints.has(dedup)) {
            seenEndpoints.add(dedup);
            endpoints.push({ channel_type: 'signal', endpoint_value: clean, label: 'Signal' });
          }
        } else if (lower.includes('instagram.com/') || lower.startsWith('instagram:')) {
          const rawHandle = val.replace(/^instagram:/i, '').replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/\/$/, '').trim();
          const handle = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
          const dedup = `instagram:${handle.toLowerCase()}`;
          if (!seenEndpoints.has(dedup)) {
            seenEndpoints.add(dedup);
            endpoints.push({ channel_type: 'instagram', endpoint_value: handle, label: 'Instagram' });
          }
        }
      } else if (baseKey === 'X-GROUP-BINDING') {
        for (const b of val.split(',').map((s) => s.trim()).filter(Boolean)) {
          groupBindings.push(b);
        }
      } else if (baseKey === 'X-FOLDERS' || baseKey === 'CATEGORIES') {
        for (const f of val.split(',').map((s) => s.trim()).filter(Boolean)) {
          if (!folderNames.some((existing) => existing.toLowerCase() === f.toLowerCase())) {
            folderNames.push(f);
          }
        }
      }
    }

    const resolvedName =
      displayName ||
      fallbackName ||
      orgName ||
      endpoints[0]?.endpoint_value ||
      '';

    if (resolvedName) {
      entries.push({
        display_name: resolvedName,
        kind,
        notes,
        endpoints,
        group_platform_bindings: groupBindings,
        folder_names: folderNames,
      });
    }
  }

  return entries;
}
