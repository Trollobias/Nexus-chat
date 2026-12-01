import { Mail, MessageCircle, Camera, Send, Shield } from 'lucide-react';
import type { ChannelType } from '../types/nexus';

interface ChannelIconProps {
  channel: ChannelType;
  size?: number;
  className?: string;
}

export function channelLabel(channel: ChannelType): string {
  switch (channel) {
    case 'whatsapp':
      return 'WhatsApp';
    case 'email':
      return 'Email';
    case 'instagram':
      return 'Instagram';
    case 'signal':
      return 'Signal';
    case 'telegram':
      return 'Telegram';
  }
}

export function channelAccentColor(channel: ChannelType): string {
  switch (channel) {
    case 'whatsapp':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'email':
      return 'text-sky-700 dark:text-sky-400';
    case 'instagram':
      return 'text-rose-700 dark:text-rose-400';
    case 'signal':
      return 'text-blue-700 dark:text-blue-400';
    case 'telegram':
      return 'text-cyan-700 dark:text-cyan-400';
  }
}

export function ChannelIcon({ channel, size = 14, className = '' }: ChannelIconProps) {
  const color = channelAccentColor(channel);
  switch (channel) {
    case 'whatsapp':
      return <MessageCircle size={size} className={`${color} ${className}`} aria-label="WhatsApp" />;
    case 'email':
      return <Mail size={size} className={`${color} ${className}`} aria-label="Email" />;
    case 'instagram':
      return <Camera size={size} className={`${color} ${className}`} aria-label="Instagram" />;
    case 'signal':
      return <Shield size={size} className={`${color} ${className}`} aria-label="Signal" />;
    case 'telegram':
      return <Send size={size} className={`${color} ${className}`} aria-label="Telegram" />;
  }
}
