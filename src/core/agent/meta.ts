/** Human-readable tool names for the chat transcript. */
export const TOOL_LABELS: Record<string, string> = {
  list_pages: 'List tabs',
  select_page: 'Switch tab',
  new_page: 'Open tab',
  close_page: 'Close tab',
  navigate_page: 'Navigate',
  take_snapshot: 'Snapshot',
  get_page_text: 'Read page',
  click: 'Click',
  fill: 'Fill',
  press_key: 'Press key',
  hover: 'Hover',
  scroll: 'Scroll',
  wait_for: 'Wait',
  take_screenshot: 'Screenshot',
};

export function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? name;
}

export function toolSummary(args: Record<string, unknown>): string {
  const entries = Object.entries(args).filter(
    ([key, value]) => key !== 'pageId' && value !== undefined && value !== '',
  );
  if (entries.length === 0) return '';
  const [key, value] = entries[0]!;
  if (key === 'ref') return `#${String(value)}`;
  return typeof value === 'string' ? value : JSON.stringify(value);
}
