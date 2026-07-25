/**
 * @lifeos/schemas — the shared contract layer.
 *
 * Every other package depends on this one and nothing here depends on
 * anything but Zod. Runtime validation and static types come from the same
 * definition, so a connector cannot quietly hand the store a shape the UI
 * does not understand.
 */
export * from './common.js';
export * from './event.js';
export * from './metric.js';
export * from './document.js';
export * from './productivity.js';
export * from './communication.js';
export * from './activity.js';
export * from './memory.js';
export * from './connector.js';
export * from './sync.js';
export * from './agent.js';
export * from './automation.js';
export * from './search.js';
export * from './settings.js';
