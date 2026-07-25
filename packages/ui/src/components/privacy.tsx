import { Cloud, Database, Eye, Lock, ShieldAlert } from 'lucide-react';
import * as React from 'react';
import { cn } from '../lib/cn.js';

/**
 * Privacy badges.
 *
 * Every record, list row and widget in LifeOS carries one of these. They are
 * the visible half of the privacy model — colour plus an icon plus a word, so
 * the meaning survives colour blindness and greyscale printing alike.
 */

export type PrivacyScopeValue =
  | 'local-only'
  | 'cloud-synced'
  | 'external'
  | 'sensitive'
  | 'read-only';

export type PrivacyFlagValue = 'sensitive' | 'read-only' | 'encrypted' | 'redacted';

interface ScopePresentation {
  label: string;
  short: string;
  description: string;
  color: string;
  Icon: React.ComponentType<{ className?: string }>;
}

export const PRIVACY_PRESENTATION: Record<PrivacyScopeValue, ScopePresentation> = {
  'local-only': {
    label: 'Nur lokal',
    short: 'Lokal',
    description: 'Bleibt auf diesem Gerät und wird nicht hochgeladen.',
    color: 'var(--color-privacy-local)',
    Icon: Database,
  },
  'cloud-synced': {
    label: 'Mit Cloud synchronisiert',
    short: 'Cloud',
    description: 'Eine normalisierte Kopie liegt in deinem Supabase-Projekt.',
    color: 'var(--color-privacy-cloud)',
    Icon: Cloud,
  },
  external: {
    label: 'Externe Quelle',
    short: 'Extern',
    description: 'Die Daten liegen beim externen Dienst; LifeOS hält nur eine Referenz.',
    color: 'var(--color-privacy-external)',
    Icon: Eye,
  },
  sensitive: {
    label: 'Sensibel',
    short: 'Sensibel',
    description: 'Lokal verschlüsselt, niemals automatisch synchronisiert.',
    color: 'var(--color-privacy-sensitive)',
    Icon: ShieldAlert,
  },
  'read-only': {
    label: 'Schreibgeschützt',
    short: 'Nur lesen',
    description: 'LifeOS schreibt niemals in die Quelle zurück.',
    color: 'var(--color-privacy-readonly)',
    Icon: Lock,
  },
};

export interface PrivacyBadgeProps {
  scope: PrivacyScopeValue;
  flags?: PrivacyFlagValue[];
  size?: 'sm' | 'md';
  showLabel?: boolean;
  className?: string;
}

export function PrivacyBadge({
  scope,
  flags = [],
  size = 'sm',
  showLabel = true,
  className,
}: PrivacyBadgeProps) {
  const presentation = PRIVACY_PRESENTATION[scope];
  const { Icon } = presentation;
  const extra = flags.filter((flag) => flag !== scope);

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border font-medium',
        size === 'sm' ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-1 text-xs',
        className,
      )}
      style={{
        color: presentation.color,
        borderColor: `color-mix(in oklch, ${presentation.color} 32%, transparent)`,
        backgroundColor: `color-mix(in oklch, ${presentation.color} 12%, transparent)`,
      }}
      title={`${presentation.label} — ${presentation.description}`}
    >
      <Icon className={size === 'sm' ? 'size-3' : 'size-3.5'} />
      {showLabel ? <span>{size === 'sm' ? presentation.short : presentation.label}</span> : null}
      <span className="sr-only">
        Datenschutzstatus: {presentation.label}. {presentation.description}
      </span>
      {extra.length > 0 ? (
        <span className="opacity-70">· {extra.map(flagLabel).join(', ')}</span>
      ) : null}
    </span>
  );
}

function flagLabel(flag: PrivacyFlagValue): string {
  switch (flag) {
    case 'sensitive':
      return 'sensibel';
    case 'read-only':
      return 'nur lesen';
    case 'encrypted':
      return 'verschlüsselt';
    case 'redacted':
      return 'gekürzt';
  }
}

/** Legend for the Privacy Center and the onboarding screen. */
export function PrivacyLegend({ className }: { className?: string }) {
  return (
    <dl className={cn('grid gap-3 sm:grid-cols-2', className)}>
      {(Object.keys(PRIVACY_PRESENTATION) as PrivacyScopeValue[]).map((scope) => {
        const presentation = PRIVACY_PRESENTATION[scope];
        return (
          <div key={scope} className="flex items-start gap-2">
            <PrivacyBadge scope={scope} showLabel={false} />
            <div>
              <dt className="text-xs font-medium">{presentation.label}</dt>
              <dd className="text-[11px] text-[var(--color-muted-foreground)]">
                {presentation.description}
              </dd>
            </div>
          </div>
        );
      })}
    </dl>
  );
}
