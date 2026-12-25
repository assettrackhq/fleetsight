// One event read like a task: its attributes, then the sections the person chose: the footage with
// a chip per camera and the map, the sensors, and the comments and activity thread.
// Used by the full page and the map's pane.

export { Footage } from './footage';
export { TripPurpose } from './purpose';
export { SectionsMenu, useEventSections } from './sections';
export { EventActions, EventBody, EventTitle, hasFootage } from './view';
export {
  EVENT_REFRESH_MS,
  type EventClock,
  type FootageSource,
  useEventClock,
  useMessages,
} from './window';
