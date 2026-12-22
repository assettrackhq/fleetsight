// What an install's letters are as stored and as accepted: the defaults under whatever differs, and
// the checks on what an owner or a key writes. The words are plain text; nothing here lets markup in.
import { DEFAULT_LETTERS, type Letters } from '@routly/contract';
import { limits } from '../../config/limits.js';

const SENDER_FIELDS = ['name', 'replyTo', 'signature'] as const;
const KEYS = new Set(Object.keys(DEFAULT_LETTERS));

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/// What is stored over the defaults, field by field: a text an owner never touched follows the
/// default when a later version rewrites it, and a stored key this version does not know is left out.
export function lettersFrom(value: unknown): Letters {
  const raw = isObject(value) ? value : {};
  const set: Letters = JSON.parse(JSON.stringify(DEFAULT_LETTERS)) as Letters;
  if (typeof raw.singleButton === 'string' && raw.singleButton.trim()) {
    set.singleButton = raw.singleButton;
  }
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
  if (set.singleButton !== DEFAULT_LETTERS.singleButton) kept.singleButton = set.singleButton;
  if (SENDER_FIELDS.some((key) => set.sender[key] !== DEFAULT_LETTERS.sender[key])) {
    kept.sender = set.sender;
  }
  if (Object.keys(set.names).length > 0) kept.names = set.names;
  return kept;
}

const ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

/// What was asked, laid over `current`, or the reason it is refused. A blank button is refused
/// rather than kept: the stored set would read back as the default.
export function checkLetters(asked: unknown, current: Letters): Letters | string {
  if (!isObject(asked)) return 'letters is an object: singleButton, sender and names';
  /// A misspelt key would otherwise answer 200 and change nothing.
  const foreign = Object.keys(asked).find((key) => !KEYS.has(key));
  if (foreign) return `letters has no ${foreign}`;
  const button = asked.singleButton;
  if (button !== undefined) {
    if (typeof button !== 'string' || !button.trim()) return 'the singleButton text is empty';
    if (button.length > limits.alerts.longestButton) {
      return `the singleButton text is over ${limits.alerts.longestButton} characters`;
    }
  }
  const merged: Record<string, unknown> = { ...current, ...asked };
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
