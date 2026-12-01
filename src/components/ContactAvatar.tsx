import { useState } from 'react';
import { Users } from 'lucide-react';
import type { ContactKind } from '../types/nexus';

interface ContactAvatarProps {
  name: string;
  kind: ContactKind;
  avatarPath: string | null;
  isDraft?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

function getInitials(name: string): string {
  const cleaned = name.replace(/[^\p{L}\p{N}\s]/gu, '').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return (cleaned.slice(0, 2) || '?').toUpperCase();
}

export function ContactAvatar({
  name,
  kind,
  avatarPath,
  isDraft = false,
  size = 'md',
}: ContactAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const dims =
    size === 'sm'
      ? 'w-7 h-7 text-[11px]'
      : size === 'lg'
        ? 'w-11 h-11 text-sm'
        : 'w-9 h-9 text-xs';

  if (kind === 'group') {
    return (
      <div
        className={`${dims} shrink-0 rounded-lg bg-slate-200/80 dark:bg-slate-800 border border-slate-300/70 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200`}
      >
        <Users size={size === 'sm' ? 13 : size === 'lg' ? 18 : 15} />
      </div>
    );
  }

  if (avatarPath && !imgFailed) {
    return (
      <img
        src={avatarPath}
        alt={`${name} avatar`}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${dims} shrink-0 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800`}
      />
    );
  }

  return (
    <div
      className={`${dims} shrink-0 rounded-lg flex items-center justify-center font-semibold tracking-tight border ${
        isDraft
          ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
      }`}
    >
      {getInitials(name)}
    </div>
  );
}
