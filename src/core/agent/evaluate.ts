import { browser } from 'wxt/browser';
import { assertControllable, ensurePageReady } from './tab-session';

/**
 * `evaluate_script` runs in the page's MAIN world, because MV3 forbids `eval` in
 * extension contexts and the point of the tool is to see the page's own globals.
 * `evaluateInPage` is serialized by the browser, so it must stay self-contained:
 * no imports, no closures over module scope.
 */
function evaluateInPage(
  source: string,
  uids: string[],
  format: string,
):
  | { __jarvisValue?: string; __jarvisError?: string }
  | Promise<{ __jarvisValue?: string; __jarvisError?: string }> {
  const elements: Element[] = [];
  for (const uid of uids) {
    const found = document.querySelector(`[data-jarvis-uid="${uid}"]`);
    if (!found) {
      return { __jarvisError: `No element with uid "${uid}". Take a new snapshot first.` };
    }
    elements.push(found);
  }
  try {
    const code = format === 'script' ? `(async () => { ${source}\n})()` : `(${source})`;
    const invocation = (0, eval)(code) as unknown;
    const value =
      format === 'script'
        ? invocation
        : (invocation as (...args: Element[]) => unknown)(...elements);
    return Promise.resolve(value).then(
      (resolved) => {
        if (resolved === undefined) return { __jarvisValue: 'undefined' };
        if (typeof resolved === 'string') return { __jarvisValue: resolved };
        try {
          return { __jarvisValue: JSON.stringify(resolved, null, 2) };
        } catch {
          return { __jarvisValue: String(resolved) };
        }
      },
      (error: unknown) => ({
        __jarvisError: String((error as Error | undefined)?.message ?? error),
      }),
    );
  } catch (error) {
    return { __jarvisError: String((error as Error | undefined)?.message ?? error) };
  }
}

export async function evaluateScript(
  tabId: number,
  args: Record<string, unknown>,
): Promise<string> {
  await assertControllable(tabId);
  await ensurePageReady(tabId);
  const results = await browser.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    args: [
      String(args.function ?? ''),
      Array.isArray(args.args) ? (args.args as string[]).map(String) : [],
      String(args.format ?? 'function'),
    ],
    func: evaluateInPage,
  });
  const result = results?.[0]?.result as
    | { __jarvisValue?: string; __jarvisError?: string }
    | undefined;
  if (!result) throw new Error('The page returned no result.');
  if (result.__jarvisError) throw new Error(result.__jarvisError);
  return result.__jarvisValue ?? '';
}
