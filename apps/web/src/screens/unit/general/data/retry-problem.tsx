import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

/** The one way a card reports a failed load: the server's text and, where it can, a retry. */
export function RetryProblem({
  error,
  onRetry,
  className = 'space-y-2 p-3',
}: {
  error: string | null;
  onRetry?: () => void;
  className?: string;
}) {
  if (!error) return null;
  return (
    <div className={className}>
      <Problem error={error} />
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          {m.common_button_try_again()}
        </Button>
      ) : null}
    </div>
  );
}
