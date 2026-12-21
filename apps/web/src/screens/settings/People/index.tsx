// Who may open this console, what each of them may do, and invitations still outstanding.
// Role changes are the sharp edge here, so every one of them says what it takes away.

import { useRef, useState } from 'react';
import { can } from '@/access';
import {
  api,
  type People as Folk,
  type Invite,
  type MintedInvite,
  type Role,
  type User,
  useLoad,
  useSend,
} from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { Plus } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { ROLE_META, ROLES } from '@/domain/meta';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { SectionHead } from '../SectionHead';
import { useMe } from '../Shell';
import { RemoveDialog } from './dialogs';
import { InvitationPanel, InvitationsCard } from './invites';
import { InvitePanel, PersonPanel } from './panel';
import { PeopleCard } from './people';

export function PeopleSettings() {
  const me = useMe();
  const { data, error: loadError, reload } = useLoad<Folk>('/users');
  const { send, busy, error } = useSend();
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('operator');
  const [dropping, setDropping] = useState<User | null>(null);
  // Links the server handed us in this session. It keeps only the token's hash, so it cannot
  // give any of them back later.
  const [links, setLinks] = useState<Record<string, string>>({});
  // Which of them the relay took a letter about, so a copied link is not also handed over by hand.
  const [mailed, setMailed] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [openInvite, setOpenInvite] = useState<string | null>(null);
  // Counts the panels asked for, so a late answer does not take the panel from a newer one.
  const opening = useRef(0);
  /** One panel at a time: a person, an invitation, or a new invitation. */
  const show = (person: string | null, invitation: string | null, making = false) => {
    opening.current += 1;
    setOpen(person);
    setOpenInvite(invitation);
    setInviting(making);
  };
  const { params, set } = useUrlFilters();
  const q = params.get('q')?.toLowerCase();

  // The server mails the link when the install has a relay, and says whether it did: either way
  // the link is in the answer, because somebody passing it on themselves still has to work.
  async function invite() {
    const asked = opening.current;
    const made = await send(
      () => api.post<MintedInvite>('/users/invites', { email, role }),
      m.settings_receipt_link_ready({ email }),
    );
    if (!made) return;
    keep(made);
    setEmail('');
    reload();
    // The new invitation opens beside the list, its link ready to copy.
    if (asked === opening.current) show(null, made.id);
  }

  /** A link is shown once. Asking for another retires the one handed out before. */
  async function newLink(inv: Invite) {
    const made = await send(
      () => api.post<MintedInvite>(`/users/invites/${inv.id}/link`, {}),
      m.settings_receipt_new_link({ email: inv.email }),
    );
    if (!made) return;
    keep(made);
    // The new link has a new expiry.
    reload();
  }

  function keep(made: MintedInvite) {
    const link = made.link;
    if (link) setLinks((all) => ({ ...all, [made.id]: link }));
    setMailed((all) => ({ ...all, [made.id]: made.delivered }));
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
    const user = dropping;
    if (!user) return;
    // Closed first: a refusal shows on the page, which the dialog would cover.
    setDropping(null);
    const gone = await send(
      async () => {
        await api.del(`/users/${user.id}`);
        return true;
      },
      m.settings_receipt_person_removed({ name: user.name }),
    );
    if (!gone) return;
    setOpen((now) => (now === user.id ? null : now));
    reload();
  }

  const users = data?.users ?? null;
  const owners = (users ?? []).filter((u) => u.role === 'owner').length;
  const mine = (users ?? []).find((u) => u.id === me.id);
  const mayWrite = can((mine ?? me).role, 'users.write');
  const person = (users ?? []).find((u) => u.id === open) ?? null;
  const invitation = data?.invites.find((inv) => inv.id === openInvite) ?? null;

  async function withdraw(inv: Invite) {
    const gone = await send(async () => {
      await api.del(`/users/invites/${inv.id}`);
      return true;
    }, m.settings_receipt_invitation_withdrawn());
    if (!gone) return;
    setOpenInvite((now) => (now === inv.id ? null : now));
    reload();
  }
  const shown =
    users?.filter(
      (u) => !q || `${u.name} ${u.email} ${ROLE_META[u.role].label}`.toLowerCase().includes(q),
    ) ?? null;

  return (
    <>
      <SectionHead
        actions={
          mayWrite ? (
            <Button variant="primary" onClick={() => show(null, null, true)}>
              <Plus className="size-4" /> {m.settings_button_invite()}
            </Button>
          ) : undefined
        }
      />
      <Problem error={error ?? loadError} />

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
              onClose={() => show(null, null)}
            />
          ) : person ? (
            <PersonPanel
              key={person.id}
              user={person}
              self={person.id === me.id}
              // The last owner keeps the keys: demoting them would lock everybody out of Settings.
              mayRole={mayWrite && !(person.role === 'owner' && owners === 1)}
              mayRemove={mayWrite && person.id !== me.id}
              mayKeys={can((mine ?? me).role, 'keys.write')}
              busy={busy}
              onRole={(next) => void setRoleFor(person, next)}
              onRemove={() => setDropping(person)}
              onClose={() => show(null, null)}
            />
          ) : invitation ? (
            <InvitationPanel
              key={invitation.id}
              invite={invitation}
              link={invitation.link ?? links[invitation.id] ?? null}
              mailed={mailed[invitation.id] ?? false}
              mayWrite={mayWrite}
              busy={busy}
              onNewLink={() => void newLink(invitation)}
              onWithdraw={() => void withdraw(invitation)}
              onClose={() => show(null, null)}
            />
          ) : null
        }
      >
        <div className="grid gap-8">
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
            />
            <PeopleCard
              users={shown}
              me={me}
              open={open}
              failed={loadError}
              onOpen={(id) => show(id, null)}
            />
          </div>
          <InvitationsCard
            invites={data?.invites}
            open={openInvite}
            failed={loadError}
            onOpen={(id) => show(null, id)}
          />
        </div>
      </SplitView>

      <RemoveDialog dropping={dropping} setDropping={setDropping} drop={drop} busy={busy} />
    </>
  );
}
