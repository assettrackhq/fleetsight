import { liveMutes, type Mute } from '@fleetsight-core/contract';
import { say, type Units, useLoad } from '@/api';
import { addMute, dropMute } from '@/app/notifying';
import { VolumeX } from '@/components/icons';
import { ActionRow, RowSection } from '@/components/ui/setting-rows';
import { eventName } from '@/domain/meta';
import { at } from '@/format';
import { m } from '@/paraglide/messages.js';

export function muteText(mute: Mute, unitName: (id: string) => string): string {
  const unit = mute.unitId ? unitName(mute.unitId) : null;
  const type = mute.type ? eventName(mute.type) : null;
  if (unit && type) return m.settings_text_mute_type_on_unit({ type, unit });
  if (unit) return m.settings_text_mute_unit({ unit });
  if (type) return m.settings_text_mute_type({ type });
  return m.settings_text_mute_everything();
}

/** What this person has muted, each taken off with a click. Nothing at all draws nothing. */
export function MutesSection({ mutes }: { mutes: Mute[] }) {
  const { data } = useLoad<Units>('/vehicles');
  const live = liveMutes(mutes, new Date());
  if (live.length === 0) return null;
  const unitName = (id: string) => data?.vehicles.find((one) => one.id === id)?.name ?? id;

  return (
    <RowSection
      title={m.settings_panel_muted()}
      lead={
        <p className="px-4 pt-1 pb-2 text-label text-muted-foreground">
          {m.settings_text_muted_lead()}
        </p>
      }
    >
      {live.map((mute) => (
        <ActionRow
          key={`${mute.unitId}:${mute.type}`}
          icon={VolumeX}
          label={muteText(mute, unitName)}
          value={
            mute.until
              ? m.settings_text_mute_until({ when: at(mute.until) })
              : m.settings_text_mute_for_good()
          }
          onClick={() => {
            dropMute(mute);
            say(m.settings_receipt_unmuted({ what: muteText(mute, unitName) }), {
              undo: () => addMute(mute),
            });
          }}
        />
      ))}
    </RowSection>
  );
}
