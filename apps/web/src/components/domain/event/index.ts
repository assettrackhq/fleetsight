// One event read like a task: its attributes, then the sections the person chose: the footage with
// a chip per camera and the map, the sensors, the unit's events around it, comments and activity.
// Used by the full page and the map's pane.

export { EventFootage, Footage } from './footage';
export { TripPurpose } from './purpose';
export { SectionsMenu, useEventSections } from './sections';
export { CardTabs } from './tabs';
export { EventActions, EventBody, EventTitle } from './view';
export {
  EVENT_REFRESH_MS,
  type EventClock,
  eventWindow,
  type FootageSource,
  footageOf,
  useEventClock,
  useMessages,
} from './window';
