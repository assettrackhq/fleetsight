// The MCP endpoint an assistant talks to: where it is and the config a client takes, each copied on
// a click, and its tools, folded until asked for.

import { type McpInfo, useLoad } from '@/api';
import { MetaBadge } from '@/components/domain/MetaBadge';
import { ChevronRight, FileText, Network } from '@/components/icons';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { RowSection, ValueRow } from '@/components/ui/setting-rows';
import { type Column, DataTable } from '@/components/ui/table';
import { ROLE_META } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';

const TOOL_COLUMNS: Column<McpInfo['tools'][number] & { id: string }>[] = [
  {
    key: 'name',
    header: m.settings_table_tool(),
    cell: (tool) => <code className="font-mono">{tool.name}</code>,
  },
  {
    key: 'does',
    header: m.common_table_description(),
    className: 'whitespace-normal text-muted-foreground',
    cell: (tool) => tool.does,
  },
  {
    key: 'needs',
    header: m.settings_term_role(),
    cell: (tool) => <MetaBadge map={ROLE_META} value={tool.needs} />,
  },
];

export function McpCard() {
  const { data, error } = useLoad<McpInfo>('/mcp');
  if (!data) return error ? <Problem error={error} /> : <Skeleton className="h-56 w-full" />;
  return (
    <>
      <RowSection title={m.settings_panel_mcp()}>
        <ValueRow
          icon={Network}
          label={m.settings_field_endpoint()}
          value={<span className="font-mono text-label">{data.endpoint}</span>}
          copy={data.endpoint}
        />
        <ValueRow
          icon={FileText}
          label={m.settings_field_client_config()}
          value="JSON"
          copy={data.snippet}
        />
      </RowSection>
      {/* Folded at first: the list is reference, read once, and would push the keys off screen. */}
      <Card className="overflow-hidden p-0">
        <details className="group/tools">
          <summary className="flex h-head summary-reset items-center gap-2 pr-4 pl-4 select-none hover:bg-muted group-open/tools:border-b group-open/tools:border-border focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
            <ChevronRight className="size-3.5 text-muted-foreground transition-transform group-open/tools:rotate-90" />
            <h3 className="text-body font-semibold">{m.settings_panel_mcp_tools()}</h3>
            <span className="tabular-nums text-label text-muted-foreground">
              {data.tools.length}
            </span>
          </summary>
          <DataTable
            dense
            rows={data.tools.map((tool) => ({ ...tool, id: tool.name }))}
            columns={TOOL_COLUMNS}
          />
        </details>
      </Card>
    </>
  );
}
