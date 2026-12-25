import { type RouteHref, to } from '@/navigation/routes';

export const reportsHref = to('reports');

export const reportHref = (id: string): RouteHref<'report'> => to('report', { id });
