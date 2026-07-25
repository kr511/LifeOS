/**
 * @lifeos/ui — presentation only.
 *
 * This package must never import a connector, a store or a network client.
 * Components take data and callbacks; the app decides where either comes
 * from. That boundary is what keeps the UI testable and the dependency graph
 * acyclic.
 */
export * from './lib/cn.js';
export * from './components/primitives.js';
export * from './components/privacy.js';
export * from './components/overlays.js';
