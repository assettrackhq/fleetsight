// The tool list lives in @fleetsight-core/contract, so the server, the skill document and any other
// client read one list. This file is where the server names it.

export { MCP_TOOLS as TOOLS, type McpTool as ToolSpec } from '@fleetsight-core/contract';
