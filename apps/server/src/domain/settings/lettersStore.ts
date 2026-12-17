// What an install's letters are as stored and as accepted: the defaults under whatever differs, and
// the checks on what an owner or a key writes. The words are plain text; nothing here lets markup in.
import {
  DEFAULT_LETTERS,
  type LetterKind,
  type Letters,
  TEMPLATE_KEYS,
} from '@fleetsight/contract';
import { limits } from '../../config/limits.js';

const KINDS = ['single', 'digest'] as const;
const SENDER_FIELDS = ['name', 'replyTo', 'signature'] as const;
const KEYS = new Set<string>([...TEMPLATE_KEYS, ...KINDS, 'sender', 'names']);

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const kindFrom = (raw: unknown, fallback: LetterKind): LetterKind => {
  const given = isObject(raw) ? raw : {};
  return {
    enabled: typeof given.enabled === 'boolean' ? given.enabled : fallback.enabled,
    button: typeof given.button === 'boolean' ? given.button : fallback.button,
  };
};

/// What is stored over the defaults, field by field: a template an owner never touched follows the
/// default when a later version rewrites it.
export function lettersFrom(value: unknown): Letters {
  const raw = isObject(value) ? value : {};
  const set: Letters = JSON.parse(JSON.stringify(DEFAULT_LETTERS)) as Letters;
  for (const key of TEMPLATE_KEYS) {
    const text = raw[key];
    if (typeof text === 'string' && text.trim()) set[key] = text;
  }
  for (const key of KINDS) set[key] = kindFrom(raw[key], DEFAULT_LETTERS[key]);
  const sender = isObject(raw.sender) ? raw.sender : {};
  for (const key of SENDER_FIELDS) {
    if (typeof sender[key] === 'string') set.sender[key] = sender[key].trim();
  }
  if (isObject(raw.names)) {
    for (const [type, name] of Object.entries(raw.names)) {
      if (typeof name === 'string' && name.trim()) set.names[type] = name.trim();
    }
  }
  return set;
}

/// Only what differs from the defaults is kept, so `{}` is "as shipped".
export function lettersToStore(set: Letters): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  for (const key of TEMPLATE_KEYS) if (set[key] !== DEFAULT_LETTERS[key]) kept[key] = set[key];
  for (const key of KINDS) {
    if (JSON.stringify(set[key]) !== JSON.stringify(DEFAULT_LETTERS[key])) kept[key] = set[key];
  }
  if (SENDER_FIELDS.some((key) => set.sender[key] !== DEFAULT_LETTERS.sender[key])) {
    kept.sender = set.sender;
  }
  if (Object.keys(set.names).length > 0) kept.names = set.names;
  return kept;
}

const ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

/// What was asked, laid over `current`, or the reason it is refused. A blank template is refused
/// rather than kept: a letter with no subject is one a relay may drop.
export function checkLetters(asked: unknown, current: Letters): Letters | string {
  if (!isObject(asked)) return 'letters is an object of templates';
  /// A misspelt key would otherwise answer 200 and change nothing.
  const foreign = Object.keys(asked).find((key) => !KEYS.has(key));
  if (foreign) return `letters has no ${foreign}`;
  for (const key of TEMPLATE_KEYS) {
    const value = asked[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !value.trim()) return `the ${key} template is empty`;
    const most = key.endsWith('Button')
      ? limits.alerts.longestButton
      : limits.alerts.longestTemplate;
    if (value.length > most) return `the ${key} template is over ${most} characters`;
  }
  const merged: Record<string, unknown> = { ...current, ...asked };
  for (const key of KINDS) {
    const given = asked[key];
    if (given === undefined) continue;
    if (!isObject(given) || Object.values(given).some((one) => typeof one !== 'boolean')) {
      return `letters.${key} is enabled and button, each true or false`;
    }
    merged[key] = { ...current[key], ...given };
  }
  if (asked.sender !== undefined) {
    const sender = asked.sender;
    if (!isObject(sender)) return 'letters.sender is a name, a replyTo and a signature';
    const stray = Object.keys(sender).find(
      (key) => !(SENDER_FIELDS as readonly string[]).includes(key),
    );
    if (stray) return `letters.sender has no ${stray}`;
    for (const key of SENDER_FIELDS) {
      const value = sender[key];
      if (value !== undefined && typeof value !== 'string') return `the sender ${key} is not text`;
    }
    const next = { ...current.sender, ...sender } as Letters['sender'];
    if (next.name.length > limits.text.longestName) return 'the sender name is too long';
    if (next.replyTo.trim() && !ADDRESS.test(next.replyTo.trim())) {
      return 'the reply-to is not an address';
    }
    if (next.signature.length > limits.alerts.longestSignature) {
      return `the signature is over ${limits.alerts.longestSignature} characters`;
    }
    merged.sender = next;
  }
  const names = asked.names ?? current.names;
  if (!isObject(names)) return 'letters.names maps a type to a name';
  for (const [type, name] of Object.entries(names)) {
    if (typeof name !== 'string') return `the name for ${type} is not text`;
    if (name.length > limits.text.longestName) return `the name for ${type} is too long`;
  }
  return lettersFrom({ ...merged, names });
}
