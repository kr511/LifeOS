import {
  Bot,
  CalendarDays,
  CircleDollarSign,
  Clock,
  Cog,
  FileText,
  FolderKanban,
  Gamepad2,
  HeartPulse,
  Home,
  ListTodo,
  Plug,
  Play,
  ShieldCheck,
  Sparkles,
  Terminal,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Grouping in the desktop sidebar. */
  group: 'planung' | 'leben' | 'system';
  /** Hidden from the sidebar on the web when it needs the desktop app. */
  desktopOnly?: boolean;
  shortcut?: string;
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/today', label: 'Heute', icon: Home, group: 'planung', shortcut: 'g h' },
  { to: '/timeline', label: 'Timeline', icon: Clock, group: 'planung', shortcut: 'g t' },
  { to: '/tasks', label: 'Aufgaben', icon: ListTodo, group: 'planung', shortcut: 'g a' },
  { to: '/projects', label: 'Projekte', icon: FolderKanban, group: 'planung', shortcut: 'g p' },
  { to: '/second-brain', label: 'Second Brain', icon: Sparkles, group: 'planung', shortcut: 'g s' },

  { to: '/health', label: 'Gesundheit', icon: HeartPulse, group: 'leben' },
  { to: '/finance', label: 'Finanzen', icon: CircleDollarSign, group: 'leben' },
  { to: '/development', label: 'Entwicklung', icon: Terminal, group: 'leben' },
  { to: '/media', label: 'Medien', icon: Play, group: 'leben' },
  { to: '/gaming', label: 'Gaming', icon: Gamepad2, group: 'leben' },
  { to: '/reports', label: 'Berichte', icon: FileText, group: 'leben', shortcut: 'g b' },

  { to: '/agents', label: 'Agenten', icon: Bot, group: 'system' },
  { to: '/automations', label: 'Automatisierungen', icon: CalendarDays, group: 'system' },
  { to: '/integrations', label: 'Integrationen', icon: Plug, group: 'system', shortcut: 'g i' },
  { to: '/privacy', label: 'Datenschutz', icon: ShieldCheck, group: 'system', shortcut: 'g d' },
  { to: '/settings', label: 'Einstellungen', icon: Cog, group: 'system' },
];

export const NAV_GROUP_LABELS: Record<NavItem['group'], string> = {
  planung: 'Planung',
  leben: 'Leben',
  system: 'System',
};

/** Mobile bottom bar: five slots, the middle one is the quick-add action. */
export const MOBILE_NAV: Array<
  { kind: 'link'; to: string; label: string; icon: LucideIcon } | { kind: 'action'; label: string }
> = [
  { kind: 'link', to: '/today', label: 'Heute', icon: Home },
  { kind: 'link', to: '/timeline', label: 'Timeline', icon: Clock },
  { kind: 'action', label: 'Hinzufügen' },
  { kind: 'link', to: '/search', label: 'Suche', icon: Sparkles },
  { kind: 'link', to: '/more', label: 'Mehr', icon: Cog },
];
