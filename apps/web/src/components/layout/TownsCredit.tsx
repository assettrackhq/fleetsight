import { TOWNS_LICENCE_URL, TOWNS_URL } from '@routly/contract/plain';
import { m } from '@/paraglide/messages.js';

const LINK = 'underline-offset-2 hover:underline';

/** The links GeoNames' licence asks for where its towns are shown. Under every screen rather than in
 *  each list: an address is in most of them. SplitView keeps its phone pane clear of the height. */
export function TownsCredit() {
  return (
    <p className="h-6 shrink-0 px-4 text-right text-micro leading-6 text-muted-foreground">
      <a href={TOWNS_URL} target="_blank" rel="noreferrer" className={LINK}>
        {m.shell_text_towns_credit()}
      </a>
      {' · '}
      <a href={TOWNS_LICENCE_URL} target="_blank" rel="noreferrer" className={LINK}>
        {m.shell_text_towns_licence()}
      </a>
    </p>
  );
}
