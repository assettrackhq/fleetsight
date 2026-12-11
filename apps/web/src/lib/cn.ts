// Class merge helper used by every component; the only place clsx and tailwind-merge meet.
import { type ClassValue, clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';
import { TEXT_SIZES } from './type-scale';

// tailwind-merge reads an unknown text-* as a colour, and would drop text-muted-foreground beside
// text-caption; naming the scale makes the two different groups again.
const twMerge = extendTailwindMerge({ override: { theme: { text: TEXT_SIZES } } });

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));
