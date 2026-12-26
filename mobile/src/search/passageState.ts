// The draft and submitted answer use Expo's route state: there is no second Find store.
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { useLoad } from '@/api/hooks';
import type { Pass, Passes } from '@/api/schema';
import { useSession } from '@/api/session';
import {
  DEFAULT_DRAFT,
  type FindDraft,
  type FindQuestion,
  makeQuestion,
  type Place,
  parseCoordinates,
  passageQuery,
  RADIUS_INPUTS,
  RADIUS_MINUTES,
} from './passage';

interface SavedAnswer {
  key: string;
  passes: Passes;
}
interface SavedFind {
  draft: FindDraft;
  place: Place;
  selected: string[];
  question: FindQuestion | null;
  answer: SavedAnswer | null;
  scroll: number;
}

export function restorePassage(raw: string | undefined): SavedFind | null {
  try {
    const saved = JSON.parse(raw ?? '') as Partial<SavedFind>;
    const draft = saved.draft;
    const place = saved.place;
    if (
      !draft ||
      typeof draft.place !== 'string' ||
      draft.place.length > 200 ||
      typeof draft.coordinates !== 'string' ||
      draft.coordinates.length > 100 ||
      typeof draft.day !== 'string' ||
      typeof draft.hour !== 'string'
    )
      return null;
    if (
      !RADIUS_INPUTS.includes(Number(draft.radius) as (typeof RADIUS_INPUTS)[number]) ||
      !/^[0-9]{0,4}(?:-[0-9]{0,2}(?:-[0-9]{0,2})?)?$/.test(draft.day) ||
      // Restoration keeps the editable hour; makeQuestion checks its range on submission.
      !/^\d{0,2}$/.test(draft.hour)
    )
      return null;
    if (
      !Number.isInteger(draft.before) ||
      !Number.isInteger(draft.after) ||
      !RADIUS_MINUTES.includes(draft.before as (typeof RADIUS_MINUTES)[number]) ||
      !RADIUS_MINUTES.includes(draft.after as (typeof RADIUS_MINUTES)[number])
    )
      return null;
    if (
      !place ||
      typeof place.isTown !== 'boolean' ||
      (typeof place.lat !== 'number' && place.lat !== null) ||
      (typeof place.lon !== 'number' && place.lon !== null) ||
      (place.lat !== null &&
        (!Number.isFinite(place.lat) ||
          !Number.isFinite(place.lon) ||
          !parseCoordinates(`${place.lat}, ${place.lon}`)))
    )
      return null;
    if (
      !Array.isArray(saved.selected) ||
      saved.selected.length > 200 ||
      !saved.selected.every((id) => typeof id === 'string' && id.length <= 100)
    )
      return null;
    if (typeof saved.scroll !== 'number' || !Number.isFinite(saved.scroll) || saved.scroll < 0)
      return null;
    const validPass = (pass: Pass) =>
      typeof pass.vehicleId === 'string' &&
      !Number.isNaN(Date.parse(pass.at)) &&
      Number.isFinite(pass.metres) &&
      Number.isFinite(pass.position?.speed);
    if (
      saved.answer !== null &&
      (!saved.answer ||
        typeof saved.answer.key !== 'string' ||
        !Array.isArray(saved.answer.passes?.passes) ||
        !saved.answer.passes.passes.every(validPass))
    )
      return null;
    const question = saved.question;
    if (
      question !== null &&
      (!question ||
        typeof question.lat !== 'number' ||
        !Number.isFinite(question.lat) ||
        Math.abs(question.lat) > 90 ||
        typeof question.lon !== 'number' ||
        !Number.isFinite(question.lon) ||
        Math.abs(question.lon) > 180 ||
        typeof question.radiusM !== 'number' ||
        !Number.isFinite(question.radiusM) ||
        question.radiusM < 1 ||
        question.radiusM > 50_000 ||
        typeof question.from !== 'string' ||
        typeof question.to !== 'string' ||
        Number.isNaN(Date.parse(question.from)) ||
        Number.isNaN(Date.parse(question.to)) ||
        (question.units !== undefined &&
          (typeof question.units !== 'string' || question.units.length > 20_000)))
    )
      return null;
    // A held question belongs to the draft at search time. Later edits must not invalidate the answer.
    if (saved.answer && saved.answer.key === JSON.stringify(question))
      return snapshot(draft, place, saved.selected, question, saved.answer, saved.scroll);
    // A question submitted before a return already holds its exact reader-zone bounds, including
    // when the draft named that day's date implicitly. Resume it rather than rebuilding on the phone.
    return saved.answer
      ? null
      : snapshot(draft, place, saved.selected, question, null, saved.scroll);
  } catch {
    return null;
  }
}

const snapshot = (
  draft: FindDraft,
  place: Place,
  selected: string[],
  question: FindQuestion | null,
  answer: SavedAnswer | null,
  scroll: number,
): SavedFind => ({ draft, place, selected, question, answer, scroll });

export function usePassage(params: { unit?: string; state?: string } = {}) {
  const only = params.unit;
  const { readerTimezone, measurement } = useSession();
  const initial = useRef(restorePassage(params.state)).current;
  const heldAnswer =
    initial?.answer && initial.answer.key === JSON.stringify(initial.question)
      ? initial.answer
      : null;
  const [draft, setDraft] = useState<FindDraft>(() => initial?.draft ?? DEFAULT_DRAFT);
  const [place, setPlace] = useState<Place>(
    () => initial?.place ?? { isTown: true, lat: null, lon: null },
  );
  const [selected, setSelected] = useState<string[]>(
    () => initial?.selected ?? (only ? [only] : []),
  );
  const [question, setQuestion] = useState<FindQuestion | null>(initial?.question ?? null);
  const [answer, setAnswer] = useState<SavedAnswer | null>(heldAnswer);
  const [cancelled, setCancelled] = useState(false);
  const [townBusy, setTownBusy] = useState(false);
  const [townError, setTownError] = useState<string | null>(null);
  const [validation, setValidation] = useState<string | null>(null);
  // A held answer is not asked for again on a return. An explicit new question or retry is a read.
  const [reading, setReading] = useState(!heldAnswer && initial?.question !== null);
  const scroll = useRef(initial?.scroll ?? 0);
  const townRequest = useRef(0);
  const townController = useRef<AbortController | null>(null);
  const cancelTown = () => {
    ++townRequest.current;
    townController.current?.abort();
    setTownBusy(false);
  };
  useEffect(() => () => townController.current?.abort(), []);
  const input = passageQuery(question);
  const key = input ? JSON.stringify(question) : null;
  const read = useLoad('/v1/passes', {
    query: reading ? input?.query : undefined,
    skip: !reading || !input,
    resetOnKeyChange: true,
  });
  const received =
    reading && key && !read.loading && !read.pending && !read.error && read.data ? read.data : null;
  useEffect(() => {
    if (received && key) {
      setAnswer({ key, passes: received });
      // A passage answer remains the submitted evidence when this mounted screen regains focus.
      setReading(false);
    }
  }, [received, key]);
  const current = key && answer?.key === key ? answer.passes : null;
  const savedAnswer = key && answer?.key === key ? answer : null;
  const units = useLoad('/v1/vehicles');
  const allowed = useMemo(
    () => new Set(units.data?.vehicles.map(({ id }) => id) ?? []),
    [units.data],
  );
  useEffect(() => {
    const state = JSON.stringify(
      snapshot(draft, place, selected, question, savedAnswer, scroll.current),
    );
    if (state !== params.state) router.setParams({ state });
  }, [draft, place, selected, question, savedAnswer, params.state]);
  return {
    only,
    draft,
    place,
    selected,
    question,
    cancelled,
    read,
    units,
    current,
    townBusy,
    townError,
    validation,
    readerTimezone,
    measurement,
    scroll: scroll.current,
    canSubmit: !townBusy && selected.every((id) => allowed.has(id)),
    edit: <K extends keyof FindDraft>(name: K, value: FindDraft[K]) => {
      // Coordinates resolve the written town, not the left or right label of a previous pair.
      if (name === 'place') {
        cancelTown();
        setPlace({ isTown: true, lat: null, lon: null });
      }
      setDraft((old) => ({ ...old, [name]: value }));
      setTownError(null);
      setValidation(null);
    },
    choosePlace: (isTown: boolean) => {
      cancelTown();
      setPlace({ isTown, lat: null, lon: null });
      setTownError(null);
      setValidation(null);
    },
    locateTown: async () => {
      const name = draft.place.trim();
      if (!name) return setTownError('Enter a town first, or choose coordinates.');
      const request = ++townRequest.current;
      townController.current?.abort();
      const mine = new AbortController();
      townController.current = mine;
      setTownBusy(true);
      setTownError(null);
      try {
        const query = new URLSearchParams({ format: 'jsonv2', limit: '1', q: name });
        const response = await fetch(`https://nominatim.openstreetmap.org/search?${query}`, {
          headers: { Accept: 'application/json' },
          signal: mine.signal,
        });
        if (!response.ok) throw new Error('unavailable');
        const rows = (await response.json()) as { lat?: string; lon?: string }[];
        const hit = rows[0];
        const lat = Number(hit?.lat);
        const lon = Number(hit?.lon);
        if (
          !hit ||
          !Number.isFinite(lat) ||
          !Number.isFinite(lon) ||
          Math.abs(lat) > 90 ||
          Math.abs(lon) > 180
        ) {
          if (request === townRequest.current)
            setTownError('That town could not be found. Enter its coordinates instead.');
        } else if (request === townRequest.current && !mine.signal.aborted) {
          setPlace({ isTown: true, lat, lon });
          setValidation(null);
        }
      } catch {
        if (request === townRequest.current && !mine.signal.aborted)
          setTownError(
            'The town lookup is unavailable. Check the connection, or enter coordinates instead.',
          );
      } finally {
        if (request === townRequest.current) setTownBusy(false);
      }
    },
    setPlace: (next: Place) => {
      cancelTown();
      setPlace(next);
      if (!next.isTown)
        setDraft((old) => ({
          ...old,
          coordinates:
            next.lat === null || next.lon === null ? old.coordinates : `${next.lat}, ${next.lon}`,
        }));
      setTownError(null);
      setValidation(null);
    },
    submit: () => {
      const next = makeQuestion(draft, place, selected, readerTimezone ?? undefined);
      if (typeof next === 'string') return setValidation(next);
      const nextKey = JSON.stringify(next);
      if (answer?.key === nextKey && JSON.stringify(question) === nextKey) return;
      if (JSON.stringify(question) === nextKey && read.error) read.reload();
      setCancelled(false);
      setValidation(null);
      setAnswer(answer?.key === nextKey ? answer : null);
      setQuestion(next);
      setReading(true);
    },
    retry: () => {
      setReading(true);
      read.reload();
    },
    editQuestion: () => {
      cancelTown();
      setQuestion(null);
      setAnswer(null);
      setCancelled(true);
      setReading(false);
    },
    toggle: (id: string) => {
      if (only) return;
      setSelected((old) => (old.includes(id) ? old.filter((item) => item !== id) : [...old, id]));
    },
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scroll.current = Math.max(0, event.nativeEvent.contentOffset.y);
    },
    rememberScroll: () => {
      router.setParams({
        state: JSON.stringify(
          snapshot(draft, place, selected, question, savedAnswer, scroll.current),
        ),
      });
    },
  };
}
