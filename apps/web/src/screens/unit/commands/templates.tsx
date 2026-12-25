import type { CommandTemplateRun, CommandTemplates } from '@routly/contract';
import { COMMAND_ACTION, COMMANDS_BY_PROTOCOL } from '@routly/contract';
import { useEffect, useState } from 'react';
import { can } from '@/access';
import type { Me, Unit } from '@/api';
import { useLoad } from '@/api';
import { Button } from '@/components/ui/button';
import { Card, CardHead } from '@/components/ui/card';
import { EmptyState, Skeletons } from '@/components/ui/feedback';
import { Select } from '@/components/ui/field/select';
import { Problem } from '@/components/ui/notice';
import { Pager } from '@/components/ui/pager';
import { m } from '@/paraglide/messages.js';
import { RunResults } from '@/screens/settings/CommandTemplates/results';
import { RunTemplate } from '@/screens/settings/CommandTemplates/run';

/** Reuse a saved question here; the server repeats both authorization and capability checks. */
export function templateRefusal(me: Me, unit: Unit, chosen: CommandTemplates['templates'][number]) {
  if (!can(me, 'unit.control') || !can(me, COMMAND_ACTION[chosen.command]))
    return m.settings_command_error_forbidden();
  if (!COMMANDS_BY_PROTOCOL[chosen.protocol].includes(chosen.command))
    return m.settings_command_error_capability();
  if (chosen.protocol !== (unit.protocol ?? unit.expectedProtocol))
    return m.settings_command_error_profile();
  if (chosen.profile.trim().toLowerCase() !== unit.model.trim().toLowerCase())
    return m.settings_command_error_model();
  return null;
}

export function UnitTemplates({ unit, me }: { unit: Unit; me: Me }) {
  const [page, setPage] = useState(1);
  const { data, error } = useLoad<CommandTemplates>(`/commands/templates?page=${page}&pageSize=20`);
  const [id, setId] = useState('');
  const [running, setRunning] = useState(false);
  const [run, setRun] = useState<CommandTemplateRun | null>(null);
  // Deletion can empty the requested last page. Returning a valid page still shows its
  // previous answer until that read resolves; an altogether empty fleet remains an EmptyState.
  const pages = Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20));
  useEffect(() => {
    if (pages > 0 && page > pages) setPage(pages);
  }, [page, pages]);
  const chosen = data?.templates.find((one) => one.id === id);
  const why = chosen ? templateRefusal(me, unit, chosen) : null;
  return (
    <Card>
      <CardHead title={m.settings_command_unit_title()} />
      <div className="grid gap-2 p-4">
        <p className="text-label text-muted-foreground">{m.settings_command_unit_tip()}</p>
        <Problem error={error} />
        {!data && !error ? <Skeletons n={2} /> : null}
        {data?.total === 0 ? <EmptyState title={m.settings_command_empty_unit()} /> : null}
        {data?.templates.length || (pages > 0 && page > pages) ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={id}
                onChange={(event) => setId(event.currentTarget.value)}
                aria-label={m.settings_command_unit_select()}
              >
                <option value="">{m.settings_command_unit_select()}</option>
                {data?.templates.map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.name} · {one.command} · {one.protocol} · {one.profile}
                  </option>
                ))}
              </Select>
              <span title={why ?? undefined}>
                <Button disabled={!chosen || why !== null} onClick={() => setRunning(true)}>
                  {m.settings_command_button_run()}
                </Button>
              </span>
            </div>
            <Pager page={page} pages={pages} onPage={setPage} />
          </>
        ) : null}
        {why ? <p className="text-label text-danger">{why}</p> : null}
        {run ? <RunResults key={run.id} run={run} initiallyOpen /> : null}
        {running && chosen ? (
          <RunTemplate
            id={chosen.id}
            unitId={unit.id}
            revision={chosen.revision}
            onClose={() => setRunning(false)}
            onRun={setRun}
          />
        ) : null}
      </div>
    </Card>
  );
}
