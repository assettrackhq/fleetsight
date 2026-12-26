import { type RouteHref, to } from '@/navigation/routes';

export const dashboardsHref = to('dashboards');

export const dashboardHref = (id: string): RouteHref<'dashboard'> => to('dashboard', { id });
