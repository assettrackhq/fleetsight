// The small label a mark shows while it is pointed at: on the map's marks and the charts' alike.

/** Its look; where it sits is the caller's. */
export const TIP =
  'pointer-events-none z-10 whitespace-pre rounded bg-card px-1.5 text-caption leading-5 font-medium text-foreground shadow-pop';

/** Over the `group` element it sits in, shown while that is pointed at or focused. */
export const TIP_ABOVE = `${TIP} absolute bottom-full left-1/2 mb-1.5 hidden -translate-x-1/2 group-hover:block group-focus-visible:block`;
