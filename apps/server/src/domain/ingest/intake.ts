// Whether an alarm goes on the board, and how much it matters there. The camera's number is the
// maker's opinion; a type the install pinned to a level is carded at that level's floor instead.
import { LEVEL_FLOOR } from '@fleetsight-core/contract';
import type { Intake } from '../settings/index.js';

export interface Carded {
  onBoard: boolean;
  severity: number;
  /// What the camera said, kept when the install's level replaced it.
  cameraSeverity: number | null;
}

export function cardOf(intake: Intake, type: string, severity: number): Carded {
  const pinned = intake.levels[type];
  const weighed = pinned ? LEVEL_FLOOR[pinned] : severity;
  return {
    onBoard:
      (intake.types.length === 0 || intake.types.includes(type)) && weighed >= intake.minSeverity,
    severity: weighed,
    cameraSeverity: pinned && weighed !== severity ? severity : null,
  };
}
