/**
 * Accessibility-style page snapshot.
 *
 * The tool interface (uid, roles, states, text format) mirrors Chrome DevTools
 * MCP, but this implementation reads the DOM directly from the content script
 * instead of driving the CDP accessibility tree. We are already inside the
 * page, so there is no reason to attach a debugger.
 */

interface SnapshotNode {
  uid?: string;
  role: string;
  name?: string;
  states: Record<string, string | number | boolean>;
  children: SnapshotNode[];
}

const CONTROLS = new Set([
  'button',
  'checkbox',
  'combobox',
  'listbox',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'radio',
  'searchbox',
  'slider',
  'spinbutton',
  'switch',
  'tab',
  'textbox',
  'treeitem',
]);

const LANDMARKS = new Set([
  'banner',
  'complementary',
  'contentinfo',
  'form',
  'main',
  'navigation',
  'region',
  'search',
]);

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'TITLE']);

const ROLE_BY_TAG: Record<string, string> = {
  a: 'link',
  article: 'article',
  aside: 'complementary',
  button: 'button',
  dialog: 'dialog',
  footer: 'contentinfo',
  form: 'form',
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  h5: 'heading',
  h6: 'heading',
  header: 'banner',
  img: 'image',
  li: 'listitem',
  main: 'main',
  nav: 'navigation',
  ol: 'list',
  option: 'option',
  select: 'combobox',
  summary: 'button',
  table: 'table',
  td: 'cell',
  textarea: 'textbox',
  th: 'columnheader',
  tr: 'row',
  ul: 'list',
};

const MAX_NODES = 2000;
const UID_ATTR = 'data-jarvis-uid';

const nodeUids = new WeakMap<Element, string>();
const uidElements = new Map<string, Element>();
let snapshotCounter = 0;
/** Global for one snapshot: a per-parent limit still lets huge pages explode. */
let nodeCount = 0;

function visible(element: Element): boolean {
  const rect = element.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return false;
  const style = getComputedStyle(element);
  if (style.visibility === 'hidden' || style.display === 'none') return false;
  if (Number(style.opacity) === 0) return false;
  return element.getAttribute('aria-hidden') !== 'true';
}

function isClickable(element: Element): boolean {
  if (element.hasAttribute('onclick')) return true;
  if (element.hasAttribute('tabindex') && element.getAttribute('tabindex') !== '-1') return true;
  return getComputedStyle(element).cursor === 'pointer';
}

function roleOf(element: Element): string | undefined {
  const explicit = element.getAttribute('role')?.trim();
  if (explicit) return explicit;
  const tag = element.tagName.toLowerCase();
  if (tag === 'a' && !element.hasAttribute('href')) return undefined;
  if (tag === 'input') {
    const type = (element as HTMLInputElement).type;
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    if (type === 'search') return 'searchbox';
    if (type === 'button' || type === 'submit' || type === 'reset') return 'button';
    if (type === 'range') return 'slider';
    if (type === 'number') return 'spinbutton';
    return 'textbox';
  }
  if (tag === 'select') return (element as HTMLSelectElement).multiple ? 'listbox' : 'combobox';
  if (tag === 'section') {
    return element.hasAttribute('aria-label') || element.hasAttribute('aria-labelledby')
      ? 'region'
      : undefined;
  }
  if (tag === 'iframe') return 'Iframe';
  const mapped = ROLE_BY_TAG[tag];
  if (mapped) return mapped;
  if (isClickable(element)) {
    // Do not wrap a clickable span inside a clickable card into a second button.
    const ancestor = element.parentElement?.closest(
      'button, a[href], [role="button"], [role="link"], [onclick], [tabindex]:not([tabindex="-1"])',
    );
    if (ancestor) return undefined;
    return 'button';
  }
  return undefined;
}

function textOf(element: Element): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function labelFor(element: Element): string {
  const aria = element.getAttribute('aria-label');
  if (aria?.trim()) return aria.trim();

  const labelledBy = element.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) return text;
  }

  const alt = element.getAttribute('alt');
  if (alt?.trim()) return alt.trim();

  const title = element.getAttribute('title');
  if (title?.trim()) return title.trim();

  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  ) {
    if (element.id) {
      const label = document.querySelector(`label[for="${CSS.escape(element.id)}"]`);
      const text = label?.textContent?.replace(/\s+/g, ' ').trim();
      if (text) return text;
    }
    const wrapping = element.closest('label')?.textContent?.replace(/\s+/g, ' ').trim();
    if (wrapping) return wrapping;
    if ('placeholder' in element && element.placeholder) return element.placeholder;
  }

  const tag = element.tagName.toLowerCase();
  // Only take name-from-content for roles where that is the accessible name,
  // and never for containers whose text is the whole page.
  if (tag === 'button' || tag === 'a' || tag === 'summary' || element.getAttribute('role') === 'button') {
    return textOf(element).slice(0, 120);
  }
  return '';
}

function stateOf(element: Element, role: string): Record<string, string | number | boolean> {
  const states: Record<string, string | number | boolean> = {};

  const disabled =
    (element as HTMLButtonElement).disabled ||
    element.getAttribute('aria-disabled') === 'true';
  if (disabled !== undefined && (disabled || element.hasAttribute('disabled') || element.hasAttribute('aria-disabled'))) {
    states.disabled = Boolean(disabled);
  }

  const expanded = element.getAttribute('aria-expanded');
  if (expanded !== null) states.expanded = expanded === 'true';

  const selected = element.getAttribute('aria-selected');
  if (selected !== null) states.selected = selected === 'true';

  const checked = element.getAttribute('aria-checked') ?? (element as HTMLInputElement).checked?.toString();
  if (checked !== undefined && checked !== null && role !== 'textbox') {
    states.checked = checked === 'mixed' ? 'mixed' : checked === 'true';
  }

  const pressed = element.getAttribute('aria-pressed');
  if (pressed !== null) states.pressed = pressed === 'true';

  if (element === document.activeElement) states.focused = true;
  if (element.getAttribute('aria-required') === 'true' || (element as HTMLInputElement).required) {
    states.required = true;
  }
  if (element.getAttribute('aria-readonly') === 'true' || (element as HTMLInputElement).readOnly) {
    states.readonly = true;
  }
  if (role === 'textbox' && (element instanceof HTMLTextAreaElement || element.getAttribute('contenteditable') === 'true')) {
    states.multiline = true;
  }
  if (role === 'heading') {
    const match = /^h([1-6])$/.exec(element.tagName.toLowerCase());
    if (match) states.level = Number(match[1]);
  }

  if (element instanceof HTMLInputElement) {
    if (element.type === 'password') states.value = element.value ? '***' : '';
    else if (element.type !== 'checkbox' && element.type !== 'radio') states.value = element.value.slice(0, 120);
  } else if (element instanceof HTMLTextAreaElement) {
    states.value = element.value.slice(0, 120);
  } else if (element instanceof HTMLSelectElement) {
    states.value = Array.from(element.selectedOptions)
      .map((option) => option.textContent?.trim() ?? '')
      .join(', ');
  } else if (element.getAttribute('contenteditable') === 'true') {
    states.value = (element.textContent ?? '').slice(0, 120);
  }

  if (element instanceof HTMLAnchorElement && element.href) states.url = element.href;
  if (element.hasAttribute('aria-haspopup')) states.haspopup = element.getAttribute('aria-haspopup') ?? 'true';
  if (role === 'dialog' && element.getAttribute('aria-modal') === 'true') states.modal = true;
  if (element.tagName.toLowerCase() === 'iframe') states.url = (element as HTMLIFrameElement).src;

  return states;
}

function assignUid(element: Element): string {
  let uid = nodeUids.get(element);
  if (!uid) {
    uid = `${snapshotCounter}_${uidElements.size}`;
    nodeUids.set(element, uid);
  }
  uidElements.set(uid, element);
  // The MAIN world (evaluate_script) can only see DOM attributes.
  element.setAttribute(UID_ATTR, uid);
  return uid;
}

function buildElementNode(element: Element, depth: number): SnapshotNode | null {
  if (depth > 60) return null;
  if (SKIP_TAGS.has(element.tagName.toUpperCase())) return null;
  if (!visible(element)) return null;

  // The root element becomes RootWebArea below; do not duplicate it here.
  if (element === document.documentElement || element === document.body) {
    return buildChildren(element, depth);
  }

  const role = roleOf(element);
  const name = labelFor(element);

  if (role) {
    const children = collapse(collectChildren(element, depth + 1));
    const states = stateOf(element, role);
    if (role === 'generic' && !name && Object.keys(states).length === 0) {
      return { role: 'generic', states: {}, children };
    }
    return {
      uid: assignUid(element),
      role,
      ...(name ? { name } : {}),
      states,
      children,
    };
  }

  const kids = collectChildren(element, depth + 1);
  if (kids.length === 0) return null;
  return { role: 'generic', states: {}, children: collapse(kids) };
}

function collapse(nodes: SnapshotNode[]): SnapshotNode[] {
  // Drop generic wrappers that carry no information.
  return nodes.flatMap((node) =>
    node.role === 'generic' && !node.name && !node.uid && Object.keys(node.states).length === 0
      ? node.children
      : [node],
  );
}

function collectChildren(element: Element, depth: number): SnapshotNode[] {
  const nodes: SnapshotNode[] = [];
  for (const child of Array.from(element.childNodes)) {
    if (nodeCount >= MAX_NODES) break;
    if (child.nodeType === Node.TEXT_NODE) {
      const text = (child.nodeValue ?? '').replace(/\s+/g, ' ').trim();
      if (text) {
        nodes.push({ role: 'StaticText', name: text.slice(0, 300), states: {}, children: [] });
        nodeCount += 1;
      }
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const node = buildElementNode(child as Element, depth);
    if (node) {
      nodes.push(node);
      nodeCount += 1;
    }
  }
  return nodes;
}

function buildChildren(element: Element, depth: number): SnapshotNode {
  return { role: 'generic', states: {}, children: collapse(collectChildren(element, depth)) };
}

function isInteresting(node: SnapshotNode): boolean {
  if (node.role === 'StaticText') return Boolean(node.name);
  if (node.role === 'generic' || node.role === 'none' || node.role === 'presentation') {
    return Boolean(node.name) || Object.keys(node.states).length > 0;
  }
  if (CONTROLS.has(node.role) || LANDMARKS.has(node.role)) return true;
  if (node.name) return true;
  return Object.keys(node.states).length > 0;
}

function prune(nodes: SnapshotNode[], verbose: boolean): SnapshotNode[] {
  if (verbose) return nodes;
  return nodes.flatMap((node) => {
    const children = prune(node.children, verbose);
    if (!isInteresting(node)) return children;
    return [{ ...node, children }];
  });
}

// --- formatting -----------------------------------------------------------

const BOOLEAN_LABELS: Record<string, string> = {
  disabled: 'disableable',
  expanded: 'expandable',
  focused: 'focusable',
  selected: 'selectable',
};

function hasRedundantTextChildren(node: SnapshotNode): boolean {
  if (!node.name || node.children.length === 0) return false;
  let text = '';
  for (const child of node.children) {
    if (child.role !== 'StaticText' || child.children.length > 0) return false;
    text += child.name ?? '';
  }
  return text.replace(/\s+/g, '') === node.name.replace(/\s+/g, '');
}

function attributesOf(node: SnapshotNode): string[] {
  const attributes: string[] = [];
  if (node.uid) attributes.push(`uid=${node.uid}`);
  if (node.role && node.role !== 'StaticText') {
    attributes.push(node.role === 'none' ? 'ignored' : node.role);
  }
  if (node.name) attributes.push(JSON.stringify(node.name));

  const isOption = node.role === 'option';
  for (const key of Object.keys(node.states).sort()) {
    const mapped = BOOLEAN_LABELS[key];
    if (mapped) attributes.push(mapped);
    const value = node.states[key];
    if (isOption && key === 'value' && value === node.name) continue;
    if (value === true) attributes.push(key);
    else if (value === false) continue;
    else if (typeof value === 'string' || typeof value === 'number') attributes.push(`${key}="${value}"`);
  }
  return attributes;
}

function formatNode(node: SnapshotNode, depth: number): string {
  const line = `${' '.repeat(depth * 2)}${attributesOf(node).join(' ')}\n`;
  if (hasRedundantTextChildren(node)) return line;
  let children = '';
  for (const child of node.children) children += formatNode(child, depth + 1);
  return line + children;
}

// --- public API -----------------------------------------------------------

export function takeSnapshot(verbose = false): string {
  snapshotCounter += 1;
  nodeCount = 0;
  uidElements.clear();
  document.querySelectorAll(`[${UID_ATTR}]`).forEach((element) => element.removeAttribute(UID_ATTR));

  const root: SnapshotNode = {
    uid: assignUid(document.documentElement),
    role: 'RootWebArea',
    name: document.title || location.href,
    states: { url: location.href },
    children: collapse(collectChildren(document.body ?? document.documentElement, 0)),
  };

  const nodes = prune([root], verbose);
  if (nodes.length === 0) return '(the page exposes no interesting elements)';
  return nodes.map((node) => formatNode(node, 0)).join('');
}

export function resolveUid(uid: string): Element {
  const element = uidElements.get(String(uid).trim());
  if (!element || !element.isConnected) {
    throw new Error(`No element with uid "${uid}". Take a new snapshot first.`);
  }
  return element;
}

export interface ElementRect {
  x: number;
  y: number;
  width: number;
  height: number;
  dpr: number;
}

export function rectOf(uid: string): ElementRect {
  const element = resolveUid(uid);
  element.scrollIntoView({ block: 'center', inline: 'center' });
  const rect = element.getBoundingClientRect();
  return {
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height,
    dpr: window.devicePixelRatio || 1,
  };
}
