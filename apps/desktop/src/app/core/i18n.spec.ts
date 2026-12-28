import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chooseLanguage,
  deviceLanguage,
  initializeLanguage,
  languageChoice,
  locale,
  translate,
} from './i18n';
import de from './locales/de.json';
import es from './locales/es.json';
import fr from './locales/fr.json';
import itMessages from './locales/it.json';
import nl from './locales/nl.json';
import pt from './locales/pt.json';

const catalogs = { fr, de, es, it: itMessages, nl, pt };
const boardStatus = /\b(?:Backlog|To do|In progress|Review|Done|Blocked)\b/g;
const ordinaryWording = new Set([
  'Already configured · Review in Marketplace',
  'Done, I am signed in',
  'Installing adds a shared server. Review its access and finish signing in under Manage.',
  'Open an agent’s Routines tab and choose a schedule. Review its runs and follow background work from the running badge.',
  'Review actions in chat by turning off Autonomous in Settings. You can also pair a phone and check token usage there.',
  'Review potential savings',
  'Review routine',
  'Review server update',
  'Review setup',
  'Review the request in chat',
  'Review the saved dependencies before running this card.',
  'Review the shared template before installing.',
  'Review your setup',
  'Review · ',
  'Review ›',
  'Runs may spend tokens. Review the instructions and steps before approving.',
  '· Review access in Marketplace.',
]);

describe('interface languages', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await chooseLanguage('en');
    localStorage.removeItem('fauve.language');
  });

  it('resolves regional variants in order and falls back to English', () => {
    expect(deviceLanguage(['ja-JP', 'fr-CA', 'de-DE'])).toBe('fr');
    expect(deviceLanguage(['PT_pt'])).toBe('pt');
    expect(deviceLanguage(['en-GB', 'fr'])).toBe('en');
    expect(deviceLanguage(['unknown', 'constructor'])).toBe('en');
    expect(deviceLanguage([])).toBe('en');
  });

  it('restores a local choice before rendering and can return to the device language', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['de-AT']);
    localStorage.setItem('fauve.language', 'fr');
    await initializeLanguage();
    expect(document.documentElement.lang).toBe('fr');
    expect(translate('Settings')).toBe('Paramètres');
    await chooseLanguage('auto');
    expect(localStorage.getItem('fauve.language')).toBeNull();
    expect(locale()).toBe('de');
    expect(languageChoice()).toBe('auto');
    expect(translate('Settings')).toBe('Einstellungen');
    localStorage.setItem('fauve.language', 'toString');
    await initializeLanguage();
    expect(locale()).toBe('de');
  });

  it('uses the last choice even if a previous chunk is still loading', async () => {
    await Promise.all([chooseLanguage('it'), chooseLanguage('en')]);
    await chooseLanguage('not-a-language');
    expect(languageChoice()).toBe('en');
    expect(translate('Settings')).toBe('Settings');
    expect(document.documentElement.lang).toBe('en');
  });

  it('keeps content and board statuses intact when storage is disabled', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('disabled');
    });
    await chooseLanguage('fr');
    expect(translate('Move to {0}', 'Review')).toBe('Déplacer vers Review');
    expect(translate('Move to {0}', 'Done')).toBe('Déplacer vers Done');
    expect(translate('Message {0}', 'Settings $& {0}')).toBe('Écrire à Settings $& {0}');
  });

  it('names board waves "vagues" in French', async () => {
    await chooseLanguage('fr');
    expect(translate('Auto-run waves')).toBe('Auto-run par vagues');
    expect(translate('Wave {0}', 1)).toBe('Vague 1');
    const mistranslated = Object.entries(fr).filter(
      ([key, text]) => /\bwaves?\b/i.test(key) && /\b(?:ondes?|courage)\b/i.test(text),
    );
    expect(mistranslated).toEqual([]);
  });

  it('shows the plain English word for a message with a context', async () => {
    expect(translate('Archive|action')).toBe('Archive');
    expect(translate('Archive|title')).toBe('Archive');
    expect(translate('None|routine')).toBe('None');
    await chooseLanguage('fr');
    await chooseLanguage('en');
    expect(translate('is|value')).toBe('is');
  });

  it('gives each meaning of a shared English word its own translation', async () => {
    await chooseLanguage('fr');
    expect(translate('Archive|action')).toBe('Archiver');
    expect(translate('Archive|title')).toBe('Archives');
    expect(translate('Finish|action')).toBe('Terminer');
    expect(translate('Finish|surface')).toBe('Finition');
    expect(translate('Type|action')).toBe('Saisir');
    expect(translate('Type|field')).toBe('Type');
    expect(translate('Read|action')).toBe('Lire');
    expect(translate('Read|state')).toBe('Lu');
    expect(translate('Open|action')).toBe('Ouvrir');
    expect(translate('Open|state')).toBe('Ouvert');
    expect(translate('None|routine')).toBe('Aucune');
    expect(translate('None|tool')).toBe('Aucun');
    expect(translate('is|answering')).toBe('est');
    expect(translate('is|value')).toBe('vaut');
  });

  it('leaves no shared word without its context', () => {
    const split = ['Archive', 'Finish', 'Type', 'Read', 'Open', 'None', 'is'];
    for (const [language, catalog] of Object.entries(catalogs))
      expect(
        split.filter((word) => Object.hasOwn(catalog, word)),
        language,
      ).toEqual([]);
  });

  it('keeps the HTTP header examples literal in each catalog', () => {
    for (const [language, catalog] of Object.entries(catalogs))
      expect([catalog['Authorization'], catalog['Bearer …']], language).toEqual([
        'Authorization',
        'Bearer …',
      ]);
  });

  it('uses the current terminology in English and every translation', () => {
    const obsolete = /g[oó]lem/i;
    expect(Object.keys(fr).filter((key) => obsolete.test(key))).toEqual([]);
    for (const [language, catalog] of Object.entries(catalogs)) {
      expect(
        Object.values(catalog).filter((text) => obsolete.test(text)),
        language,
      ).toEqual([]);
    }
  });

  it('exempts only existing messages from the board status rule', () => {
    expect([...ordinaryWording].filter((key) => !Object.hasOwn(fr, key))).toEqual([]);
  });

  it('keeps the same messages, parameters and board terms in each catalog', () => {
    const keys = Object.keys(fr).sort();
    const tokens = (s: string) => s.match(/\{\d+\}/g)?.sort() ?? [];
    for (const [language, catalog] of Object.entries(catalogs)) {
      expect(Object.keys(catalog).sort(), language).toEqual(keys);
      const invalid = Object.entries(catalog).filter(
        ([key, text]) =>
          !text.trim() ||
          tokens(text).join('|') !== tokens(key).join('|') ||
          (!ordinaryWording.has(key) &&
            (key.match(boardStatus) ?? []).some((term) => !text.includes(term))),
      );
      expect(invalid, language).toEqual([]);
    }
  });
});
