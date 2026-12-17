// The ⚙ at the end of the dashboards' toolbar, as on every list page: making a dashboard, what to do
// with the open one, and the links the install has given out.

import { useEffect, useRef, useState } from 'react';
import { api, type Dashboard, type DashboardDefinitionIn } from '@/api';
import {
  Download,
  LayoutTemplate,
  Link2,
  Pencil,
  Plus,
  Printer,
  Share2,
  Upload,
} from '@/components/icons';
import { useGo } from '@/components/nav';
import { deleteItem, duplicateItem, GearMenu, type MenuItem } from '@/components/ui/menu';
import { Modal } from '@/components/ui/modal';
import { m } from '@/paraglide/messages.js';
import { SharedScreens } from '../sharing.tsx';

type Send = <T>(run: () => Promise<T>, receipt?: string) => Promise<T | undefined>;

export function BoardMore({
  maySave,
  send,
  onShare,
  onExport,
  onPrint,
  onDuplicate,
  onEdit,
  onDelete,
}: {
  maySave: boolean;
  send: Send;
  onShare: () => void;
  onExport: () => void;
  onPrint: () => void;
  onDuplicate: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const navigate = useGo();
  const file = useRef<HTMLInputElement>(null);
  const [links, setLinks] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /**
   * An imported definition becomes a screen of this install's own: a new id, this person as its
   * author, and whatever name the file carries. Nothing from the file is trusted beyond those two
   * fields, because the server validates the definition before it keeps it.
   */
  async function take(picked: File) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await picked.text());
    } catch {
      await send(() => Promise.reject(new Error(m.dashboards_error_not_json())));
      return;
    }
    const read =
      parsed && typeof parsed === 'object'
        ? (parsed as { name?: unknown; definition?: unknown })
        : {};
    // A file exported before cards holds widgets, which the server still takes and reads as cards.
    const definition = read.definition as DashboardDefinitionIn | undefined;
    if (!definition || !(Array.isArray(definition.cards) || Array.isArray(definition.widgets))) {
      await send(() => Promise.reject(new Error(m.dashboards_error_no_dashboard())));
      return;
    }
    const made = await send(
      () =>
        api.post<Dashboard>('/dashboards', {
          name: typeof read.name === 'string' && read.name !== '' ? read.name : picked.name,
          visibility: 'install',
          definition,
        }),
      m.dashboards_receipt_imported(),
    );
    if (made && alive.current) navigate(`/dashboards/${made.id}`);
  }

  const items: MenuItem[] = [
    ...(maySave
      ? [
          {
            label: m.dashboards_button_new(),
            icon: <Plus />,
            onSelect: () => navigate('/dashboards/new'),
          },
          { label: m.dashboards_menu_edit(), icon: <Pencil />, onSelect: onEdit },
          {
            label: m.dashboards_menu_from_template(),
            icon: <LayoutTemplate />,
            onSelect: () => navigate('/dashboards/templates'),
          },
          {
            label: m.dashboards_menu_import(),
            icon: <Upload />,
            onSelect: () => file.current?.click(),
          },
          duplicateItem(onDuplicate),
          { label: m.common_button_share(), icon: <Share2 />, onSelect: onShare },
          {
            label: m.common_term_shared_links(),
            icon: <Link2 />,
            onSelect: () => setLinks(true),
          },
        ]
      : []),
    { label: m.dashboards_menu_export(), icon: <Download />, onSelect: onExport },
    { label: m.common_menu_pdf(), icon: <Printer />, onSelect: onPrint },
    ...(maySave ? [deleteItem(onDelete)] : []),
  ];

  return (
    <>
      <GearMenu items={items} />
      <input
        ref={file}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const picked = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (picked) void take(picked);
        }}
      />
      <Modal open={links} onClose={() => setLinks(false)} title={m.common_term_shared_links()} wide>
        <SharedScreens />
      </Modal>
    </>
  );
}
