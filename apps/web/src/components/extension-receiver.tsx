import { Badge, Button, GlassPanel, Input, StatusDot } from '@lifeos/ui';
import { Copy, Download, Play, Square } from 'lucide-react';
import * as React from 'react';
import { copyToClipboard, extensionReceiver, type ReceiverStatus } from '../lib/platform.js';
import { useInvalidate } from '../lib/hooks.js';
import { useLifeOs } from '../lib/lifeos.js';

/**
 * Loopback receiver for the browser extension.
 *
 * The extension has no server to talk to, so the desktop app opens a listener
 * on 127.0.0.1 and hands out a pairing token. Three things must all hold before
 * a capture is accepted: the request carries the token, its `Origin` is a
 * browser extension, and it arrived on the loopback interface. The token is
 * shown here once so it can be copied into the extension's options page.
 */
export function ExtensionReceiverPanel() {
  const { isDesktop, push, refreshSearch } = useLifeOs();
  const invalidate = useInvalidate();

  const [status, setStatus] = React.useState<ReceiverStatus | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [revealed, setRevealed] = React.useState(false);

  const refresh = React.useCallback(async () => {
    if (!isDesktop) return;
    try {
      setStatus(await extensionReceiver.status());
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }, [isDesktop]);

  const drain = React.useCallback(
    async (silent: boolean) => {
      const captures = await extensionReceiver.takeCaptures();
      if (captures.length === 0) {
        if (!silent) setMessage('Nichts in der Warteschlange.');
        return 0;
      }
      const result = await push('browser-extension', {
        type: 'ingest',
        payload: { captures },
      });
      invalidate('browser');
      await refreshSearch();
      if (!silent) setMessage(result.message ?? `${captures.length} Erfassung(en) übernommen.`);
      return captures.length;
    },
    [invalidate, push, refreshSearch],
  );

  // Poll while the receiver runs: captures arrive from outside the app, so
  // nothing else would ever tell the UI that something is waiting.
  React.useEffect(() => {
    if (!isDesktop) return;
    void refresh();
    const timer = setInterval(() => {
      void (async () => {
        await refresh();
        try {
          await drain(true);
        } catch {
          // A failed drain leaves the queue in place; the next tick retries.
        }
      })();
    }, 15_000);
    return () => clearInterval(timer);
  }, [drain, isDesktop, refresh]);

  if (!isDesktop) {
    return (
      <p className="rounded-lg bg-[var(--color-muted)] p-2 text-[11px] text-[var(--color-muted-foreground)]">
        Der Empfänger öffnet einen Port auf 127.0.0.1 und läuft deshalb nur in der Desktop-App. Im
        Browser-Tab ist das technisch nicht möglich.
      </p>
    );
  }

  const running = status?.running ?? false;

  return (
    <GlassPanel intensity="subtle" className="space-y-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold">
          <StatusDot tone={running ? 'success' : 'neutral'} />
          Empfänger
        </h3>
        <Badge tone="outline">127.0.0.1:{status?.port ?? 41789}</Badge>
        {status && status.pending > 0 ? (
          <Badge tone="primary">{status.pending} wartend</Badge>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          variant={running ? 'ghost' : 'primary'}
          size="sm"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setMessage(null);
            void (async () => {
              try {
                if (running) {
                  await extensionReceiver.stop();
                  setMessage('Empfänger gestoppt. Es werden keine Daten mehr angenommen.');
                } else {
                  const next = await extensionReceiver.start();
                  setMessage(`Empfänger läuft auf 127.0.0.1:${next.port}.`);
                }
                await refresh();
              } catch (error) {
                setMessage(error instanceof Error ? error.message : String(error));
              } finally {
                setBusy(false);
              }
            })();
          }}
        >
          {running ? <Square /> : <Play />}
          {running ? 'Stoppen' : 'Starten'}
        </Button>

        <Button
          variant="outline"
          size="sm"
          disabled={busy || !running}
          onClick={() => {
            setBusy(true);
            void drain(false)
              .catch((error: unknown) =>
                setMessage(error instanceof Error ? error.message : String(error)),
              )
              .finally(() => setBusy(false));
          }}
        >
          <Download />
          Warteschlange übernehmen
        </Button>
      </div>

      {status?.token ? (
        <div className="space-y-1">
          <label
            className="text-[11px] font-medium"
            htmlFor="receiver-token"
          >
            Kopplungstoken — in den Optionen der Erweiterung eintragen
          </label>
          <div className="flex gap-1.5">
            <Input
              id="receiver-token"
              readOnly
              type={revealed ? 'text' : 'password'}
              value={status.token}
              className="font-mono text-[11px]"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setRevealed((value) => !value)}
              aria-label={revealed ? 'Token verbergen' : 'Token anzeigen'}
            >
              {revealed ? 'Verbergen' : 'Anzeigen'}
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Token kopieren"
              onClick={() => {
                void copyToClipboard(status.token as string).then((ok) =>
                  setMessage(ok ? 'Token kopiert.' : 'Kopieren wurde vom System blockiert.'),
                );
              }}
            >
              <Copy />
            </Button>
          </div>
          <p className="text-[10px] text-[var(--color-muted-foreground)]">
            Ohne diesen Token nimmt der Empfänger nichts an. Er bleibt auf diesem Gerät und wird
            nicht synchronisiert.
          </p>
        </div>
      ) : null}

      {message ? (
        <p className="rounded-lg bg-[var(--color-muted)] p-2 text-[11px]" role="status">
          {message}
        </p>
      ) : null}
    </GlassPanel>
  );
}
