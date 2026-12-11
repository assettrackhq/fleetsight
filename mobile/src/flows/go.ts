import { type Href, router } from 'expo-router';
import { feel } from '@/lib/feel';

/** A tap that opens a screen: the selection tick first, as every row on the phone gives it. */
export const go = (href: Href) => () => {
  feel.select();
  router.push(href);
};
