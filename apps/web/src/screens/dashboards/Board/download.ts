import type { DashboardDefinition } from '@/api';

/**
 * The definition is the whole screen, so the export is the definition: a file another install can
 * read back without this one handing out anything of its own, which an id or a token would be.
 */
export function download(name: string, definition: DashboardDefinition) {
  const file = new Blob([JSON.stringify({ name, definition }, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${
    name
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-|-$/g, '')
      .toLowerCase() || 'dashboard'
  }.json`;
  link.click();
  URL.revokeObjectURL(url);
}
