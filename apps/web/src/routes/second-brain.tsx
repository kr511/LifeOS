import { Badge, Button, EmptyState, GlassPanel, Input, PrivacyBadge } from '@lifeos/ui';
import { FileText, FolderOpen, Link2, RefreshCw, Sparkles } from 'lucide-react';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';
import { formatBytes, formatRelative, sourceLabel } from '../lib/format.js';
import { useCollection } from '../lib/hooks.js';
import { useLifeOs } from '../lib/lifeos.js';

/**
 * Second Brain.
 *
 * The Obsidian vault plus indexed local files. Content stays on disk — this
 * view works from the index (title, path, tags, links, excerpt), which is why
 * it stays fast on a large vault and why nothing here can leak a file body.
 */
export function SecondBrainRoute() {
  const { connectorAccounts, isDesktop, platform, pull, connect } = useLifeOs();
  const [searchParams, setSearchParams] = useSearchParams();
  const documents = useCollection('documents', {
    sort: { key: 'modifiedAt', direction: 'desc' },
    limit: 2000,
  });
  const [filter, setFilter] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);

  const selectedId = searchParams.get('doc');
  const all = React.useMemo(() => documents.data ?? [], [documents.data]);

  const vaultAccount = connectorAccounts.find((account) => account.connectorId === 'obsidian');
  const filesAccount = connectorAccounts.find((account) => account.connectorId === 'local-files');

  const tags = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const document of all) {
      for (const tag of document.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24);
  }, [all]);

  const filtered = React.useMemo(() => {
    const needle = filter.trim().toLocaleLowerCase();
    if (!needle) return all;
    return all.filter(
      (document) =>
        document.title.toLocaleLowerCase().includes(needle) ||
        document.path.toLocaleLowerCase().includes(needle) ||
        document.tags.some((tag) => tag.toLocaleLowerCase().includes(needle)),
    );
  }, [all, filter]);

  const selected = React.useMemo(
    () => all.find((document) => document.id === selectedId) ?? null,
    [all, selectedId],
  );

  const chooseVault = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const path = await platform.pickDirectory('Obsidian-Vault auswählen');
      if (!path) return;
      const result = await connect('obsidian', { kind: 'directory', path });
      if (result.kind !== 'connected') {
        setMessage(result.kind === 'failed' ? result.message : 'Unerwartetes Ergebnis');
        return;
      }
      const pulls = await pull('obsidian');
      setMessage(`Vault indexiert: ${pulls[0]?.itemsRead ?? 0} Dateien.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const reindex = async (connectorId: 'obsidian' | 'local-files') => {
    setBusy(true);
    setMessage(null);
    try {
      const results = await pull(connectorId);
      const first = results[0];
      setMessage(
        `${sourceLabel(connectorId)}: ${first?.itemsRead ?? 0} Dateien · ${first?.created ?? 0} neu · ${first?.updated ?? 0} geändert`,
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Second Brain</h1>
          <p className="text-sm text-[var(--color-muted-foreground)]">
            {all.length} indexierte Dateien — Inhalte bleiben auf diesem Gerät.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isDesktop ? (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void chooseVault()}
                disabled={busy}
              >
                <FolderOpen />
                {vaultAccount ? 'Anderen Vault wählen' : 'Vault auswählen'}
              </Button>
              {vaultAccount ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void reindex('obsidian')}
                  disabled={busy}
                >
                  <RefreshCw />
                  Neu indexieren
                </Button>
              ) : null}
              {filesAccount ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void reindex('local-files')}
                  disabled={busy}
                >
                  <RefreshCw />
                  Dateien neu scannen
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      </header>

      {!isDesktop ? (
        <GlassPanel className="p-4 text-sm">
          <p className="font-medium">Vault-Zugriff nur in der Desktop-App</p>
          <p className="mt-1 text-[var(--color-muted-foreground)]">
            Die Web-App kann nicht auf dein Dateisystem zugreifen. Öffne LifeOS als Desktop-App, um
            einen Obsidian-Vault auszuwählen und zu indexieren. Bereits indexierte und für die Cloud
            freigegebene Metadaten erscheinen hier trotzdem.
          </p>
        </GlassPanel>
      ) : null}

      {message ? (
        <GlassPanel intensity="subtle" className="p-3 text-xs" role="status">
          {message}
        </GlassPanel>
      ) : null}

      {tags.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {tags.map(([tag, count]) => (
            <button key={tag} type="button" onClick={() => setFilter(tag)}>
              <Badge tone={filter === tag ? 'primary' : 'outline'}>
                #{tag} <span className="opacity-60">{count}</span>
              </Badge>
            </button>
          ))}
        </div>
      ) : null}

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="space-y-2">
          <Input
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Notizen filtern …"
            aria-label="Notizen filtern"
          />

          {filtered.length === 0 ? (
            <GlassPanel className="p-4">
              <EmptyState
                icon={<Sparkles className="size-5" />}
                title={all.length === 0 ? 'Noch nichts indexiert' : 'Keine Treffer'}
                description={
                  all.length === 0
                    ? 'Wähle in der Desktop-App einen Obsidian-Vault aus oder lade Demo-Daten.'
                    : 'Andere Suchbegriffe versuchen.'
                }
              />
            </GlassPanel>
          ) : (
            <ul className="max-h-[70dvh] space-y-1.5 overflow-y-auto pr-1">
              {filtered.slice(0, 200).map((document) => (
                <li key={document.id}>
                  <button
                    type="button"
                    onClick={() => {
                      const next = new URLSearchParams(searchParams);
                      next.set('doc', document.id);
                      setSearchParams(next, { replace: true });
                    }}
                    className="w-full text-left"
                  >
                    <GlassPanel
                      intensity="subtle"
                      className={`p-2.5 transition-colors ${
                        selectedId === document.id ? 'border-[var(--color-primary)]' : ''
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <FileText className="size-3.5 shrink-0 text-[var(--color-muted-foreground)]" />
                        <span className="truncate text-sm font-medium">{document.title}</span>
                        <PrivacyBadge scope={document.privacyScope} showLabel={false} />
                      </div>
                      <p className="truncate text-[10px] text-[var(--color-muted-foreground)]">
                        {document.path} · {formatRelative(document.modifiedAt)}
                      </p>
                    </GlassPanel>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          {selected ? (
            <GlassPanel className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold">{selected.title}</h2>
                  <p className="text-[11px] text-[var(--color-muted-foreground)]">
                    {selected.path}
                  </p>
                </div>
                <PrivacyBadge scope={selected.privacyScope} />
              </div>

              <dl className="grid grid-cols-2 gap-2 text-[11px] text-[var(--color-muted-foreground)]">
                <div>
                  <dt className="font-medium text-[var(--color-foreground)]">Quelle</dt>
                  <dd>{sourceLabel(selected.source)}</dd>
                </div>
                <div>
                  <dt className="font-medium text-[var(--color-foreground)]">Geändert</dt>
                  <dd>{formatRelative(selected.modifiedAt)}</dd>
                </div>
                <div>
                  <dt className="font-medium text-[var(--color-foreground)]">Größe</dt>
                  <dd>{formatBytes(selected.sizeBytes)}</dd>
                </div>
                <div>
                  <dt className="font-medium text-[var(--color-foreground)]">Wörter</dt>
                  <dd>{selected.wordCount ?? '—'}</dd>
                </div>
              </dl>

              {selected.tags.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {selected.tags.map((tag) => (
                    <Badge key={tag} tone="outline">
                      #{tag}
                    </Badge>
                  ))}
                </div>
              ) : null}

              {selected.excerpt ? (
                <div>
                  <h3 className="mb-1 text-xs font-semibold">Auszug</h3>
                  <p className="rounded-xl bg-[var(--color-muted)] p-3 text-xs leading-relaxed">
                    {selected.excerpt}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-[var(--color-muted-foreground)]">
                  Kein Textauszug — Binärdatei oder nur Metadaten erfasst.
                </p>
              )}

              {selected.outgoingLinks.length > 0 ? (
                <div>
                  <h3 className="mb-1 flex items-center gap-1 text-xs font-semibold">
                    <Link2 className="size-3" /> Ausgehende Links ({selected.outgoingLinks.length})
                  </h3>
                  <ul className="flex flex-wrap gap-1">
                    {selected.outgoingLinks.slice(0, 20).map((link, index) => (
                      <li key={`${link.target}-${index}`}>
                        <Badge tone="outline">
                          {link.embed ? '!' : ''}
                          {link.target}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {selected.backlinks.length > 0 ? (
                <div>
                  <h3 className="mb-1 text-xs font-semibold">
                    Backlinks ({selected.backlinks.length})
                  </h3>
                  <ul className="space-y-0.5 text-[11px] text-[var(--color-muted-foreground)]">
                    {selected.backlinks.slice(0, 20).map((path) => (
                      <li key={path} className="truncate">
                        {path}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {selected.attachments.length > 0 ? (
                <div>
                  <h3 className="mb-1 text-xs font-semibold">
                    Anhänge ({selected.attachments.length})
                  </h3>
                  <p className="text-[11px] text-[var(--color-muted-foreground)]">
                    {selected.attachments.slice(0, 10).join(', ')}
                  </p>
                  <p className="mt-1 text-[10px] text-[var(--color-muted-foreground)]">
                    Binärdateien werden nur als Metadaten erfasst und niemals übertragen.
                  </p>
                </div>
              ) : null}

              {selected.absolutePath && isDesktop ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void platform.openPath(selected.absolutePath as string)}
                >
                  In Obsidian / Standardprogramm öffnen
                </Button>
              ) : null}
            </GlassPanel>
          ) : (
            <GlassPanel className="p-4">
              <EmptyState
                icon={<FileText className="size-5" />}
                title="Keine Notiz ausgewählt"
                description="Wähle links eine Datei, um Metadaten, Links und Backlinks zu sehen."
              />
            </GlassPanel>
          )}
        </div>
      </div>
    </div>
  );
}
