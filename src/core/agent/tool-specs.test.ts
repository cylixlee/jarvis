import { describe, expect, it } from 'vitest';
import { PAGE_TOOLS, TOOL_LABELS, isPageTool, toolLabel } from './tool-specs';

describe('tool specs', () => {
  it('labels every page tool', () => {
    for (const name of PAGE_TOOLS) {
      expect(TOOL_LABELS[name]).toBeTruthy();
    }
  });

  it('recognises page tools and nothing else', () => {
    expect(isPageTool('click')).toBe(true);
    expect(isPageTool('take_snapshot')).toBe(true);
    // Service-worker-only tools must not be forwarded to the content script.
    expect(isPageTool('list_pages')).toBe(false);
    expect(isPageTool('history')).toBe(false);
    expect(isPageTool('nope')).toBe(false);
  });

  it('falls back to the raw name for unknown tools', () => {
    expect(toolLabel('click')).toBe('Click');
    expect(toolLabel('unknown_tool')).toBe('unknown_tool');
  });
});
