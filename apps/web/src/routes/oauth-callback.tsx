import { GlassPanel } from '@lifeos/ui';
import * as React from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useLifeOs } from '../lib/lifeos.js';

/**
 * OAuth redirect target.
 *
 * The PKCE verifier and the `state` were stored in sessionStorage when the
 * flow started; both are consumed exactly once here and removed immediately,
 * whatever the outcome. A mismatching `state` aborts before any code is
 * exchanged.
 */
export function OAuthCallbackRoute() {
  const { provider } = useParams<{ provider: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { connect } = useLifeOs();
  const [status, setStatus] = React.useState('Anmeldung wird abgeschlossen …');
  const handled = React.useRef(false);

  React.useEffect(() => {
    if (handled.current) return;
    handled.current = true;

    const connectorId = provider === 'google' ? 'google-calendar' : (provider ?? '');
    const storageKey = `lifeos:oauth:${connectorId}`;
    const stored = sessionStorage.getItem(storageKey);
    sessionStorage.removeItem(storageKey);

    const error = searchParams.get('error');
    const code = searchParams.get('code');
    const state = searchParams.get('state');

    if (error) {
      setStatus(`Anmeldung abgebrochen: ${error}`);
      return;
    }
    if (!code || !state || !stored) {
      setStatus('Ungültige Rückmeldung — bitte den Vorgang erneut starten.');
      return;
    }

    const parsed = JSON.parse(stored) as { state: string; verifier: string };
    if (parsed.state !== state) {
      setStatus('State stimmt nicht überein. Aus Sicherheitsgründen abgebrochen.');
      return;
    }

    void connect(connectorId, {
      kind: 'oauth-callback',
      code,
      state,
      verifier: parsed.verifier,
    })
      .then((result) => {
        if (result.kind === 'connected') {
          setStatus('Verbunden. Weiterleitung …');
          setTimeout(() => navigate('/integrations', { replace: true }), 900);
        } else {
          setStatus(result.kind === 'failed' ? result.message : 'Unerwartetes Ergebnis.');
        }
      })
      .catch((cause: unknown) => {
        setStatus(cause instanceof Error ? cause.message : String(cause));
      });
  }, [connect, navigate, provider, searchParams]);

  return (
    <div className="flex min-h-[60dvh] items-center justify-center">
      <GlassPanel className="max-w-md p-6 text-center">
        <h1 className="text-base font-semibold">OAuth-Rückmeldung</h1>
        <p className="mt-2 text-sm text-[var(--color-muted-foreground)]">{status}</p>
      </GlassPanel>
    </div>
  );
}
