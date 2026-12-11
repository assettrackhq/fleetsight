import { limits } from '@/app/limits';
import { MINUTE_MS } from '@/domain/time';

/** The longest window one request takes, as the server holds it. */
export const longestPull = () => limits().pullLongestMinutes * MINUTE_MS;
