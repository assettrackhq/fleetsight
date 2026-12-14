// Zone groups: named sets of zones kept on the server, a zone in as many as it likes.

import {
  api,
  type NewZoneGroup,
  useLoad,
  type ZoneGroup,
  type ZoneGroupPatch,
  type ZoneGroups,
} from '@/api';

/** The install's zone groups by name, null while they load, and the writes that reload them. */
export function useZoneGroups() {
  const { data, error, reload } = useLoad<ZoneGroups>('/zone-groups');
  const then = async <T>(write: Promise<T>) => {
    const done = await write;
    reload();
    return done;
  };
  return {
    groups: data?.groups ?? null,
    error,
    reload,
    create: (body: NewZoneGroup) => then(api.post<ZoneGroup>('/zone-groups', body)),
    /** A rename, a new member list in place of the old one, or both. */
    update: (id: string, patch: ZoneGroupPatch) =>
      then(api.patch<ZoneGroup>(`/zone-groups/${id}`, patch)),
    remove: (id: string) => then(api.del<{ ok: true }>(`/zone-groups/${id}`)),
  };
}
