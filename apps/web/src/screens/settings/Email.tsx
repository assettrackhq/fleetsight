// Mail in one place: the groups of what each letter says on the left, the letter as a mail client
// draws it on the right. The server writes letters with the same function from the same settings,
// so the frame is the letter, and each edit is kept as it is made.

import {
  DEFAULT_LETTERS,
  LETTER_FIELDS,
  type LetterEvent,
  type Letters,
  letterBrand,
  typeName,
  writeLetter,
} from '@fleetsight/contract';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { can } from '@/access';
import { api, type Settings, useLoad, useSend } from '@/api';
import { Link2, Mail, Tag } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { RowSection, SwitchRow, TextRow, ValueRow } from '@/components/ui/setting-rows';
import { eventName } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';
import { type Flash, type Kind, LetterPreview, type Scheme } from './letters/Preview';
import { PREVIEW_MOST, samples } from './letters/samples';
import { serial } from './letters/serial';
import { TemplateField } from './letters/template';
import { useMe } from './Shell';

type Text = Exclude<keyof Letters, 'single' | 'digest' | 'sender' | 'names'>;
type Draft = Partial<Record<Text | 'senderName' | 'replyTo' | 'signature', string>>;

/// Which part of the letter each field changes, so the frame can light it.
const PART: Record<string, string> = {
  singleSubject: 'subject',
  digestSubject: 'subject',
  singleHeading: 'heading',
  digestHeading: 'heading',
  singleBody: 'body',
  digestBody: 'body',
  line: 'rows',
  more: 'rows',
  singleButton: 'button',
  digestButton: 'button',
  senderName: 'from',
  replyTo: 'from',
  signature: 'signature',
};

const SENDER = { senderName: 'name', replyTo: 'replyTo', signature: 'signature' } as const;

/// The letters block with one field set: a sender's field inside `sender`, a template at the top.
function ownKept(set: Letters, name: keyof Draft, value: string): Letters {
  if (name in SENDER)
    return { ...set, sender: { ...set.sender, [SENDER[name as keyof typeof SENDER]]: value } };
  return { ...set, [name]: value };
}

const addressOf = (from: string) => /<([^>]+)>/.exec(from)?.[1] ?? from;

export function EmailSettings() {
  const { data, error, reload } = useLoad<Settings>('/settings');
  if (!data) return error ? <Problem error={error} /> : <Skeleton className="h-64 w-full" />;
  return <Editor data={data} reload={reload} />;
}

function Editor({ data, reload }: { data: Settings; reload: () => void }) {
  const me = useMe();
  const mayWrite = can(me, 'settings.write');
  const { send, error } = useSend();
  const [kind, setKind] = useState<Kind>('single');
  const [scheme, setScheme] = useState<Scheme>('light');
  const [draft, setDraft] = useState<Draft>({});
  const [flash, setFlash] = useState<Flash | null>(null);

  // The newest block asked for; every edit builds on it, not on the last one the server answered.
  const [sent, setSent] = useState<Letters | null>(null);
  const latest = useRef<Letters>(data.letters);
  const stored = sent ?? data.letters;
  useEffect(() => {
    if (!sent) latest.current = data.letters;
  }, [data.letters, sent]);
  // What is typed and not yet kept is already in the letter, so the frame follows every keystroke.
  const set = useMemo<Letters>(
    () => ({
      ...stored,
      ...Object.fromEntries(Object.entries(draft).filter(([k]) => k in stored)),
      sender: {
        name: draft.senderName ?? stored.sender.name,
        replyTo: draft.replyTo ?? stored.sender.replyTo,
        signature: draft.signature ?? stored.sender.signature,
      },
    }),
    [stored, draft],
  );

  const fleet = data.fleetName || data.installName;
  const link = data.mail.link;
  const letter = useMemo(() => {
    const events: LetterEvent[] = samples(link);
    return writeLetter(
      set,
      fleet,
      kind === 'single' ? events.slice(0, 1) : events,
      PREVIEW_MOST,
      letterBrand({ installName: data.installName }),
      link ? `${link}/events` : '',
      { scheme, parts: true },
    );
  }, [set, data.installName, fleet, link, kind, scheme]);

  // The letters block is written whole, so two writes must not cross.
  const [queue] = useState(serial);

  async function keep(change: (was: Letters) => Letters, part: string) {
    const next = change(latest.current);
    latest.current = next;
    setSent(next);
    const kept = await queue(() =>
      send(() => api.put('/settings', { letters: next }), m.common_receipt_saved()),
    );
    if (kept === undefined) {
      // A later edit carries this one with it; the last refusal goes back to what is stored.
      if (latest.current === next) setSent(null);
      return false;
    }
    setFlash((was) => ({ part, n: (was?.n ?? 0) + 1 }));
    reload();
    return true;
  }

  function text(name: keyof Draft, value: string) {
    setDraft((was) => ({ ...was, [name]: value }));
  }

  function field(name: keyof Draft, label: string, rows?: number, blank?: boolean) {
    const fields =
      name in LETTER_FIELDS ? LETTER_FIELDS[name as Text & keyof typeof LETTER_FIELDS] : [];
    const value =
      name === 'senderName'
        ? data.letters.sender.name
        : name === 'replyTo'
          ? data.letters.sender.replyTo
          : name === 'signature'
            ? data.letters.sender.signature
            : data.letters[name as Text];
    return (
      <TemplateField
        key={name}
        label={label}
        value={value}
        fields={fields}
        {...(rows ? { rows } : {})}
        {...(blank ? { blank } : {})}
        disabled={!mayWrite}
        onDraft={(next) => text(name, next)}
        onKeep={(next) => {
          void keep((was) => ownKept(was, name, next), PART[name] ?? 'body').then((kept) => {
            if (!kept) return;
            // What was typed since stays.
            setDraft((was) => {
              if (was[name] !== next) return was;
              const { [name]: _, ...rest } = was;
              return rest;
            });
          });
        }}
      />
    );
  }

  function flip(which: Kind, patch: Partial<Letters['single']>) {
    void keep((was) => ({ ...was, [which]: { ...was[which], ...patch } }), 'button');
  }

  function rename(type: string, name: string) {
    const given = name.trim();
    void keep((was) => {
      const { [type]: _, ...rest } = was.names;
      // Typing the default name back is the same as clearing it, so nothing is stored for it.
      const own = given && given !== typeName(type);
      return { ...was, names: own ? { ...rest, [type]: given } : rest };
    }, 'rows');
  }

  const from =
    data.mail.configured && set.sender.name.trim()
      ? `${set.sender.name.trim()} <${addressOf(data.mail.from)}>`
      : data.mail.configured
        ? data.mail.from
        : m.settings_text_not_set_up();

  const group = (which: Kind, title: string, rows: ReactNode) => (
    // Focus anywhere in a group brings its letter into the frame.
    <div onFocusCapture={() => setKind(which)}>
      <RowSection title={title}>{rows}</RowSection>
    </div>
  );

  return (
    <>
      <Problem error={error} />
      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,620px)]">
        <div className="grid min-w-0 gap-3">
          <RowSection
            title={m.settings_panel_mail()}
            lead={
              <p className="px-4 pt-1 pb-2 text-label text-muted-foreground">
                {m.settings_text_mail_lead()}
              </p>
            }
          >
            <ValueRow
              icon={Mail}
              label={m.settings_field_sender()}
              value={data.mail.configured ? data.mail.from : m.settings_text_not_set_up()}
            />
            <ValueRow
              icon={Link2}
              label={m.settings_field_links_to()}
              value={link || m.settings_text_no_links()}
              {...(link ? { copy: link } : {})}
            />
          </RowSection>
          <RowSection title={m.settings_panel_letter_shared()}>
            {field('senderName', m.settings_field_sender_name(), undefined, true)}
            {field('replyTo', m.settings_field_reply_to(), undefined, true)}
            {field('signature', m.settings_field_signature(), 3, true)}
          </RowSection>
          {group(
            'single',
            m.settings_panel_letter_single(),
            <>
              <SwitchRow
                icon={Mail}
                label={m.settings_field_letter_enabled()}
                checked={stored.single.enabled}
                onChange={(enabled) => flip('single', { enabled })}
                disabled={!mayWrite}
              />
              {field('singleSubject', m.settings_field_letter_subject())}
              {field('singleHeading', m.settings_field_letter_heading())}
              {field('singleBody', m.settings_field_letter_body(), 3)}
              <SwitchRow
                icon={Link2}
                label={m.settings_field_letter_button_shown()}
                checked={stored.single.button}
                onChange={(button) => flip('single', { button })}
                disabled={!mayWrite}
              />
              {field('singleButton', m.settings_field_letter_button())}
            </>,
          )}
          {group(
            'digest',
            m.settings_panel_letter_digest(),
            <>
              <SwitchRow
                icon={Mail}
                label={m.settings_field_letter_enabled()}
                checked={stored.digest.enabled}
                onChange={(enabled) => flip('digest', { enabled })}
                disabled={!mayWrite}
              />
              {field('digestSubject', m.settings_field_letter_subject())}
              {field('digestHeading', m.settings_field_letter_heading())}
              {field('digestBody', m.settings_field_letter_body(), 3)}
              {field('line', m.settings_field_letter_line())}
              {field('more', m.settings_field_letter_more())}
              <SwitchRow
                icon={Link2}
                label={m.settings_field_letter_button_shown()}
                checked={stored.digest.button}
                onChange={(button) => flip('digest', { button })}
                disabled={!mayWrite}
              />
              {field('digestButton', m.settings_field_letter_button())}
            </>,
          )}
          <RowSection
            title={m.settings_panel_type_names()}
            lead={
              <p className="px-4 pt-1 pb-2 text-label text-muted-foreground">
                {m.settings_text_type_names_lead()}
              </p>
            }
          >
            {data.eventTypes.map((type) => (
              <TextRow
                key={type}
                icon={Tag}
                label={eventName(type)}
                value={stored.names[type] ?? typeName(type)}
                placeholder={typeName(type)}
                onChange={(name) => rename(type, name)}
                disabled={!mayWrite}
              />
            ))}
          </RowSection>
        </div>
        <div className="grid gap-2 xl:sticky xl:top-0">
          <LetterPreview
            kind={kind}
            onKind={setKind}
            scheme={scheme}
            onScheme={setScheme}
            html={letter.html}
            subject={letter.subject}
            from={from}
            replyTo={set.sender.replyTo.trim()}
            off={!set[kind].enabled}
            flash={flash}
          />
          {mayWrite && JSON.stringify(stored) !== JSON.stringify(DEFAULT_LETTERS) ? (
            <Button
              variant="ghost"
              size="sm"
              className="justify-self-end"
              onClick={() => {
                setDraft({});
                void keep(() => DEFAULT_LETTERS, 'body');
              }}
            >
              {m.settings_button_reset()}
            </Button>
          ) : null}
        </div>
      </div>
    </>
  );
}
