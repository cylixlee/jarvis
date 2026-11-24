/**
 * Solid store values are Proxy objects. Anything that crosses a structured-clone
 * boundary (BroadcastChannel, chrome.storage, IndexedDB) or that we hand to a
 * third-party library must be a plain object first.
 */
export function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
