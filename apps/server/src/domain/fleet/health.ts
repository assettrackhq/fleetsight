// The camera's one status, from the rule the contract holds, at this install's threshold.
import { type CameraFacts, cameraHealthOf } from '@fleetsight-core/contract';
import { limits } from '../../config/limits.js';

export const healthOf = (unit: CameraFacts, now = Date.now()) =>
  cameraHealthOf(unit, limits.connection.deadAfter, now);
