// The wire types, one block per area: what the server sends and what a screen may read.
// Types only — nothing here runs, so a screen can import a shape without pulling the client.

export type * from './access.js';
export type * from './dashboards.js';
export type * from './drivers.js';
export type * from './events.js';
export type * from './fleet.js';
export type * from './media.js';
export type * from './reports.js';
export type * from './tacho.js';
