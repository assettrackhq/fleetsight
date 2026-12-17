import { useState } from 'react';
import { api, type TripPurpose as Purpose, type TripRef, useSend } from '@/api';
import { ClipboardList } from '@/components/icons';
import { ChipButton, InfoChip } from '@/components/ui/chip';
import { MoreMenu } from '@/components/ui/menu';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

export const PURPOSE_NAME: Record<Purpose | 'none', string> = {
  business: m.common_term_business(),
  private: m.common_term_private(),
  none: m.common_text_not_set(),
};

/**
 * What a trip was for, as a chip that picks it, keyed by the unit and the trip's start as the
 * server keys it.
 */
export function TripPurpose({
  vehicleId,
  trip,
  mayWrite,
  onSaved,
}: {
  vehicleId: string;
  trip: Pick<TripRef, 'begin' | 'purpose'>;
  mayWrite: boolean;
  onSaved: () => void;
}) {
  const [purpose, setPurpose] = useState<Purpose | null>(trip.purpose);
  const { send, busy, error } = useSend();

  async function save(next: Purpose | null) {
    const saved = await send(
      () => api.post(`/vehicles/${vehicleId}/trips/purpose`, { begin: trip.begin, purpose: next }),
      m.common_receipt_saved(),
    );
    if (!saved) return;
    setPurpose(next);
    onSaved();
  }

  const shown = (
    <>
      <ClipboardList /> {PURPOSE_NAME[purpose ?? 'none']}
    </>
  );
  return (
    <div className="space-y-2">
      <div className="flex">
        {mayWrite ? (
          <MoreMenu
            label={m.common_term_purpose()}
            trigger={
              <ChipButton disabled={busy} title={m.common_term_purpose()}>
                {shown}
              </ChipButton>
            }
            items={(['business', 'private', 'none'] as const)
              .filter((one) => one !== (purpose ?? 'none'))
              .map((one) => ({
                label: PURPOSE_NAME[one],
                onSelect: () => void save(one === 'none' ? null : one),
              }))}
          />
        ) : (
          <InfoChip title={m.common_term_purpose()}>{shown}</InfoChip>
        )}
      </div>
      <Problem error={error} />
    </div>
  );
}
