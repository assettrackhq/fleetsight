// What this session may do, read from the install rather than inferred from its role.
import { useLoad } from './hooks';
import { ACTIONS, type Action, type Allowed, ROLES } from './schema';

export const ACCESS_ERROR = 'Access could not be read. Permission controls are unavailable.';

export interface AccessReading {
  data: unknown;
  error: string | null;
  loading: boolean;
}

export interface Access {
  error: string | null;
  loading: boolean;
  answer: Allowed | null;
  can: (action: Action) => boolean;
}

/** Membership in the server's answer is the only rule: role names never grant anything here. */
export const can =
  (answer: Allowed | null) =>
  (action: Action): boolean =>
    answer?.allowed.includes(action) ?? false;

const actionsOf = (value: unknown): Action[] | null => {
  if (!Array.isArray(value)) return null;
  const found: Action[] = [];
  for (const entry of value) {
    const action = ACTIONS.find((one) => one === entry);
    if (!action) return null;
    found.push(action);
  }
  return found;
};

/** A network answer is unknown until its contract enum values and arrays have been checked. */
export const asAllowed = (value: unknown): Allowed | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  if (!('role' in value && 'actions' in value && 'allowed' in value)) return null;
  if (Object.keys(value).length !== 3) return null;
  const role = ROLES.find((one) => one === value.role);
  const actions = actionsOf(value.actions);
  const allowed = actionsOf(value.allowed);
  if (!role || !actions || !allowed) return null;
  return { role, actions, allowed };
};

/** Any failed or malformed read withdraws rights, including rights held by an older answer. */
export const permissions = (reading: AccessReading): Access => {
  const parsed = asAllowed(reading.data);
  const malformed = reading.data !== null && parsed === null;
  const failed = reading.error !== null || malformed;
  const answer = failed || reading.loading ? null : parsed;
  return {
    loading: reading.loading,
    answer,
    error: failed ? `${ACCESS_ERROR}${reading.error ? ` ${reading.error}` : ''}` : null,
    can: can(answer),
  };
};

export const useAccess = (): Access & { reload: () => void } => {
  const reading = useLoad('/v1/users/allowed');
  return { ...permissions(reading), reload: reading.reload };
};

export type AccessDecision =
  | { state: 'loading' | 'ready'; message: null }
  | { state: 'unavailable' | 'denied'; message: string };

/** A direct link gets an explanation; a control uses the same decision to stay hidden meanwhile. */
export const accessDecision = (access: Access, action: Action): AccessDecision => {
  if (access.loading) return { state: 'loading', message: null };
  if (access.error) return { state: 'unavailable', message: access.error };
  if (!access.can(action)) {
    return {
      state: 'denied',
      message: `This screen needs ${action}, which your ${access.answer?.role ?? 'current'} role does not allow.`,
    };
  }
  return { state: 'ready', message: null };
};
