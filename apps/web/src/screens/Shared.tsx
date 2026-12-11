// The page a shared screen opens, for somebody with no account: password, then the widgets.
// It carries no session and no navigation, because the recipient is not a user of this install.

import { GRID_COLUMNS } from '@fleetsight-core/contract';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import type { SharedScreen } from '@/api';
import { inkAt } from '@/charts/tones';
import { DoorHead } from '@/components/layout/Door';
import { Button } from '@/components/ui/button';
import { Card, CardHead } from '@/components/ui/card';
import { Input, Row } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { placed, ROW_HEIGHT } from '@/domain/dashboards';
import { at, dayTitle } from '@/format';
import { m } from '@/paraglide/messages.js';
import { WidgetBody } from './dashboards/views.tsx';
import { useOpenShare } from './useOpenShare';

export function Shared() {
  const { token = '' } = useParams();
  const [password, setPassword] = useState('');
  const [screen, setScreen] = useState<SharedScreen | null>(null);
  const {
    open: unlock,
    busy,
    error,
    dead,
  } = useOpenShare<SharedScreen>(`/shared/${token}/open`, 'screen');

  async function open() {
    const answer = await unlock(password);
    if (answer) setScreen(answer);
  }

  if (screen) {
    return (
      <div className="min-h-dvh bg-background px-4 py-10">
        <div className="mx-auto w-full max-w-6xl space-y-4">
          <Head />
          <div>
            <h1 className="text-title font-semibold">{screen.name}</h1>
            {screen.takenAt ? (
              <p className="text-label text-muted-foreground">
                {m.share_text_snapshot({ time: at(screen.takenAt) })}
              </p>
            ) : null}
          </div>
          <div
            className="grid gap-3"
            style={{
              gridTemplateColumns: `repeat(${GRID_COLUMNS}, minmax(0, 1fr))`,
              gridAutoRows: `${ROW_HEIGHT}px`,
            }}
          >
            {screen.widgets.map((widget, index) => (
              <div
                key={widget.id ?? index}
                style={{
                  ...(widget.layout
                    ? placed(widget.layout)
                    : { gridColumn: `span ${GRID_COLUMNS}` }),
                  ...inkAt(index),
                }}
                className="min-w-0"
              >
                <Card className="flex h-full flex-col p-3">
                  <p className="mb-1.5 min-h-5 truncate text-label font-medium text-muted-foreground">
                    {widget.title ?? ''}
                  </p>
                  <div className="min-h-0 flex-1">
                    <WidgetBody ran={widget} />
                  </div>
                </Card>
              </div>
            ))}
          </div>
          <p className="text-label text-muted-foreground">
            {m.share_text_expires({ date: dayTitle(screen.expiresAt) })}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background px-4 py-10">
      <div className="mx-auto w-full max-w-2xl space-y-4">
        <Head />
        <Card>
          <CardHead title={m.share_title_screen()} />
          {dead ? (
            <div className="px-4 pt-4 pb-5">
              <Problem error={error} />
            </div>
          ) : (
            <form
              className="grid gap-3 px-4 pt-4 pb-5"
              onSubmit={(e) => {
                e.preventDefault();
                void open();
              }}
            >
              <Problem error={error} />
              <Row label={m.common_term_password()}>
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.currentTarget.value)}
                  autoFocus
                  autoComplete="off"
                />
              </Row>
              <Button type="submit" variant="accent" disabled={busy || password === ''}>
                {m.share_button_read()}
              </Button>
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}

export function Head() {
  return (
    <div className="flex items-center gap-2">
      <DoorHead />
    </div>
  );
}
