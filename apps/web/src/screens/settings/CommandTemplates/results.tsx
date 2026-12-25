import type { CommandTemplateRun, CommandTemplateRuns } from '@routly/contract';
import { useEffect, useRef, useState } from 'react';
import { useLoad } from '@/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, Skeletons } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { PAGE_SIZE, Pager } from '@/components/ui/pager';
import { at } from '@/format';
import { m } from '@/paraglide/messages.js';
import { COMMAND_LABEL, STATE_META } from '@/screens/unit/commands/meta';

export function CommandResults({ templateId }: { templateId?: string }) {
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad<CommandTemplateRuns>(
    `/commands/templates/results?page=${page}&pageSize=${PAGE_SIZE}${templateId ? `&templateId=${encodeURIComponent(templateId)}` : ''}`,
  );
  const pages = Math.ceil((data?.total ?? 0) / (data?.pageSize ?? PAGE_SIZE));
  useEffect(() => {
    if (pages > 0 && page > pages) setPage(pages);
  }, [page, pages]);
  return (
    <Card className="p-3 grid gap-3">
      <div className="grid gap-1">
        <h3 className="text-field font-medium">{m.settings_command_recent_title()}</h3>
        <p className="text-label text-muted-foreground">{m.settings_command_recent_tip()}</p>
      </div>
      <Problem error={error} />
      {!data && !error ? <Skeletons n={3} /> : null}
      {data?.runs.length === 0 ? (
        <EmptyState
          title={m.settings_command_empty_units()}
          action={<Button onClick={reload}>{m.common_button_try_again()}</Button>}
        />
      ) : null}
      {data?.runs.map((run, index) => (
        <RunResults key={run.id} run={run} initiallyOpen={index === 0} />
      ))}
      <Pager page={data?.page ?? page} pages={pages} onPage={setPage} />
    </Card>
  );
}

export function RunResults({
  run,
  initiallyOpen = false,
}: {
  run: CommandTemplateRun;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useLoad<CommandTemplateRuns>(
    open
      ? `/commands/templates/results?runId=${encodeURIComponent(run.id)}&page=${page}&pageSize=${PAGE_SIZE}`
      : null,
  );
  const updated =
    data?.runs.find((one) => one.id === run.id) ?? (page === 1 ? run : { ...run, targets: [] });
  const queued = updated.targets.filter((one) => one.compatible && one.refusal === null).length;
  const refused = updated.targets.filter((one) => one.refusal !== null).length;
  const pageSize = useRef(PAGE_SIZE);
  if (data) pageSize.current = Math.max(data.pageSize, 1);
  const pages = Math.ceil((data?.total ?? run.unitIds.length) / pageSize.current);
  useEffect(() => {
    if (pages > 0 && page > pages) setPage(pages);
  }, [page, pages]);
  return (
    <section
      className="border-t border-border pt-3 grid gap-2"
      aria-label={m.settings_command_result_member({
        name: updated.templateName,
        revision: updated.templateRevision,
      })}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-medium">{updated.templateName}</h4>
        <Badge>{COMMAND_LABEL[updated.command]()}</Badge>
        <span className="text-caption text-muted-foreground">
          {at(updated.createdAt)} · {updated.actorName}
        </span>
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="justify-self-start"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? m.settings_command_button_hide_results() : m.common_button_show()}
      </Button>
      {open ? (
        <>
          <p className="text-caption text-muted-foreground">
            {m.settings_command_result_status({ queued, refused, total: updated.unitIds.length })}
          </p>
          <p className="text-label text-muted-foreground">{m.settings_command_result_tip()}</p>
          <Problem error={error} />
          {loading && updated.targets.length === 0 ? <Skeletons n={2} /> : null}
          <ul className="grid gap-2">
            {updated.targets.map((target) => (
              <li key={target.unitId} className="border-l-2 border-muted pl-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span>{target.unitName}</span>
                  {target.state ? (
                    <Badge tone={STATE_META[target.state].tone}>
                      {STATE_META[target.state].label}
                    </Badge>
                  ) : target.refusal ? (
                    <Badge tone="warning">{m.settings_command_term_refused()}</Badge>
                  ) : (
                    <span className="text-label text-muted-foreground">
                      {m.commands_badge_pending()}
                    </span>
                  )}
                </div>
                {target.refusal ? <p className="text-label text-danger">{target.refusal}</p> : null}
                {target.error ? <p className="text-label text-danger">{target.error}</p> : null}
                {target.reply ? (
                  <p className="text-label break-words font-mono">{target.reply}</p>
                ) : null}
                {!target.commandId && !target.refusal ? (
                  <p className="text-label">{m.settings_command_term_waiting()}</p>
                ) : null}
              </li>
            ))}
          </ul>
          <Pager page={data?.page ?? page} pages={pages} onPage={setPage} />
          <Button
            variant="ghost"
            size="sm"
            className="justify-self-start"
            disabled={loading}
            onClick={reload}
          >
            {m.common_button_try_again()}
          </Button>
        </>
      ) : null}
    </section>
  );
}
