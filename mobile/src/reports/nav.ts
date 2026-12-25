// The screen destinations within the More stack. They move into the route registry when the shared
// More navigation slice lands; keeping the paths here until then avoids racing its owner.
import type { Href } from 'expo-router';

export const reportsHref: Href = { pathname: '/more/reports' };

export const reportHref = (id: string): Href => ({
  pathname: '/more/report/[id]',
  params: { id },
});
