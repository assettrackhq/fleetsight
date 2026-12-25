// A driver's identifiers: current and ended, with manual additions and the route that ends one.
import { useState } from 'react';
import { useSend } from '@/api/hooks';
import type { DriverIdent } from '@/api/schema';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { dateTime } from '@/lib/format';
import { useUnsavedChanges } from '@/navigation/unsaved';
import { Button, Empty, Group, Inset, ListRow, Refusal, RowField, Segments } from '@/ui';
import { identBody, identDirty, identDraft } from './drafts';
import { IDENT_KIND_CHOICES, IDENT_KINDS } from './labels';

export function DriverIdentifiers({
  driverId,
  idents,
  canWrite,
  onIdents,
}: {
  driverId: string;
  idents: DriverIdent[];
  canWrite: boolean;
  onIdents: (idents: DriverIdent[]) => void;
}) {
  const { readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const add = useSend('post', '/v1/drivers/{id}/idents');
  const end = useSend('post', '/v1/drivers/{id}/idents/{identId}/end');
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState(identDraft);
  const [localError, setLocalError] = useState<string | null>(null);
  const dirty = adding && identDirty(draft);
  const leave = useUnsavedChanges(dirty);

  const start = () => {
    setDraft(identDraft());
    setLocalError(null);
    setAdding(true);
  };

  const cancel = () => leave(() => setAdding(false));

  const save = async () => {
    const parsed = identBody(draft);
    if (!parsed.body) {
      setLocalError(parsed.error);
      return;
    }
    setLocalError(null);
    const answer = await add.send({ params: { id: driverId }, body: parsed.body });
    if (answer === null) return feel.refused();
    feel.done();
    setAdding(false);
    setDraft(identDraft());
    onIdents([answer, ...idents]);
  };

  const endIdent = async (ident: DriverIdent) => {
    const answer = await end.send({ params: { id: driverId, identId: ident.id } });
    if (answer === null) return feel.refused();
    feel.done();
    onIdents(idents.map((row) => (row.id === answer.id ? answer : row)));
  };

  return (
    <>
      <Group title="Identifiers">
        {idents.length ? (
          idents.map((ident) => (
            <ListRow
              key={ident.id}
              title={IDENT_KINDS[ident.kind]}
              value={ident.value}
              subtitle={[
                ident.issuingState ? `Issued ${ident.issuingState}` : null,
                ident.expiresOn ? `Expires ${ident.expiresOn}` : null,
                ident.validTo
                  ? `Ended ${dateTime(ident.validTo, zone)}`
                  : `Current since ${dateTime(ident.validFrom, zone)}`,
              ]
                .filter(Boolean)
                .join(' · ')}
              chevron={false}
              lines={2}
              trailing={
                canWrite && ident.validTo === null ? (
                  <Button
                    label="End"
                    kind="plain"
                    busy={end.busy}
                    onPress={() => void endIdent(ident)}
                  />
                ) : undefined
              }
            />
          ))
        ) : (
          <Empty icon="person.crop.circle">No identifiers are recorded for this driver.</Empty>
        )}
      </Group>
      <Refusal inset>{localError ?? add.error ?? end.error}</Refusal>
      {canWrite && !adding ? (
        <Inset>
          <Button label="Add identifier" kind="tinted" onPress={start} />
        </Inset>
      ) : null}
      {adding ? (
        <>
          <Group title="New identifier">
            <ListRow title="Kind" chevron={false} />
            <Inset gap={8}>
              <Segments
                choices={IDENT_KIND_CHOICES}
                chosen={draft.kind}
                onChoose={(kind) => setDraft((held) => ({ ...held, kind }))}
                label="Identifier kind"
              />
            </Inset>
            <RowField
              label="Value"
              value={draft.value}
              onChangeText={(value) => setDraft((held) => ({ ...held, value }))}
              autoCapitalize="characters"
            />
            {draft.kind === 'tacho_card' ? (
              <>
                <RowField
                  label="Issuing state"
                  value={draft.issuingState}
                  placeholder="e.g. PL"
                  onChangeText={(issuingState) => setDraft((held) => ({ ...held, issuingState }))}
                  autoCapitalize="characters"
                />
                <RowField
                  label="Expires on"
                  value={draft.expiresOn}
                  placeholder="YYYY-MM-DD"
                  onChangeText={(expiresOn) => setDraft((held) => ({ ...held, expiresOn }))}
                />
              </>
            ) : null}
          </Group>
          <Inset gap={8}>
            <Button label="Save identifier" busy={add.busy} onPress={() => void save()} />
            <Button label="Cancel" kind="plain" onPress={cancel} />
          </Inset>
        </>
      ) : null}
    </>
  );
}
