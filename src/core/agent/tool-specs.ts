/**
 * The browser tool names and their display labels.
 *
 * This module has no runtime dependencies on purpose: it is shared by the
 * offscreen engine (schemas), the service worker (routing) and the content
 * script (implementations), and a single import graph keeps the name list from
 * drifting between them.
 */

export const PAGE_TOOLS = [
  'take_snapshot',
  'click',
  'hover',
  'fill',
  'fill_form',
  'type_text',
  'press_key',
  'drag',
  'wait_for',
] as const;

export type PageToolName = (typeof PAGE_TOOLS)[number];

const PAGE_TOOL_SET: ReadonlySet<string> = new Set(PAGE_TOOLS);

export function isPageTool(name: string): name is PageToolName {
  return PAGE_TOOL_SET.has(name);
}

const LABELS = {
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
  type_text: 'Type text',
  press_key: 'Press key',
  drag: 'Drag',
  evaluate_script: 'Evaluate script',
  take_screenshot: 'Screenshot',
  wait_for: 'Wait for',
} as const;

export type BrowserToolName = keyof typeof LABELS;

export const TOOL_LABELS: Record<BrowserToolName, string> = LABELS;

export function toolLabel(name: string): string {
  return (LABELS as Record<string, string>)[name] ?? name;
}
