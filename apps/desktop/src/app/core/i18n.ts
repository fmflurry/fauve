import { computed, signal } from '@angular/core';

// The English source messages double as keys and as the offline fallback.
// Each translation is a separate, content-hashed chunk of the same app build.
const catalogs = {
  en: async () => ({}),
  de: async () => (await import('./locales/de.json')).default,
  es: async () => (await import('./locales/es.json')).default,
  fr: async () => (await import('./locales/fr.json')).default,
  it: async () => (await import('./locales/it.json')).default,
  nl: async () => (await import('./locales/nl.json')).default,
  pt: async () => (await import('./locales/pt.json')).default,
};
type Language = keyof typeof catalogs;
type Choice = Language | 'auto';
type Catalog = Readonly<Record<string, string>>;
export const languages: Record<Language, string> = {
  de: 'Deutsch',
  en: 'English',
  es: 'Español',
  fr: 'Français',
  it: 'Italiano',
  nl: 'Nederlands',
  pt: 'Português',
};

const storageKey = 'fauve.language';
const active = signal<{ choice: Choice; language: Language; messages: Catalog }>({
  choice: 'auto',
  language: 'en',
  messages: {},
});
export const languageChoice = computed(() => active().choice);
export const locale = computed(() => active().language);
export const languageError = signal(false);
let request = 0;

function supported(code: string): code is Language {
  return Object.hasOwn(languages, code);
}

export function deviceLanguage(preferred: readonly string[]): Language {
  for (const tag of preferred) {
    const code = tag.toLowerCase().split(/[-_]/)[0];
    if (supported(code)) return code;
  }
  return 'en';
}

export async function initializeLanguage(): Promise<void> {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(storageKey);
  } catch {
    // Private browsing may disable storage.
  }
  await activate(saved && supported(saved) ? saved : 'auto', false);
}

export async function chooseLanguage(choice: string | null): Promise<void> {
  if (choice && (choice === 'auto' || supported(choice))) await activate(choice, true);
}

async function activate(choice: Choice, save: boolean): Promise<void> {
  const ticket = ++request;
  const language =
    choice === 'auto'
      ? deviceLanguage(navigator.languages.length ? navigator.languages : [navigator.language])
      : choice;
  languageError.set(false);
  let messages: Catalog;
  try {
    messages = await catalogs[language]();
  } catch {
    // A PWA may be offline or still using a build replaced by a gateway update.
    if (request === ticket) languageError.set(true);
    return;
  }
  if (request !== ticket) return;
  active.set({ choice, language, messages });
  document.documentElement.lang = language;
  if (save) {
    try {
      if (choice === 'auto') localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, choice);
    } catch {
      // The choice still applies to this session.
    }
  }
}

export type Message = keyof typeof import('./locales/fr.json');

/**
 * Only UI literals belong here. Values are inserted once, as plain text, in locale order.
 * A `|context` suffix separates two meanings of one English word and is never displayed.
 */
export function translate(message: Message, ...values: unknown[]): string {
  const { messages } = active();
  const text = Object.hasOwn(messages, message)
    ? messages[message]
    : message.replace(/\|[a-z]+$/, '');
  return values.length
    ? text.replace(/\{(\d+)\}/g, (_, index: string) => String(values[Number(index)] ?? ''))
    : text;
}
