import { browser } from 'wxt/browser';
import { createSignal } from 'solid-js';
import { en, type MsgKey } from './messages/en';
import { zhCN } from './messages/zh-CN';

export type { MsgKey };

export type Locale = 'en' | 'zh-CN';

const catalogs: Record<Locale, Record<MsgKey, string>> = {
  en,
  'zh-CN': zhCN,
};

function detectLocale(): Locale {
  const ui = typeof browser !== 'undefined' ? browser.i18n.getUILanguage() : navigator.language;
  return ui.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}

const [locale, setLocaleSignal] = createSignal<Locale>(detectLocale());

export { locale };

export function resolveLocale(setting: 'auto' | Locale): Locale {
  return setting === 'auto' ? detectLocale() : setting;
}

export function applyLocale(setting: 'auto' | Locale): void {
  const next = resolveLocale(setting);
  setLocaleSignal(next);
  document.documentElement.lang = next;
}

export function t(key: MsgKey, params?: Record<string, string | number>): string {
  const dictionary = catalogs[locale()] ?? en;
  let value = dictionary[key] ?? en[key] ?? key;
  if (params) {
    for (const [name, replacement] of Object.entries(params)) {
      value = value.replaceAll(`{${name}}`, String(replacement));
    }
  }
  return value;
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

export function relativeTime(timestamp: number, now = Date.now()): string {
  const diffSeconds = Math.round((timestamp - now) / 1000);
  const abs = Math.abs(diffSeconds);
  if (abs < 60) return relative.format(diffSeconds, 'second');
  if (abs < 3600) return relative.format(Math.round(diffSeconds / 60), 'minute');
  if (abs < 86400) return relative.format(Math.round(diffSeconds / 3600), 'hour');
  if (abs < 86400 * 30) return relative.format(Math.round(diffSeconds / 86400), 'day');
  return new Date(timestamp).toLocaleDateString();
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat(undefined, { notation: value >= 10000 ? 'compact' : 'standard' }).format(value);
}
