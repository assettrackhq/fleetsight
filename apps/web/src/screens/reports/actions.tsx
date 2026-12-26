import type { ReportResult } from '@/api';
import { CalendarDays, Download, FileText, Pencil, Plus, Printer } from '@/components/icons';
import { deleteItem, duplicateItem, type MenuItem } from '@/components/ui/menu';
import { m } from '@/paraglide/messages.js';
import { csv, markdown } from './export';

/** The report reader's secondary actions, kept beside the period and unit controls. */
export function reportGear({
  maySave,
  file,
  shown,
  create,
  begin,
  duplicate,
  drop,
  schedule,
}: {
  maySave: boolean;
  file: string;
  shown: ReportResult | null;
  create: () => void;
  begin: () => void;
  duplicate: () => void;
  drop: () => void;
  schedule?: () => void;
}): MenuItem[] {
  return [
    ...(maySave
      ? [
          { label: m.reports_menu_new(), icon: <Plus />, onSelect: create },
          { label: m.reports_menu_edit(), icon: <Pencil />, onSelect: begin },
          duplicateItem(duplicate),
        ]
      : []),
    ...(schedule
      ? [{ label: m.report_schedule_title_schedule(), icon: <CalendarDays />, onSelect: schedule }]
      : []),
    ...(shown
      ? [
          {
            label: m.common_menu_export_csv(),
            icon: <Download />,
            onSelect: () => csv(shown, file),
          },
          {
            label: m.reports_menu_export_markdown(),
            icon: <FileText />,
            onSelect: () => markdown(shown, file),
          },
          { label: m.common_menu_pdf(), icon: <Printer />, onSelect: () => window.print() },
        ]
      : []),
    ...(maySave ? [deleteItem(drop)] : []),
  ];
}
