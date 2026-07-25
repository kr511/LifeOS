/**
 * Environment configuration.
 *
 * Everything is optional. With an empty `.env` LifeOS still boots — locally,
 * in demo mode, with every connector showing an honest "nicht konfiguriert".
 * Nothing here is secret: `VITE_` values are compiled into the bundle and are
 * public by definition.
 */

interface RawEnv {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  VITE_GOOGLE_CLIENT_ID?: string;
  VITE_GOOGLE_REDIRECT_URI?: string;
  VITE_GITHUB_CLIENT_ID?: string;
  VITE_SPOTIFY_CLIENT_ID?: string;
  VITE_FEATURE_FLAGS?: string;
  VITE_EDGE_FUNCTIONS_URL?: string;
}

const raw = import.meta.env as unknown as RawEnv;

function clean(value: string | undefined): string {
  return (value ?? '').trim();
}

export const env = {
  supabaseUrl: clean(raw.VITE_SUPABASE_URL),
  supabaseAnonKey: clean(raw.VITE_SUPABASE_ANON_KEY),
  googleClientId: clean(raw.VITE_GOOGLE_CLIENT_ID),
  googleRedirectUri:
    clean(raw.VITE_GOOGLE_REDIRECT_URI) ||
    (typeof window !== 'undefined' ? `${window.location.origin}/oauth/callback/google` : ''),
  githubClientId: clean(raw.VITE_GITHUB_CLIENT_ID),
  spotifyClientId: clean(raw.VITE_SPOTIFY_CLIENT_ID),
  spotifyRedirectUri:
    typeof window !== 'undefined' ? `${window.location.origin}/oauth/callback/spotify` : '',
  featureFlags: clean(raw.VITE_FEATURE_FLAGS)
    .split(',')
    .map((flag) => flag.trim())
    .filter(Boolean),
  edgeFunctionsUrl:
    clean(raw.VITE_EDGE_FUNCTIONS_URL) ||
    (clean(raw.VITE_SUPABASE_URL) ? `${clean(raw.VITE_SUPABASE_URL)}/functions/v1` : ''),
} as const;

export const cloudConfigured = Boolean(env.supabaseUrl && env.supabaseAnonKey);
export const googleConfigured = Boolean(env.googleClientId && env.googleRedirectUri);
export const spotifyConfigured = Boolean(env.spotifyClientId);

/** Only set when an edge function is deployed to hold the client secret. */
export const googleTokenExchangeUrl = env.edgeFunctionsUrl
  ? `${env.edgeFunctionsUrl}/oauth-exchange`
  : null;

export function hasFeatureFlag(flag: string, extra: string[] = []): boolean {
  return env.featureFlags.includes(flag) || extra.includes(flag);
}

/** Human-readable configuration report, rendered in Settings. */
export interface ConfigStatus {
  key: string;
  label: string;
  configured: boolean;
  hint: string;
}

export function configurationStatus(): ConfigStatus[] {
  return [
    {
      key: 'supabase',
      label: 'Supabase (Auth & Cloud-Sync)',
      configured: cloudConfigured,
      hint: cloudConfigured
        ? 'Cloud-Sync ist verfügbar. Was synchronisiert wird, entscheidest du im Datenschutz-Center.'
        : 'Nicht konfiguriert — LifeOS läuft rein lokal. VITE_SUPABASE_URL und VITE_SUPABASE_ANON_KEY setzen, um Sync zu aktivieren.',
    },
    {
      key: 'google',
      label: 'Google Kalender (OAuth)',
      configured: googleConfigured,
      hint: googleConfigured
        ? 'OAuth-Client konfiguriert.'
        : 'Nicht konfiguriert — VITE_GOOGLE_CLIENT_ID in der Google Cloud Console erstellen und eintragen.',
    },
    {
      key: 'github',
      label: 'GitHub',
      configured: true,
      hint: 'Benötigt keine Konfiguration: Personal Access Token wird direkt in der App hinterlegt.',
    },
    {
      key: 'spotify',
      label: 'Spotify (OAuth)',
      configured: spotifyConfigured,
      hint: spotifyConfigured
        ? 'OAuth-Client konfiguriert. Spotify nutzt PKCE ohne Client Secret.'
        : 'Nicht konfiguriert — App im Spotify-Dashboard anlegen und VITE_SPOTIFY_CLIENT_ID eintragen.',
    },
    {
      key: 'token-connectors',
      label: 'Vercel, Supabase, Telegram, Discord, Steam',
      configured: true,
      hint: 'Benötigen keine Konfiguration: Token bzw. API-Key werden direkt in der App hinterlegt.',
    },
  ];
}
