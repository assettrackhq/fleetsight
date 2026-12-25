// Saved driver groups over the one typed API client. Writes send the last revision read; a conflict
// reaches the page rather than overwriting somebody else's rename or membership edit.
import {
  api,
  type DriverGroup,
  type DriverGroupPatch,
  type DriverGroups,
  type NewDriverGroup,
  useLoad,
} from '@/api';

export function useDriverGroups(enabled = true) {
  const { data, error, reload } = useLoad<DriverGroups>(enabled ? '/driver-groups' : null);
  const then = async <T>(write: Promise<T>) => {
    const done = await write;
    reload();
    return done;
  };
  return {
    groups: data?.groups ?? null,
    error,
    reload,
    create: (body: NewDriverGroup) => then(api.post<DriverGroup>('/driver-groups', body)),
    update: (id: string, body: DriverGroupPatch) =>
      then(api.patch<DriverGroup>(`/driver-groups/${encodeURIComponent(id)}`, body)),
    remove: (id: string, revision: number) =>
      then(api.del<DriverGroup>(`/driver-groups/${encodeURIComponent(id)}`, { revision })),
    restore: (id: string, revision: number) =>
      then(api.post<DriverGroup>(`/driver-groups/${encodeURIComponent(id)}/restore`, { revision })),
  };
}
