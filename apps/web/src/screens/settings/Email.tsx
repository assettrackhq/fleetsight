// Mail in one place: what the letters share on the left, an alert's letter as a mail client draws it
// on the right. The server dresses letters with the same function from the same settings, so the
// frame is the letter, and each edit is kept as it is made. What an alert says is its own action's.

import type { Letters } from '@routly/contract';
import { dress, letterBrand, typeName } from '@routly/contract/plain';
import { useEffect, useMemo, useRef, useState } from 'react';
import { can } from '@/access';
import { api, type Settings, useLoad, useSend } from '@/api';
import { Link2, Mail, Tag } from '@/components/icons';
import { Skeleton } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { RowSection, TextRow, ValueRow } from '@/components/ui/setting-rows';
import { eventName } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';
import { type Flash, LetterPreview, type Scheme } from './letters/Preview';
import { serial } from './letters/serial';
import { TemplateField } from './letters/template';
import { SectionHead } from './SectionHead';
import { useMe } from './Shell';

type Draft = Partial<Record<'singleButton' | 'senderName' | 'replyTo' | 'signature', string>>;

/// Which part of the letter each field changes, so the frame can light it.
const PART: Record<keyof Draft, string> = {
  singleButton: 'button',
  senderName: 'from',
  replyTo: 'from',
  signature: 'signature',
};

// The width the letter is written for, so the preview shows it as mail clients will.
const PREVIEW_COLUMN =
  'grid-cols-[minmax(0,1fr)] @min-[64rem]:grid-cols-[minmax(0,1fr)_minmax(0,620px)]';
const SENDER = { senderName: 'name', replyTo: 'replyTo', signature: 'signature' } as const;

/// The letters block with one field set: a sender's field inside `sender`, the button at the top.
function ownKept(set: Letters, name: keyof Draft, value: string): Letters {
  if (name in SENDER)
    return { ...set, sender: { ...set.sender, [SENDER[name as keyof typeof SENDER]]: value } };
  return { ...set, [name]: value };
}

const addressOf = (from: string) => /<([^>]+)>/.exec(from)?.[1] ?? from;

export function EmailSettings() {
  const { data, error, reload } = useLoad<Settings>('/settings');
  return (
    <div className="grid gap-4">
      <SectionHead />
      {data ? (
        <Editor data={data} reload={reload} />
      ) : error ? (
        <Problem error={error} />
      ) : (
        <Skeleton className="h-64 w-full" />
      )}
    </div>
  );
}

function Editor({ data, reload }: { data: Settings; reload: () => void }) {
  const me = useMe();
  const mayWrite = can(me, 'settings.write');
  const { send, error } = useSend();
  // The event the sample letter is about: the type renamed last, so its new name is in the frame.
  const [type, setType] = useState('phone_use');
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
      singleButton: draft.singleButton ?? stored.singleButton,
      sender: {
        name: draft.senderName ?? stored.sender.name,
        replyTo: draft.replyTo ?? stored.sender.replyTo,
        signature: draft.signature ?? stored.sender.signature,
      },
    }),
    [stored, draft],
  );

  const link = data.mail.link;
  const letter = useMemo(() => {
    const subject = m.settings_text_sample_letter_subject({
      type: typeName(type, set.names),
      unit: m.settings_text_sample_unit(),
    });
    const label = set.singleButton.trim();
    return dress(
      {
        subject,
        heading: subject,
        blocks: [{ text: m.settings_text_sample_letter_body() }],
        button: link && label ? { label, url: `${link}/events` } : null,
      },
      set.sender,
      letterBrand({ installName: data.installName }),
      { scheme, parts: true },
    );
  }, [set, type, data.installName, link, scheme]);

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
    const value =
      name === 'senderName'
        ? data.letters.sender.name
        : name === 'replyTo'
          ? data.letters.sender.replyTo
          : name === 'signature'
            ? data.letters.sender.signature
            : data.letters.singleButton;
    return (
      <TemplateField
        key={name}
        label={label}
        value={value}
        {...(rows ? { rows } : {})}
        {...(blank ? { blank } : {})}
        disabled={!mayWrite}
        onDraft={(next) => text(name, next)}
        onKeep={(next) => {
          void keep((was) => ownKept(was, name, next), PART[name]).then((kept) => {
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

  function rename(type: string, name: string) {
    const given = name.trim();
    setType(type);
    void keep((was) => {
      const { [type]: _, ...rest } = was.names;
      // Typing the default name back is the same as clearing it, so nothing is stored for it.
      const own = given && given !== typeName(type);
      return { ...was, names: own ? { ...rest, [type]: given } : rest };
    }, 'heading');
  }

  const from =
    data.mail.configured && set.sender.name.trim()
      ? `${set.sender.name.trim()} <${addressOf(data.mail.from)}>`
      : data.mail.configured
        ? data.mail.from
        : m.settings_text_not_set_up();

  return (
    <>
      <Problem error={error} />
      <div className={`grid items-start gap-y-8 gap-x-6 ${PREVIEW_COLUMN}`}>
        <div className="grid grid-cols-[minmax(0,1fr)] min-w-0 gap-8">
          <RowSection title={m.settings_panel_mail()}>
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
          <RowSection title={m.settings_panel_letter_alert()}>
            {field('singleButton', m.settings_field_letter_button())}
          </RowSection>
          <RowSection title={m.settings_panel_type_names()}>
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
        <div className="grid gap-2 @min-[64rem]:sticky @min-[64rem]:top-0">
          <LetterPreview
            scheme={scheme}
            onScheme={setScheme}
            html={letter.html}
            subject={letter.subject}
            from={from}
            replyTo={set.sender.replyTo.trim()}
            flash={flash}
          />
        </div>
      </div>
    </>
  );
}
