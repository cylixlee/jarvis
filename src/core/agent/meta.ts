/** Human-readable tool names for the chat transcript (mirroring DevTools MCP). */
export const TOOL_LABELS: Record<string, string> = {
  list_pages: 'List pages',
  select_page: 'Select page',
  close_page: 'Close page',
  new_page: 'New page',
  navigate_page: 'Navigate',
  take_snapshot: 'Snapshot',
  click: 'Click',
  hover: 'Hover',
  fill: 'Fill',
  fill_form: 'Fill form',
  type_text: 'Type',
  press_key: 'Press key',
  drag: 'Drag',
  evaluate_script: 'Evaluate JS',
  take_screenshot: 'Screenshot',
  wait_for: 'Wait for',
};

export function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? name;
}

export function toolSummary(args: Record<string, unknown>): string {
  const order = ['uid', 'ref', 'from_uid', 'to_uid', 'key', 'value', 'text', 'url', 'type', 'function', 'pageId'];
  for (const key of order) {
    const value = args[key];
    if (value === undefined || value === '') continue;
    if (key === 'uid') return `uid=${String(value)}`;
    if (key === 'function') return String(value).slice(0, 60);
    if (key === 'text') return Array.isArray(value) ? value.join(', ') : String(value).slice(0, 60);
    return typeof value === 'string' ? value.slice(0, 60) : JSON.stringify(value);
  }
  const entries = Object.entries(args).filter(([, value]) => value !== undefined);
  if (entries.length === 0) return '';
  const [key, value] = entries[0]!;
  return `${key}=${typeof value === 'string' ? value.slice(0, 40) : JSON.stringify(value)}`;
}
