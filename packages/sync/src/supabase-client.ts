import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Supabase access.
 *
 * Optional by design: with no URL and no key configured the whole app still
 * runs, purely locally. `isCloudConfigured()` is what every caller checks
 * before assuming a cloud exists.
 *
 * Only the *anon* (publishable) key is used in the client — it is public by
 * definition and safe to ship, because Row Level Security is what actually
 * protects the data. Service-role keys never appear outside Edge Functions.
 */

export interface CloudConfig {
  url: string;
  anonKey: string;
}

let client: SupabaseClient | null = null;
let config: CloudConfig | null = null;

export function configureCloud(next: CloudConfig | null): void {
  config = next && next.url && next.anonKey ? next : null;
  client = null;
}

export function isCloudConfigured(): boolean {
  return config !== null;
}

export function getCloudConfig(): CloudConfig | null {
  return config;
}

export class CloudNotConfiguredError extends Error {
  constructor() {
    super('Supabase ist nicht konfiguriert — LifeOS läuft im lokalen Modus');
    this.name = 'CloudNotConfiguredError';
  }
}

export function getSupabase(): SupabaseClient {
  if (!config) throw new CloudNotConfiguredError();
  if (!client) {
    client = createClient(config.url, config.anonKey, {
      auth: {
        // The session lives in the Supabase client's own storage, which is
        // scoped and refresh-aware. Connector credentials never go here.
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
      },
      global: {
        headers: { 'x-application-name': 'lifeos' },
      },
    });
  }
  return client;
}

export function tryGetSupabase(): SupabaseClient | null {
  return isCloudConfigured() ? getSupabase() : null;
}
