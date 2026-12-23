import type { EventWeather } from '@routly/contract';
import { Credits } from '@/components/domain/Credits';
import { Thermometer } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { InfoChip } from '@/components/ui/chip';
import { clock, num, temperature } from '@/format';
import { m } from '@/paraglide/messages.js';

/** The weather the event happened in. Not known is said, so that it is not read as "no ice". */
export function WeatherLine({ weather }: { weather: EventWeather | null }) {
  if (!weather)
    return (
      <p className="flex items-center gap-1 text-caption text-muted-foreground">
        <Thermometer className="size-3 shrink-0" /> {m.events_text_weather_unknown()}
      </p>
    );
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <InfoChip title={m.events_term_weather()}>
        <Thermometer />
        {m.events_text_weather({
          temperature: temperature(weather.temperature),
          precipitation: num(weather.precipitation, 1),
          time: clock(weather.at),
        })}
      </InfoChip>
      {weather.iceRisk ? <Badge tone="warning">{m.events_badge_ice_risk()}</Badge> : null}
      <Credits credits={[weather.credit]} />
    </div>
  );
}
