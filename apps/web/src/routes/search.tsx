import { FEATURE_FLAGS, type SearchEntity, type SearchResponse, type SearchResult } from '@lifeos/schemas';
import { describeSkippedSources, LocalEmbeddingProvider } from '@lifeos/core';
import { Badge, Button, EmptyState, GlassPanel, Input, PrivacyBadge, cn } from '@lifeos/ui';
import { ExternalLink, Search as SearchIcon, Sparkles } from 'lucide-react';
import * as React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { formatRelative, sourceLabel, splitHighlights } from '../lib/format.js';
import { useDebouncedValue } from '../lib/hooks.js';
import { useLifeOs } from '../lib/lifeos.js';

const ENTITY_LABELS: Partial<Record<SearchEntity, string>> = {
  document: 'Dokument',
  note: 'Notiz',
  task: 'Aufgabe',
  project: 'Projekt',
  event: 'Ereignis',
  'calendar-event': 'Termin',
  email: 'E-Mail',
  development: 'Entwicklung',
  media: 'Medien',
  game: 'Spiel',
  transaction: 'Transaktion',
  browser: 'Browser',
  memory: 'Erinnerung',
  goal: 'Ziel',
};

/**
 * Global search.
 *
 * Runs entirely against the local index. Sources that are not connected are
 * listed explicitly, so an empty result never has to be interpreted.
 */
export function SearchRoute() {
  const { search, searchVersion, connectorAccounts, platform, refreshSearch, settings } =
    useLifeOs();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [query, setQuery] = React.useState(searchParams.get('q') ?? '');
  const [entity, setEntity] = React.useState<SearchEntity | 'all'>('all');
  const debounced = useDebouncedValue(query, 150);

  const semanticEnabled = settings.featureFlags.includes(FEATURE_FLAGS.semanticSearch);
  const [vectorCount, setVectorCount] = React.useState(() => search.vectorStatus.size);
  const [buildingVectors, setBuildingVectors] = React.useState(false);
  const [hybrid, setHybrid] = React.useState<(SearchResponse & { mode: string }) | null>(null);
  const embedder = React.useMemo(() => new LocalEmbeddingProvider(), []);

  React.useEffect(() => {
    const next = new URLSearchParams(searchParams);
    if (debounced) next.set('q', debounced);
    else next.delete('q');
    setSearchParams(next, { replace: true });
    // Only re-sync the URL when the debounced query changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const connected = React.useMemo(
    () =>
      connectorAccounts
        .filter((account) => account.status === 'connected')
        .map((account) => account.connectorId),
    [connectorAccounts],
  );

  const keywordResponse = React.useMemo(() => {
    void searchVersion;
    if (!debounced.trim()) return null;
    return search.search({
      query: debounced,
      limit: 60,
      ...(entity === 'all' ? {} : { entities: [entity] }),
    });
  }, [debounced, entity, search, searchVersion]);

  /**
   * Hybrid pass.
   *
   * Runs only when the flag is on and vectors exist. The keyword result is
   * already on screen by then, so this refines rather than delays.
   */
  React.useEffect(() => {
    if (!semanticEnabled || vectorCount === 0 || !debounced.trim()) {
      setHybrid(null);
      return;
    }
    let cancelled = false;
    void search
      .searchHybrid(
        {
          query: debounced,
          limit: 60,
          ...(entity === 'all' ? {} : { entities: [entity] }),
        },
        embedder,
      )
      .then((result) => {
        if (!cancelled) setHybrid(result);
      })
      .catch(() => {
        if (!cancelled) setHybrid(null);
      });
    return () => {
      cancelled = true;
    };
  }, [debounced, embedder, entity, search, searchVersion, semanticEnabled, vectorCount]);

  const response = hybrid ?? keywordResponse;

  const skipped = React.useMemo(() => describeSkippedSources(connected), [connected]);

  const entityCounts = React.useMemo(() => {
    const counts = new Map<SearchEntity, number>();
    for (const result of response?.results ?? []) {
      counts.set(result.entity, (counts.get(result.entity) ?? 0) + 1);
    }
    return counts;
  }, [response]);

  const openResult = (result: SearchResult) => {
    const action = result.actions[0];
    if (!action) return;
    if (action.kind === 'navigate') navigate(action.target);
    else if (action.kind === 'open-external') void platform.openExternal(action.target);
    else if (action.kind === 'open-local-file') void platform.openPath(action.target);
  };

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Suche</h1>
          <p className="text-sm text-[var(--color-muted-foreground)]">
            Volltextsuche über alle lokal vorhandenen Daten — offline und ohne Serveranfrage.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setVectorCount(0);
              void refreshSearch();
            }}
          >
            Index neu aufbauen
          </Button>
          {semanticEnabled ? (
            <Button
              variant="outline"
              size="sm"
              disabled={buildingVectors}
              onClick={() => {
                setBuildingVectors(true);
                void search
                  .buildVectors(embedder)
                  .then(setVectorCount)
                  .finally(() => setBuildingVectors(false));
              }}
            >
              <Sparkles />
              {buildingVectors
                ? 'Vektoren werden berechnet …'
                : vectorCount > 0
                  ? `Vektoren neu berechnen (${vectorCount})`
                  : 'Ähnlichkeitssuche aktivieren'}
            </Button>
          ) : null}
        </div>
      </header>

      {semanticEnabled ? (
        <GlassPanel intensity="subtle" className="p-3 text-[11px]">
          <p className="font-medium">Ähnlichkeitssuche (lokal, kostenlos)</p>
          <p className="mt-0.5 text-[var(--color-muted-foreground)]">
            Die lokale Variante vergleicht Zeichen-N-Gramme. Sie findet Tippfehler, Beugungen und
            Komposita — „Ernährungsplan“ findet „Ernährung“ — aber sie versteht keine Bedeutung:
            „Auto“ findet nicht „Fahrzeug“. Dafür wäre ein kostenpflichtiger Embedding-Dienst nötig;
            LifeOS lädt dafür kein Modell herunter und sendet ohne deine Freigabe nichts.
            {vectorCount > 0
              ? ` Aktuell ${vectorCount} Objekte vektorisiert.`
              : ' Noch nicht aufgebaut — es wird rein nach Stichworten gesucht.'}
          </p>
        </GlassPanel>
      ) : null}

      <Input
        type="search"
        value={query}
        autoFocus
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Notizen, Aufgaben, Termine, Commits …"
        aria-label="Globale Suche"
        className="h-11 text-base"
      />

      {response ? (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={() => setEntity('all')}>
              <Badge tone={entity === 'all' ? 'primary' : 'outline'}>
                Alle <span className="opacity-60">{response.results.length}</span>
              </Badge>
            </button>
            {[...entityCounts.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([key, count]) => (
                <button key={key} type="button" onClick={() => setEntity(key)}>
                  <Badge tone={entity === key ? 'primary' : 'outline'}>
                    {ENTITY_LABELS[key] ?? key} <span className="opacity-60">{count}</span>
                  </Badge>
                </button>
              ))}
            <span className="ml-auto text-[11px] text-[var(--color-muted-foreground)]">
              {hybrid ? 'hybrid' : 'Stichwort'} · {response.tookMs} ms · {search.documentCount}{' '}
              indexierte Objekte
            </span>
          </div>

          {response.results.length === 0 ? (
            <GlassPanel className="p-4">
              <EmptyState
                icon={<SearchIcon className="size-5" />}
                title="Keine Treffer"
                description="Andere Begriffe versuchen — oder eine weitere Quelle verbinden."
              />
            </GlassPanel>
          ) : (
            <ul className="space-y-2">
              {response.results.map((result) => (
                <li key={result.id}>
                  <GlassPanel className="flex flex-col gap-1.5 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openResult(result)}
                        className="truncate text-sm font-medium hover:underline"
                      >
                        {result.title}
                      </button>
                      <Badge tone="outline">{ENTITY_LABELS[result.entity] ?? result.entity}</Badge>
                      <Badge tone="outline">{sourceLabel(result.source)}</Badge>
                      <PrivacyBadge scope={result.privacyScope} flags={result.privacyFlags} />
                      <span className="ml-auto text-[10px] text-[var(--color-muted-foreground)]">
                        {result.occurredAt ? formatRelative(result.occurredAt) : ''} · Relevanz{' '}
                        {result.score.toFixed(2)}
                      </span>
                    </div>

                    {result.snippet ? (
                      <p className="text-xs text-[var(--color-muted-foreground)]">
                        {splitHighlights(result.snippet, result.highlights).map((part, index) =>
                          part.highlighted ? (
                            <mark
                              key={index}
                              className="rounded bg-[var(--color-accent)] px-0.5 text-[var(--color-accent-foreground)]"
                            >
                              {part.text}
                            </mark>
                          ) : (
                            <React.Fragment key={index}>{part.text}</React.Fragment>
                          ),
                        )}
                      </p>
                    ) : null}

                    {result.path ? (
                      <p className="truncate font-mono text-[10px] text-[var(--color-muted-foreground)]">
                        {result.path}
                      </p>
                    ) : null}

                    <div className="flex flex-wrap gap-1.5">
                      {result.actions.map((action) => (
                        <Button
                          key={action.id}
                          variant="ghost"
                          size="sm"
                          className={cn('h-7 px-2 text-[11px]')}
                          onClick={() => {
                            if (action.kind === 'navigate') navigate(action.target);
                            else if (action.kind === 'open-external')
                              void platform.openExternal(action.target);
                            else if (action.kind === 'open-local-file')
                              void platform.openPath(action.target);
                          }}
                        >
                          {action.kind === 'open-external' ? <ExternalLink /> : null}
                          {action.label}
                        </Button>
                      ))}
                    </div>
                  </GlassPanel>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <GlassPanel className="p-4">
          <EmptyState
            icon={<SearchIcon className="size-5" />}
            title="Wonach suchst du?"
            description="Die Suche umfasst Notizen, lokale Dateien, Aufgaben, Projekte, Termine, Entwicklungsaktivität, Medien, Erinnerungen und Ereignisse."
          />
        </GlassPanel>
      )}

      {skipped.length > 0 ? (
        <GlassPanel intensity="subtle" className="p-3">
          <h2 className="mb-1 text-xs font-semibold">Nicht durchsucht</h2>
          <ul className="space-y-0.5 text-[11px] text-[var(--color-muted-foreground)]">
            {skipped.map((entry) => (
              <li key={entry.source}>
                {sourceLabel(entry.source)}: {entry.reason}
              </li>
            ))}
          </ul>
        </GlassPanel>
      ) : null}
    </div>
  );
}
