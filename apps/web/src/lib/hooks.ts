import type { CollectionName, Collections, ListOptions } from '@lifeos/core';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import * as React from 'react';
import { useLifeOs } from './lifeos.js';

/**
 * Data access hooks.
 *
 * All reads go through TanStack Query against the *local* store, so the UI is
 * identical online and offline — there is no network in the read path at all.
 * Connectors write into the store; the store notifies the UI.
 */

export const collectionKey = (collection: CollectionName) => ['collection', collection] as const;

export function useCollection<K extends CollectionName>(
  collection: K,
  options: ListOptions<Collections[K]> = {},
  queryOptions: { enabled?: boolean } = {},
): UseQueryResult<Collections[K][]> {
  const { store, ready } = useLifeOs();
  // Predicates are closures and cannot be serialised into a query key; the
  // caller passes a stable `key` through options where a distinct cache entry
  // is needed. Here we key on the collection and refilter on render.
  const serialisable = {
    sort: options.sort ?? null,
    limit: options.limit ?? null,
    offset: options.offset ?? null,
  };

  return useQuery({
    queryKey: [...collectionKey(collection), serialisable],
    enabled: ready && (queryOptions.enabled ?? true),
    queryFn: () => store.list(collection, options),
    staleTime: 5_000,
  });
}

export function useRecord<K extends CollectionName>(
  collection: K,
  id: string | null,
): UseQueryResult<Collections[K] | null> {
  const { store, ready } = useLifeOs();
  return useQuery({
    queryKey: [...collectionKey(collection), 'record', id],
    enabled: ready && Boolean(id),
    queryFn: () => (id ? store.get(collection, id) : Promise.resolve(null)),
  });
}

export function useCollectionCount<K extends CollectionName>(
  collection: K,
  where?: (record: Collections[K]) => boolean,
): UseQueryResult<number> {
  const { store, ready } = useLifeOs();
  return useQuery({
    queryKey: [...collectionKey(collection), 'count'],
    enabled: ready,
    queryFn: () => store.count(collection, where),
  });
}

/** Invalidate one or more collections after a write. */
export function useInvalidate() {
  const queryClient = useQueryClient();
  return React.useCallback(
    (...collections: CollectionName[]) => {
      for (const collection of collections) {
        void queryClient.invalidateQueries({ queryKey: collectionKey(collection) });
      }
    },
    [queryClient],
  );
}

export function usePutRecord<K extends CollectionName>(collection: K) {
  const { store } = useLifeOs();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (record: Collections[K]) => store.put(collection, record),
    onSuccess: () => invalidate(collection),
  });
}

export function useDeleteRecord<K extends CollectionName>(collection: K) {
  const { store } = useLifeOs();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => store.delete(collection, id),
    onSuccess: () => invalidate(collection),
  });
}

/* -------------------------------------------------------------------------- */
/* Environment hooks                                                          */
/* -------------------------------------------------------------------------- */

export function useOnlineStatus(): boolean {
  const [online, setOnline] = React.useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  React.useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = React.useState(() =>
    typeof window === 'undefined' ? false : window.matchMedia(query).matches,
  );
  React.useEffect(() => {
    const media = window.matchMedia(query);
    const update = (event: MediaQueryListEvent) => setMatches(event.matches);
    setMatches(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

export const useIsMobile = () => useMediaQuery('(max-width: 767px)');

/** Global keyboard shortcut. Ignores keystrokes aimed at a text field. */
export function useHotkey(
  combo: { key: string; meta?: boolean; ctrl?: boolean; shift?: boolean },
  handler: () => void,
): void {
  React.useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable === true;

      const modifierOk =
        (combo.meta ? event.metaKey || event.ctrlKey : true) &&
        (combo.ctrl ? event.ctrlKey : true) &&
        (combo.shift ? event.shiftKey : !event.shiftKey);

      if (event.key.toLowerCase() !== combo.key.toLowerCase() || !modifierOk) return;
      if (typing && !(combo.meta || combo.ctrl)) return;
      event.preventDefault();
      handler();
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [combo.key, combo.meta, combo.ctrl, combo.shift, handler]);
}

export function useDebouncedValue<T>(value: T, delayMs = 200): T {
  const [debounced, setDebounced] = React.useState(value);
  React.useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
