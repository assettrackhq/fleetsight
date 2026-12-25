import type { CommandTemplate } from '@routly/contract';
import { COMMAND_ACTION, COMMANDS_BY_PROTOCOL } from '@routly/contract';
import { useEffect, useState } from 'react';
import { can } from '@/access';
import { ApiError, api, say } from '@/api';
import { Button } from '@/components/ui/button';
import { Row } from '@/components/ui/field/row';
import { Input } from '@/components/ui/field/text';
import { Confirm } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { Panel, PaneSection } from '@/components/ui/panel';
import { m } from '@/paraglide/messages.js';
import { useMe } from '../Shell';
import { emptyQuestion, type Question, questionOf, requestQuestion, validQuestion } from './draft';
import { CommandFields } from './fields';
import { RunTemplate } from './run';

export function CommandTemplateEditor({
  template,
  onClose,
  onSaved,
  onDeleted,
  onRun,
}: {
  template: CommandTemplate | null;
  onClose: () => void;
  onSaved: (template: CommandTemplate) => void;
  onDeleted: (id: string) => void;
  onRun: (id: string) => void;
}) {
  const me = useMe();
  const mayWrite = can(me, 'commands.template.write');
  const mayRun =
    can(me, 'unit.control') && (!template || can(me, COMMAND_ACTION[template.command]));
  const [title, setTitle] = useState(template?.name ?? '');
  const [question, setQuestion] = useState<Question>(
    template ? questionOf(template) : emptyQuestion(),
  );
  const [revision, setRevision] = useState(template?.revision ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const valid =
    validQuestion(question) &&
    Boolean(question.profile.trim()) &&
    COMMANDS_BY_PROTOCOL[question.protocol].includes(question.command);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Selection starts a draft; revision/API reads never erase local input.
  useEffect(() => {
    setTitle(template?.name ?? '');
    setQuestion(template ? questionOf(template) : emptyQuestion());
    setRevision(template?.revision ?? 0);
    setError(null);
  }, [template?.id]);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      // Parse the raw keys and all distinct rows into the same unit body only on submission.
      // Save parses only after all raw rows and key separators have survived editing. Any
      // duplicate, blank or unknown key is a client validation error in the same visible Problem.
      if (!valid) throw new Error(m.settings_command_error_save());
      const submitted = requestQuestion(question);
      const made = template
        ? await api.patch<CommandTemplate>(`/commands/templates/${template.id}`, {
            name: title.trim(),
            question: submitted,
            revision,
          })
        : await api.post<CommandTemplate>('/commands/templates', {
            name: title.trim(),
            question: submitted,
          });
      setTitle(made.name);
      setQuestion(questionOf(made));
      setRevision(made.revision);
      say(m.settings_command_receipt_saved());
      onSaved(made);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 409
          ? m.settings_command_error_conflict()
          : e instanceof Error
            ? e.message
            : m.settings_command_error_save(),
      );
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!template) return;
    setBusy(true);
    setError(null);
    try {
      await api.del(`/commands/templates/${template.id}`, { revision });
      say(m.settings_command_receipt_deleted());
      onDeleted(template.id);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 409
          ? m.settings_command_error_conflict()
          : e instanceof Error
            ? e.message
            : m.settings_command_error_save(),
      );
      setDeleting(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      title={title || m.settings_command_button_new()}
      flat
      foldable={false}
      onBack={onClose}
      onClose={onClose}
    >
      <PaneSection>
        <div className="grid gap-4 p-1">
          <p className="text-label text-muted-foreground">{m.settings_command_tip()}</p>
          <Problem error={error} />
          <fieldset disabled={!mayWrite} className="contents">
            <Row label={m.common_term_name()}>
              <Input
                aria-label={m.common_term_name()}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Row>
            <CommandFields question={question} change={setQuestion} />
          </fieldset>
          <div className="flex flex-wrap gap-2">
            {mayWrite ? (
              <Button variant="primary" disabled={busy || !title.trim() || !valid} onClick={save}>
                {m.common_button_save()}
              </Button>
            ) : null}
            <Button
              variant="outline"
              disabled={!template || !mayRun}
              onClick={() => setRunning(true)}
              title={
                !mayRun
                  ? m.settings_command_error_forbidden()
                  : !template
                    ? m.settings_command_run_tip_unsaved()
                    : undefined
              }
              aria-label={m.settings_command_button_run()}
            >
              {m.settings_command_button_run()}
            </Button>
            {template && mayWrite ? (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => setDeleting(true)}
                title={m.settings_command_button_delete()}
                aria-label={m.settings_command_button_delete()}
              >
                {m.settings_command_button_delete()}
              </Button>
            ) : null}
          </div>
          {template ? (
            <p className="text-caption text-muted-foreground">
              {m.settings_command_table_revision()}: {revision} ·{' '}
              {m.settings_command_term_owner({
                name: template.ownerName ?? template.createdByName ?? '',
              })}
            </p>
          ) : (
            <p className="text-label text-muted-foreground">
              {m.settings_command_run_tip_unsaved()}
            </p>
          )}
        </div>
      </PaneSection>
      {running && template && mayRun ? (
        <RunTemplate
          id={template.id}
          revision={revision}
          onClose={() => setRunning(false)}
          onRun={() => onRun(template.id)}
        />
      ) : null}
      {deleting ? (
        <Confirm
          open
          title={m.settings_command_dialog_delete_title()}
          body={m.settings_command_dialog_delete({ name: title })}
          verb={m.settings_command_button_delete()}
          danger
          onClose={() => setDeleting(false)}
          onConfirm={remove}
          busy={busy}
        />
      ) : null}
    </Panel>
  );
}
