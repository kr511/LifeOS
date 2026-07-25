/**
 * @lifeos/core — domain logic and local storage.
 *
 * Contains no UI, no connector implementations and no network calls. Anything
 * in here must run identically in the browser, in the Tauri webview and in
 * Node (so it can be unit-tested without a DOM).
 */
export * from './util/hash.js';
export * from './util/id.js';
export * from './util/time.js';

export * from './privacy.js';

export * from './storage/types.js';
export * from './storage/memory-store.js';
export * from './storage/indexeddb-store.js';
export * from './storage/repository.js';

export * from './search/tokenizer.js';
export * from './search/fulltext.js';
export * from './search/semantic.js';
export * from './search/global-search.js';

export * from './domain/tasks.js';
export * from './domain/timeline.js';
export * from './domain/metrics.js';
export * from './domain/calendar.js';
export * from './domain/dashboard.js';
export * from './domain/summary.js';
export * from './domain/projection.js';
export * from './domain/reports.js';

export * from './platform/bridge.js';

export * from './demo/demo-data.js';
