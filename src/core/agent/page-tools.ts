const REF_ATTR = 'data-jarvis-ref';

const INTERACTIVE = [
  'a[href]',
  'button',
  'input',
  'textarea',
  'select',
  'summary',
  '[role="button"]',
  '[role="link"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="switch"]',
  '[role="option"]',
  '[role="combobox"]',
  '[contenteditable="true"]',
  '[onclick]',
].join(',');

function visible(element: Element): boolean {
  const rect = element.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return false;
  const style = getComputedStyle(element);
  return style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
}

function labelOf(element: Element): string {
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
    const label = element.closest('label')?.textContent?.replace(/\s+/g, ' ').trim();
    if (label) return label;
    if ('placeholder' in element && element.placeholder) return element.placeholder;
  }
  const alt = element.getAttribute('alt');
  if (alt?.trim()) return alt.trim();
  const title = element.getAttribute('title');
  if (title?.trim()) return title.trim();
  const text = (element as HTMLElement).innerText ?? element.textContent ?? '';
  return text.replace(/\s+/g, ' ').trim().slice(0, 80);
}

function roleOf(element: Element): string {
  const explicit = element.getAttribute('role');
  if (explicit) return explicit;
  const tag = element.tagName.toLowerCase();
  if (tag === 'a') return 'link';
  if (tag === 'button') return 'button';
  if (tag === 'textarea') return 'textbox';
  if (tag === 'select') return 'combobox';
  if (tag === 'summary') return 'button';
  if (tag === 'input') {
    const type = (element as HTMLInputElement).type;
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    if (type === 'submit' || type === 'button' || type === 'reset') return 'button';
    if (type === 'search') return 'searchbox';
    return 'textbox';
  }
  return tag;
}

function currentValue(element: Element): string {
  if (element instanceof HTMLInputElement) {
    if (element.type === 'password') return element.value ? '***' : '';
    if (element.type === 'checkbox' || element.type === 'radio') {
      return element.checked ? 'checked' : 'unchecked';
    }
    return element.value;
  }
  if (element instanceof HTMLTextAreaElement) return element.value;
  if (element instanceof HTMLSelectElement) {
    return Array.from(element.selectedOptions)
      .map((option) => option.textContent?.trim() ?? '')
      .join(', ');
  }
  if (element.getAttribute('contenteditable') === 'true') return element.textContent ?? '';
  return '';
}

export function runSnapshot(): string {
  document.querySelectorAll(`[${REF_ATTR}]`).forEach((element) => element.removeAttribute(REF_ATTR));

  const lines: string[] = [];
  lines.push(`Page: ${document.title}`);
  lines.push(`URL: ${location.href}`);
  lines.push(
    `Scroll: ${Math.round(window.scrollY)} / ${Math.max(0, document.documentElement.scrollHeight - window.innerHeight)}`,
  );

  const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
    .filter(visible)
    .slice(0, 20)
    .map((heading) => `${heading.tagName.toLowerCase()}: ${(heading.textContent ?? '').replace(/\s+/g, ' ').trim()}`)
    .filter((line) => line.length > 4);
  if (headings.length > 0) {
    lines.push('', 'Headings:', ...headings);
  }

  const elements = Array.from(document.querySelectorAll(INTERACTIVE)).filter(
    (element) => visible(element) && element.getAttribute('aria-hidden') !== 'true',
  );

  lines.push('', 'Interactive elements:');
  if (elements.length === 0) {
    lines.push('(none)');
  }
  let ref = 0;
  for (const element of elements.slice(0, 400)) {
    ref += 1;
    const id = String(ref);
    element.setAttribute(REF_ATTR, id);
    const parts = [`[${id}]`, roleOf(element), JSON.stringify(labelOf(element))];
    const value = currentValue(element);
    if (value && !(element instanceof HTMLInputElement && element.type === 'password')) {
      parts.push(`value=${JSON.stringify(value.slice(0, 120))}`);
    }
    if ((element as HTMLButtonElement).disabled) parts.push('disabled');
    if (element.getAttribute('aria-expanded')) parts.push(`expanded=${element.getAttribute('aria-expanded')}`);
    if (element instanceof HTMLAnchorElement && element.href) {
      parts.push(`href=${JSON.stringify(element.href)}`);
    }
    lines.push(parts.join(' '));
  }
  return lines.join('\n');
}

function refElement(ref: string): Element {
  const clean = String(ref).replace(/[^\d]/g, '');
  const element = document.querySelector(`[${REF_ATTR}="${clean}"]`);
  if (!element) {
    throw new Error(`No element with ref ${ref}. Take a new snapshot first.`);
  }
  return element;
}

function describe(element: Element): string {
  return `${roleOf(element)} ${JSON.stringify(labelOf(element))}`;
}

export function runClick(ref: string): string {
  const element = refElement(ref);
  element.scrollIntoView({ block: 'center', inline: 'center' });
  (element as HTMLElement).click();
  return `Clicked ${describe(element)}.`;
}

export function runFill(ref: string, value: string): string {
  const element = refElement(ref);
  element.scrollIntoView({ block: 'center' });
  (element as HTMLElement).focus();

  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    const prototype =
      element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  } else if (element instanceof HTMLSelectElement) {
    const target = Array.from(element.options).find(
      (option) => option.value === value || option.textContent?.trim() === value,
    );
    if (!target) throw new Error(`No option matching ${JSON.stringify(value)}.`);
    element.value = target.value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    element.textContent = value;
    element.dispatchEvent(new InputEvent('input', { bubbles: true, data: value }));
  }
  return `Filled ${describe(element)} with ${JSON.stringify(value.slice(0, 80))}.`;
}

export function runPressKey(key: string): string {
  const target = (document.activeElement as HTMLElement | null) ?? document.body;
  const init: KeyboardEventInit = { key, bubbles: true, cancelable: true };
  target.dispatchEvent(new KeyboardEvent('keydown', init));
  target.dispatchEvent(new KeyboardEvent('keyup', init));
  if (key === 'Enter') {
    const form = (target as HTMLInputElement).form ?? target.closest('form');
    if (form) form.requestSubmit();
  }
  return `Pressed ${key}.`;
}

export function runHover(ref: string): string {
  const element = refElement(ref);
  element.scrollIntoView({ block: 'center' });
  const rect = element.getBoundingClientRect();
  const init = {
    bubbles: true,
    cancelable: true,
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
  };
  element.dispatchEvent(new MouseEvent('mouseover', init));
  element.dispatchEvent(new MouseEvent('mousemove', init));
  return `Hovered ${describe(element)}.`;
}

export function runScroll(direction: string, amount?: number): string {
  const step = amount && amount > 0 ? amount : Math.round(window.innerHeight * 0.85);
  if (direction === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
  else if (direction === 'bottom') window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  else window.scrollBy({ top: direction === 'up' ? -step : step, behavior: 'smooth' });
  return `Scrolled ${direction}.`;
}

export async function runWaitFor(text?: string, ms?: number): Promise<string> {
  const timeout = Math.min(Math.max(ms ?? 5_000, 100), 30_000);
  if (!text) {
    await new Promise((resolve) => setTimeout(resolve, timeout));
    return `Waited ${timeout}ms.`;
  }
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if ((document.body.innerText ?? '').includes(text)) {
      return `Found ${JSON.stringify(text)} after ${Date.now() - started}ms.`;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out after ${timeout}ms waiting for ${JSON.stringify(text)}.`);
}
