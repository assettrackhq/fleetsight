const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : null);

export const dayParam = (
  value: string | string[] | undefined,
  choices: string[],
  today: string,
) => {
  const requested = one(value);
  return requested && choices.includes(requested) ? requested : today;
};

export const channelParam = (value: string | string[] | undefined, channels: number[]) => {
  const requested = one(value);
  return requested && /^\d+$/.test(requested) && channels.includes(Number(requested))
    ? requested
    : null;
};
