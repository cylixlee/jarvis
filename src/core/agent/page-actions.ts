import { resolveUid } from './page-snapshot';

/** DOM-side implementations of the DevTools MCP tools. */

function resolve(uid: string): Element {
  return resolveUid(uid);
}

function mouseInit(element: Element, count = 1): MouseEventInit {
  const rect = element.getBoundingClientRect();
  return {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    button: 0,
    buttons: count,
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
    detail: count,
  };
}

function pointerInit(init: MouseEventInit): PointerEventInit {
  return { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true };
}

function activate(element: Element): void {
  element.scrollIntoView({ block: 'center', inline: 'center' });
  (element as HTMLElement).focus?.({ preventScroll: true });
}

function press(element: Element, count = 1): void {
  const init = mouseInit(element, count);
  const pointer = pointerInit(init);
  element.dispatchEvent(new PointerEvent('pointerover', pointer));
  element.dispatchEvent(new MouseEvent('mouseover', init));
  element.dispatchEvent(new PointerEvent('pointerenter', pointer));
  element.dispatchEvent(new MouseEvent('mouseenter', init));
  element.dispatchEvent(new PointerEvent('pointerdown', pointer));
  element.dispatchEvent(new MouseEvent('mousedown', init));
  element.dispatchEvent(new PointerEvent('pointerup', { ...pointer, buttons: 0 }));
  element.dispatchEvent(new MouseEvent('mouseup', { ...init, buttons: 0 }));
  // Native activation also runs the default action for links/buttons.
  (element as HTMLElement).click();
  if (count > 1) {
    element.dispatchEvent(new MouseEvent('dblclick', { ...init, buttons: 0, detail: 2 }));
  }
}

export function click(uid: string, dblClick = false): string {
  const element = resolve(uid);
  activate(element);
  press(element, dblClick ? 2 : 1);
  return 'Successfully clicked on the element';
}

export function hover(uid: string): string {
  const element = resolve(uid);
  element.scrollIntoView({ block: 'center', inline: 'center' });
  const init = mouseInit(element);
  element.dispatchEvent(new PointerEvent('pointerover', pointerInit(init)));
  element.dispatchEvent(new MouseEvent('mouseover', init));
  element.dispatchEvent(new PointerEvent('pointermove', pointerInit(init)));
  element.dispatchEvent(new MouseEvent('mousemove', init));
  return 'Successfully hovered over the element';
}

function setNativeValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const prototype =
    element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  if (setter) setter.call(element, value);
  else element.value = value;
}

function fireInput(element: Element): void {
  element.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

function isToggle(element: Element): boolean {
  if (element instanceof HTMLInputElement) {
    return element.type === 'checkbox' || element.type === 'radio';
  }
  const role = element.getAttribute('role');
  return role === 'checkbox' || role === 'radio' || role === 'switch';
}

function checkedOf(element: Element): boolean {
  if (element instanceof HTMLInputElement) return element.checked;
  return element.getAttribute('aria-checked') === 'true';
}

function setToggle(element: Element, value: boolean): void {
  if (element instanceof HTMLInputElement) {
    if (element.checked !== value) {
      press(element);
      if (element.checked !== value) {
        element.checked = value;
        fireInput(element);
      }
    }
    return;
  }
  if (checkedOf(element) !== value) press(element);
}

function selectOption(element: Element, value: string): boolean {
  if (!(element instanceof HTMLSelectElement)) {
    // ARIA listbox: click the option whose name matches.
    const options = Array.from(element.querySelectorAll('[role="option"], option'));
    const option = options.find(
      (candidate) =>
        candidate.getAttribute('data-value') === value ||
        (candidate.textContent ?? '').trim() === value,
    );
    if (option) {
      press(option);
      return true;
    }
    return false;
  }
  const option = Array.from(element.options).find(
    (candidate) => candidate.value === value || (candidate.textContent ?? '').trim() === value,
  );
  if (!option) return false;
  element.value = option.value;
  fireInput(element);
  return true;
}

function fillOne(uid: string, value: string): void {
  const element = resolve(uid);
  activate(element);

  if (isToggle(element)) {
    if (!['true', 'false'].includes(value)) {
      throw new Error('Checkboxes, radio buttons and switches require "true" or "false".');
    }
    setToggle(element, value === 'true');
    return;
  }

  if (element instanceof HTMLSelectElement || element.getAttribute('role') === 'listbox' || element.getAttribute('role') === 'combobox') {
    if (selectOption(element, value)) return;
  }

  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    setNativeValue(element, value);
    fireInput(element);
    return;
  }

  if (element.getAttribute('contenteditable') === 'true') {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    if (!document.execCommand('insertText', false, value)) {
      element.textContent = value;
      fireInput(element);
    }
    return;
  }

  if (element.getAttribute('role') === 'combobox') {
    press(element);
    document.execCommand('insertText', false, value);
    return;
  }

  throw new Error('This element cannot be filled.');
}

export function fill(uid: string, value: string): string {
  fillOne(uid, value);
  return 'Successfully filled out the element';
}

export function fillForm(elements: Array<{ uid: string; value: string }>): string {
  for (const element of elements) fillOne(element.uid, element.value);
  return 'Successfully filled out the form';
}

const KEY_CODES: Record<string, { code: string; keyCode: number }> = {
  Enter: { code: 'Enter', keyCode: 13 },
  Tab: { code: 'Tab', keyCode: 9 },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', keyCode: 46 },
  Escape: { code: 'Escape', keyCode: 27 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  PageDown: { code: 'PageDown', keyCode: 34 },
  ' ': { code: 'Space', keyCode: 32 },
};

const MODIFIERS: Record<string, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };

function keyInfo(key: string): { code: string; keyCode: number } {
  const named = KEY_CODES[key];
  if (named) return named;
  if (key.length === 1) {
    const upper = key.toUpperCase();
    const isLetter = /^[A-Z]$/.test(upper);
    return {
      code: isLetter ? `Key${upper}` : /^[0-9]$/.test(key) ? `Digit${key}` : key,
      keyCode: isLetter ? upper.charCodeAt(0) : key.charCodeAt(0),
    };
  }
  return { code: key, keyCode: 0 };
}

export function pressKey(combination: string): string {
  const parts = combination.split('+').map((part) => part.trim()).filter(Boolean);
  const key = parts.pop() ?? '';
  let modifiers = 0;
  for (const part of parts) {
    const name = part === 'Ctrl' ? 'Control' : part === 'Cmd' || part === 'Command' ? 'Meta' : part;
    modifiers |= MODIFIERS[name] ?? 0;
  }
  const info = keyInfo(key);
  return dispatchKey(key, info.code, info.keyCode, modifiers);
}

function dispatchKey(key: string, code: string, keyCode: number, modifiers: number): string {
  const target = (document.activeElement as HTMLElement | null) ?? document.body;
  const init: KeyboardEventInit = {
    key,
    code,
    keyCode,
    which: keyCode,
    bubbles: true,
    cancelable: true,
    composed: true,
    ctrlKey: Boolean(modifiers & 2),
    shiftKey: Boolean(modifiers & 8),
    altKey: Boolean(modifiers & 1),
    metaKey: Boolean(modifiers & 4),
  } as KeyboardEventInit;

  const down = new KeyboardEvent('keydown', init);
  const allowed = target.dispatchEvent(down);
  if (key.length === 1 && !modifiers) {
    target.dispatchEvent(new KeyboardEvent('keypress', init));
  }
  target.dispatchEvent(new KeyboardEvent('keyup', init));

  // Synthetic key events never trigger default actions; emulate the two that matter.
  if (allowed && key === 'Enter' && !modifiers) {
    const form = (target as HTMLInputElement).form ?? target.closest('form');
    if (form) form.requestSubmit();
    else if (target instanceof HTMLTextAreaElement) {
      // Chat inputs often rely on the page handler; nothing else to do.
    }
  }
  return `Pressed the ${key} key`;
}

export function typeText(text: string, submitKey?: string): string {
  const target = document.activeElement as HTMLElement | null;
  if (!target) throw new Error('Focus an input first.');
  target.scrollIntoView({ block: 'center' });

  const inserted = document.execCommand('insertText', false, text);
  if (!inserted) {
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      const next = `${target.value}${text}`;
      setNativeValue(target, next);
      fireInput(target);
    } else if (target.getAttribute('contenteditable') === 'true') {
      target.textContent = `${target.textContent ?? ''}${text}`;
      fireInput(target);
    } else {
      throw new Error('The focused element does not accept text.');
    }
  }

  if (submitKey) pressKey(submitKey);
  return `Typed text "${text}${submitKey ? ` + ${submitKey}` : ''}"`;
}

export function drag(fromUid: string, toUid: string): string {
  const from = resolve(fromUid);
  const to = resolve(toUid);
  from.scrollIntoView({ block: 'center', inline: 'center' });
  const start = mouseInit(from);
  const end = mouseInit(to);

  const data = new DataTransfer();
  from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: data }));
  for (const type of ['dragenter', 'dragover']) {
    to.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
  }
  to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
  from.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: data }));

  // Pointer-based drag implementations (sortable lists, sliders).
  from.dispatchEvent(new PointerEvent('pointerdown', pointerInit({ ...start, buttons: 1 })));
  from.dispatchEvent(new MouseEvent('mousedown', { ...start, buttons: 1 }));
  for (let step = 1; step <= 10; step += 1) {
    const x = (start.clientX ?? 0) + (((end.clientX ?? 0) - (start.clientX ?? 0)) * step) / 10;
    const y = (start.clientY ?? 0) + (((end.clientY ?? 0) - (start.clientY ?? 0)) * step) / 10;
    to.dispatchEvent(new PointerEvent('pointermove', { ...pointerInit(start), clientX: x, clientY: y, buttons: 1 }));
    to.dispatchEvent(new MouseEvent('mousemove', { ...start, clientX: x, clientY: y, buttons: 1 }));
  }
  to.dispatchEvent(new PointerEvent('pointerup', { ...pointerInit(end), buttons: 0 }));
  to.dispatchEvent(new MouseEvent('mouseup', { ...end, buttons: 0 }));
  return 'Successfully dragged the element';
}

export async function waitFor(texts: string[], timeout = 10_000, mustBeVisible = false): Promise<string> {
  const started = Date.now();
  const matches = () => {
    if (!mustBeVisible) {
      const body = document.body?.innerText ?? '';
      return texts.some((text) => body.includes(text));
    }
    const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const value = node.nodeValue ?? '';
      if (!texts.some((text) => value.includes(text))) continue;
      const parent = node.parentElement;
      if (!parent) continue;
      const style = getComputedStyle(parent);
      const rect = parent.getBoundingClientRect();
      if (style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 1 && rect.height > 1) {
        return true;
      }
    }
    return false;
  };

  while (Date.now() - started < timeout) {
    if (matches()) return `Element matching one of ${JSON.stringify(texts)} found.`;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    `Timed out after ${timeout}ms waiting for ${JSON.stringify(texts)}. Matching is case-sensitive; try a shorter substring.`,
  );
}
