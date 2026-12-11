// Who may open this console, what each of them may do, and invitations still outstanding.
// Role changes are the sharp edge here, so every one of them says what it takes away.

import { useState } from 'react';
import { can } from '@/access';
import {
  api,
  type People as Folk,
  type Invite,
  type MintedInvite,
  type Role,
  type TwoFactorConfirmed,
  type TwoFactorStart,
  type User,
  useLoad,
  useSend,
} from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { SplitView } from '@/components/layout/SplitView';
import { Problem } from '@/components/ui/notice';
import { ROLE_META, ROLES } from '@/domain/meta';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { useMe } from '../Shell';
import { AccountCard } from './account';
import {
  PasswordDialog,
  RemoveDialog,
  TurnOffDialog,
  TwoStepDialog,
  type TwoStepStage,
} from './dialogs';
import { InvitationPanel, InvitationsCard } from './invites';
import { InvitePanel, PersonPanel } from './panel';
import { PeopleCard } from './people';

export function PeopleSettings() {
  const me = useMe();
  const { data, reload } = useLoad<Folk>('/users');
  const { send, busy, error } = useSend();
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('operator');
  const [dropping, setDropping] = useState<User | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  // Links the server handed us in this session. It keeps only the token's hash, so it cannot
  // give any of them back later.
  const [links, setLinks] = useState<Record<string, string>>({});
  // Which of them the relay took a letter about, so a copied link is not also handed over by hand.
  const [mailed, setMailed] = useState<Record<string, boolean>>({});
  const [stage, setStage] = useState<TwoStepStage | null>(null);
  const [secret, setSecret] = useState<TwoFactorStart | null>(null);
  const [code, setCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  // The password typed to prove the account is this person's own, which the server asks for before
  // it hands over a second-step secret or takes one away.
  const [proof, setProof] = useState('');
  const [turningOff, setTurningOff] = useState(false);
  const [changing, setChanging] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const mayWrite = can(me, 'users.write');
  const [open, setOpen] = useState<string | null>(null);
  const [openInvite, setOpenInvite] = useState<string | null>(null);
  /** One panel at a time: a person, an invitation, or a new invitation. */
  const show = (person: string | null, invitation: string | null, making = false) => {
    setOpen(person);
    setOpenInvite(invitation);
    setInviting(making);
  };
  const { params, set } = useUrlFilters();
  const q = params.get('q')?.toLowerCase();

  // The server mails the link when the install has a relay, and says whether it did: either way
  // the link is in the answer, because somebody passing it on themselves still has to work.
  async function invite() {
    const made = await send(
      () => api.post<MintedInvite>('/users/invites', { email, role }),
      m.settings_receipt_link_ready({ email }),
    );
    keep(made);
    // The new invitation opens beside the list, its link ready to copy.
    show(null, made?.id ?? null);
    setEmail('');
    reload();
  }

  /** A link is shown once. Asking for another retires the one handed out before. */
  async function newLink(inv: Invite) {
    const made = await send(
      () => api.post<MintedInvite>(`/users/invites/${inv.id}/link`, {}),
      m.settings_receipt_new_link({ email: inv.email }),
    );
    keep(made);
  }

  function keep(made: MintedInvite | undefined) {
    if (!made) return;
    const link = made.link;
    if (link) setLinks((all) => ({ ...all, [made.id]: link }));
    if (made.delivered) setMailed((all) => ({ ...all, [made.id]: true }));
  }

  async function setRoleFor(user: User, next: Role) {
    await send(
      () => api.patch(`/users/${user.id}`, { role: next }),
      m.settings_receipt_role_changed({
        name: user.name,
        role: ROLE_META[next].label.toLowerCase(),
      }),
    );
    reload();
  }

  async function drop() {
    if (!dropping) return;
    await send(
      () => api.del(`/users/${dropping.id}`),
      m.settings_receipt_person_removed({ name: dropping.name }),
    );
    setDropping(null);
    setOpen(null);
    reload();
  }

  function closeTwoStep() {
    setStage(null);
    setSecret(null);
    setCode('');
    setBackupCodes([]);
    setCopied(null);
    setProof('');
  }

  function startTwoStep() {
    setSecret(null);
    setCode('');
    setBackupCodes([]);
    setCopied(null);
    setProof('');
    setStage('prove');
  }

  /** The secret arrives only against the password, so the first stage is the one that asks for it. */
  async function fetchSecret() {
    const started = await send(() =>
      api.post<TwoFactorStart>('/auth/2fa/start', { password: proof }),
    );
    if (!started) return;
    setSecret(started);
    setStage('secret');
  }

  async function confirmTwoStep() {
    const confirmed = await send(() => api.post<TwoFactorConfirmed>('/auth/2fa/confirm', { code }));
    if (!confirmed) return;
    setBackupCodes(confirmed.backupCodes);
    setStage('codes');
    // The list is what the card's badge reads, and the codes stage can be closed without Done.
    reload();
  }

  async function turnOffTwoStep() {
    const off = await send(
      () => api.post('/auth/2fa/off', { password: proof }),
      m.settings_receipt_two_step_off(),
    );
    if (!off) return;
    closeTurnOff();
    reload();
  }

  function closeTurnOff() {
    setTurningOff(false);
    setProof('');
  }

  function closePassword() {
    setChanging(false);
    setCurrent('');
    setNext('');
    setAgain('');
  }

  async function changePassword() {
    const changed = await send(
      () => api.post('/auth/password', { current, next }),
      m.settings_receipt_password_changed(),
    );
    if (changed) closePassword();
  }

  async function copyUri() {
    if (!secret) return;
    await navigator.clipboard.writeText(secret.uri);
    setCopied('uri');
  }

  async function copyCodes() {
    await navigator.clipboard.writeText(backupCodes.join('\n'));
    setCopied('codes');
  }

  const users = data?.users ?? null;
  const owners = (users ?? []).filter((u) => u.role === 'owner').length;
  // The session copy is fixed at sign-in; the loaded list is what a change to the badge moves.
  const mine = (users ?? []).find((u) => u.id === me.id);
  const person = (users ?? []).find((u) => u.id === open) ?? null;
  const invitation = data?.invites.find((inv) => inv.id === openInvite) ?? null;

  async function withdraw(inv: Invite) {
    await send(
      () => api.del(`/users/invites/${inv.id}`),
      m.settings_receipt_invitation_withdrawn(),
    );
    setOpenInvite(null);
    reload();
  }
  const shown =
    users?.filter(
      (u) => !q || `${u.name} ${u.email} ${ROLE_META[u.role].label}`.toLowerCase().includes(q),
    ) ?? null;

  return (
    <>
      <Problem error={error} />

      <SplitView
        editor
        aside={
          inviting ? (
            <InvitePanel
              email={email}
              onEmail={setEmail}
              role={role}
              onRole={setRole}
              busy={busy}
              onInvite={() => void invite()}
              onClose={() => setInviting(false)}
            />
          ) : person ? (
            <PersonPanel
              key={person.id}
              user={person}
              self={person.id === me.id}
              // The last owner keeps the keys: demoting them would lock everybody out of Settings.
              mayRole={mayWrite && !(person.role === 'owner' && owners === 1)}
              mayRemove={mayWrite && person.id !== me.id}
              onRole={(next) => void setRoleFor(person, next)}
              onRemove={() => setDropping(person)}
              onClose={() => setOpen(null)}
            />
          ) : invitation ? (
            <InvitationPanel
              key={invitation.id}
              invite={invitation}
              link={invitation.link ?? links[invitation.id] ?? null}
              mailed={mailed[invitation.id] ?? false}
              mayWrite={mayWrite}
              onNewLink={() => void newLink(invitation)}
              onWithdraw={() => void withdraw(invitation)}
              onClose={() => setOpenInvite(null)}
            />
          ) : null
        }
      >
        <div className="grid gap-3">
          <FindBar
            placeholder={m.settings_field_search_people()}
            chips={q ? [{ key: 'q', label: q, onRemove: () => set('q', null) }] : []}
            picks={ROLES.map((r) => ({
              group: m.settings_term_role(),
              label: ROLE_META[r].label,
              ...(users ? { count: users.filter((u) => u.role === r).length } : {}),
              pick: () => set('q', ROLE_META[r].label),
            }))}
            onText={(text) => set('q', text)}
            {...(mayWrite
              ? {
                  create: {
                    label: m.settings_button_invite(),
                    onSelect: () => show(null, null, true),
                  },
                }
              : {})}
          />
          <PeopleCard users={shown} me={me} open={open} onOpen={(id) => show(id, null)} />
          <InvitationsCard
            invites={data?.invites}
            open={openInvite}
            onOpen={(id) => show(null, id)}
          />
          <AccountCard
            mine={mine}
            busy={busy}
            setChanging={setChanging}
            startTwoStep={startTwoStep}
            setTurningOff={setTurningOff}
          />
        </div>
      </SplitView>

      <PasswordDialog
        changing={changing}
        closePassword={closePassword}
        busy={busy}
        changePassword={changePassword}
        current={current}
        setCurrent={setCurrent}
        next={next}
        setNext={setNext}
        again={again}
        setAgain={setAgain}
      />

      <TwoStepDialog
        stage={stage}
        closeTwoStep={closeTwoStep}
        setStage={setStage}
        busy={busy}
        confirmTwoStep={confirmTwoStep}
        code={code}
        setCode={setCode}
        password={proof}
        setPassword={setProof}
        fetchSecret={fetchSecret}
        secret={secret}
        copied={copied}
        copyUri={copyUri}
        copyCodes={copyCodes}
        backupCodes={backupCodes}
      />

      <RemoveDialog dropping={dropping} setDropping={setDropping} drop={drop} busy={busy} />

      <TurnOffDialog
        turningOff={turningOff}
        closeTurnOff={closeTurnOff}
        turnOffTwoStep={turnOffTwoStep}
        password={proof}
        setPassword={setProof}
        busy={busy}
      />
    </>
  );
}
