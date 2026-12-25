// Who was in a zone and for how long: a local-day filter, a name search and one page at a time.
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { readFailure } from '@/api/failure';
import { usePoll, useWatching } from '@/api/hooks';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { VISITS_OVERLAP_NOTE, visitDurationMs, visitIsOpen } from '@/domain/zones';
import { useDebounced } from '@/lib/debounced';
import { dateTime, dayChoices, dayOf, duration, time } from '@/lib/format';
import { GUTTER, SPACE } from '@/theme';
import { Busy, Button, Chips, Empty, Group, ListRow, Refusal, Row, Search } from '@/ui';
import { visitQuery } from './visits';

export function ZoneVisits({ zoneId }: { zoneId: string }) {
  const { readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const [day, setDay] = useState<string | null>(null);
  const [text, setText] = useState('');
  // The field stays immediate; only the settled needle asks the install, so a name is one request.
  const settled = useDebounced(text, LIMITS.searchPauseMs).trim();
  const filter = `${day ?? ''}|${settled}`;
  const [at, setAt] = useState({ filter, page: 1 });
  const page = at.filter === filter ? at.page : 1;
  const setPage = (next: number) => setAt({ filter, page: next });
  const days = dayChoices(LIMITS.historyDays, zone);
  const query = visitQuery({ page, pageSize: LIMITS.pageSize, day, zone, q: settled });
  const reading = usePoll('/v1/zones/{id}/visits', { params: { id: zoneId }, query });
  // The route id and the settled query together identify the answer. While page two or a changed
  // filter is pending or has failed, page one's rows are not that request's answer; only a later
  // read of the same key may keep showing its last-known list.
  const key = JSON.stringify({ id: zoneId, query });
  const committed = useRef<string | null>(null);
  if (!reading.pending && reading.data && !reading.error) committed.current = key;
  const data =
    reading.pending || (reading.error && committed.current !== key) ? null : reading.data;
  // An error held from the previous request is not this request's refusal.
  const failure =
    !reading.pending && reading.error ? readFailure(reading.error, reading.cause) : null;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const watching = useWatching();
  const hasOpen = data?.visits.some(visitIsOpen) ?? false;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!watching || !hasOpen) return;
    const timer = setInterval(() => setTick((count) => count + 1), LIMITS.openVisitTickMs);
    return () => clearInterval(timer);
  }, [watching, hasOpen]);
  const current = Date.now();

  return (
    <Group title="Visits" note={VISITS_OVERLAP_NOTE}>
      <View style={{ paddingHorizontal: GUTTER, paddingVertical: SPACE.sm, gap: SPACE.sm }}>
        <Search value={text} onChangeText={setText} placeholder="Search units" />
        <Chips label="Day" choices={days} chosen={day} onChoose={setDay} />
      </View>
      {failure ? <Refusal>{failure}</Refusal> : null}
      {reading.loading || reading.pending ? <Busy label="Asking the install for visits…" /> : null}
      {data && data.visits.length === 0 ? (
        <Empty>
          {day || text.trim() ? 'No visits match this filter.' : 'No visits recorded yet.'}
        </Empty>
      ) : null}
      {data?.visits.map((visit) => {
        const open = visitIsOpen(visit);
        const elapsed = duration(visitDurationMs(visit, current));
        const entered = dateTime(visit.enteredAt, zone);
        const left = visit.leftAt
          ? dayOf(new Date(visit.leftAt), zone) === dayOf(new Date(visit.enteredAt), zone)
            ? time(visit.leftAt, zone)
            : dateTime(visit.leftAt, zone)
          : 'Still inside';
        return (
          <ListRow
            key={`${visit.unitId}:${visit.enteredAt}`}
            title={visit.unitName}
            subtitle={`${entered} – ${left}`}
            value={open ? `${elapsed} so far` : elapsed}
            icon="car.fill"
            lines={2}
            chevron={false}
          />
        );
      })}
      {data && data.total > 0 ? (
        <View style={{ paddingHorizontal: GUTTER, paddingVertical: SPACE.sm, gap: SPACE.sm }}>
          <Row between>
            <Button
              label="Previous page"
              kind="tinted"
              disabled={page <= 1}
              onPress={() => setPage(Math.max(1, page - 1))}
            />
            <Button
              label="Next page"
              kind="tinted"
              disabled={page >= pages}
              onPress={() => setPage(page + 1)}
            />
          </Row>
          <ListRow
            title="Page"
            value={`${data.page} of ${pages} · ${data.total} ${data.total === 1 ? 'visit' : 'visits'}`}
            chevron={false}
          />
        </View>
      ) : null}
    </Group>
  );
}
