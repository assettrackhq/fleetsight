import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

/** The link DB-IP's licence asks for wherever its countries are shown. */
export function CountryCredit({ className }: { className?: string }) {
  return (
    <a
      href="https://db-ip.com"
      target="_blank"
      rel="noreferrer"
      className={cn('block w-fit text-accent hover:underline', className)}
    >
      {m.common_text_country_credit()}
    </a>
  );
}
