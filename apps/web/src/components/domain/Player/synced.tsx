// Several cameras of one recording, one leading with the controls and the rest following it.
import { useRef } from 'react';
import { SECOND_MS } from '@/domain/time';
import { cn } from '@/lib/cn';
import { FilePlayer } from './file';

/**
 * Several cameras of one recording played as one: the first to start leads with the controls,
 * the rest follow it, each shifted by how much later its own file began.
 */
export function SyncedClips({
  parts,
}: {
  parts: { id: string; src: string; startedAt: string; label: string }[];
}) {
  const refs = useRef<(HTMLVideoElement | null)[]>([]);
  const zero = Math.min(...parts.map((p) => Date.parse(p.startedAt)));
  const lead = parts.findIndex((p) => Date.parse(p.startedAt) === zero);

  function follow() {
    const leader = refs.current[lead];
    if (!leader) return;
    const t = leader.currentTime + (Date.parse(parts[lead]?.startedAt ?? '') - zero) / SECOND_MS;
    for (const [i, p] of parts.entries()) {
      const v = refs.current[i];
      if (!v || i === lead) continue;
      const want = t - (Date.parse(p.startedAt) - zero) / SECOND_MS;
      const inside = want >= 0 && (!v.duration || want <= v.duration);
      if (!inside) {
        v.pause();
        continue;
      }
      if (Math.abs(v.currentTime - want) > 0.3) v.currentTime = want;
      if (leader.paused) v.pause();
      else if (v.paused) void v.play().catch(() => {});
    }
  }

  return (
    <div className={cn('grid gap-2', parts.length > 1 && 'grid-cols-2')}>
      {parts.map((p, i) => (
        <FilePlayer
          key={p.id}
          src={p.src}
          name={p.label}
          label={p.label}
          startedAt={p.startedAt}
          muted={i !== lead}
          controls={i === lead}
          onVideo={(el) => {
            refs.current[i] = el;
          }}
          videoProps={
            i === lead
              ? { onPlay: follow, onPause: follow, onSeeked: follow, onTimeUpdate: follow }
              : undefined
          }
        />
      ))}
    </div>
  );
}
