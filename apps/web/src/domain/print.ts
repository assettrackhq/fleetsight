// A screen cut into printable sheets. The browser's own print engine writes the PDF, so the
// only thing to decide here is where one page ends: a widget is never split across two.
import { GRID_COLUMNS } from '@routly/contract/plain';
import type { RanWidget, WidgetLayout } from '@/api';

/** A4 landscape, with the 10mm margin inside the sheet so the screen shows the page it will print. */
export const SHEET_MM = { w: 297, h: 210, pad: 10 };
/** One grid row on paper. Eight of them plus the page head is what fits above the bottom margin. */
export const ROW_MM = 19;
/** CSS says a millimetre is 96/25.4 pixels, which is how wide a sheet is on a screen. */
export const PX_PER_MM = 96 / 25.4;
export const SHEET_ROWS = 8;

/**
 * The widgets of one screen as the pages of one document. A widget whose bottom falls past the sheet
 * starts the next one instead of being cut in half, and each page gets its own y so the grid on it
 * starts at the top. A widget taller than a whole sheet is shortened to one, because paper has no
 * scrollbar.
 */
export function sheets(widgets: RanWidget[], rows = SHEET_ROWS): RanWidget[][] {
  const order = [...widgets].sort(
    (one, two) =>
      (one.layout?.y ?? 0) - (two.layout?.y ?? 0) || (one.layout?.x ?? 0) - (two.layout?.x ?? 0),
  );
  const pages: RanWidget[][] = [];
  let page: RanWidget[] = [];
  let top = 0;
  /// The bottom of the last widget placed, which is where a widget with no layout goes: a screen read
  /// without its definition — a shared link — carries none, and they would all sit on row 0 otherwise.
  let flow = 0;
  for (const widget of order) {
    const was: WidgetLayout = widget.layout ?? { x: 0, y: flow, w: GRID_COLUMNS, h: 4 };
    const h = Math.min(was.h, rows);
    if (was.y + h > top + rows) {
      if (page.length > 0) {
        pages.push(page);
        page = [];
      }
      top = was.y;
    }
    page.push({ ...widget, layout: { ...was, y: was.y - top, h } });
    flow = was.y + h;
  }
  if (page.length > 0) pages.push(page);
  return pages;
}
