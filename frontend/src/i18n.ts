import { createContext, useContext } from 'react';

/**
 * Interface language. Texts stay next to the code as pairs: tr('Русский', 'English').
 * The current language lives in a module variable (so plain helpers like format/validation can read it)
 * and in App state (so React re-renders the whole tree when it changes).
 */
export type Lang = 'ru' | 'en';
export const LANGS: { value: Lang; label: string }[] = [
  { value: 'ru', label: 'Русский' },
  { value: 'en', label: 'English' },
];

const STORAGE_KEY = 'honestprice.lang';

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'ru' || saved === 'en') return saved;
  } catch {
    /* storage unavailable */
  }
  return 'ru';
}

let current: Lang = initialLang();
applyToDocument(current);

function applyToDocument(lang: Lang) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.title =
    lang === 'en'
      ? 'HonestPrice — fair apartment prices in Tashkent'
      : 'HonestPrice — честная цена квартиры в Ташкенте';
}

export const getLang = (): Lang => current;

/** Switches the language for helpers; App must also update its state to re-render. */
export function setLang(lang: Lang) {
  current = lang;
  applyToDocument(lang);
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* storage unavailable */
  }
}

/** Picks the text for the current language. */
export const tr = (ru: string, en: string): string => (current === 'en' ? en : ru);

/** Locale for numbers and dates. */
export const locale = (): string => (current === 'en' ? 'en-US' : 'ru-RU');

export const LangContext = createContext<Lang>(current);
/** Subscribes a component to language changes; returns the current language. */
export const useLang = (): Lang => useContext(LangContext);

/** English labels for the enum values that /options returns in Russian. */
const EN_OPTION_LABELS: Record<string, Record<string, string>> = {
  property_types: { apartment: 'Apartment', house: 'House' },
  layouts: {
    studio: 'Studio',
    euro_2: 'Euro 1-bedroom (2 rooms)',
    euro_3: 'Euro 2-bedroom (3 rooms)',
    euro_4: 'Euro 3-bedroom (4 rooms)',
    separate: 'Separate rooms',
    adjacent: 'Adjoining rooms',
    adjacent_separate: 'Adjoining-separate',
    multilevel: 'Multi-level',
    malosemeyka: 'Small-family flat',
  },
  building_types: { panel: 'Panel', brick: 'Brick', monolith: 'Monolithic', block: 'Block', other: 'Other' },
  renovations: { needs_repair: 'Needs repair', cosmetic: 'Cosmetic', euro: 'Euro renovation', designer: 'Designer' },
  furnishings: { none: 'Unfurnished', partial: 'Partly furnished', full: 'Fully furnished' },
  bathroom_types: { separate: 'Separate', combined: 'Combined' },
  balcony_types: { none: 'None', balcony: 'Balcony', loggia: 'Loggia' },
  currencies: { USD: 'USD ($)', UZS: 'UZS (sum)' },
  districts: {
    almazar: 'Almazar district',
    bektemir: 'Bektemir district',
    chilanzar: 'Chilanzar district',
    mirabad: 'Mirabad district',
    mirzo_ulugbek: 'Mirzo Ulugbek district',
    sergeli: 'Sergeli district',
    shaykhantahur: 'Shaykhantahur district',
    uchtepa: 'Uchtepa district',
    yakkasaray: 'Yakkasaray district',
    yangi_tashkent: 'Yangi Tashkent district',
    yangihayot: 'Yangihayot district',
    yashnabad: 'Yashnabad district',
    yunusabad: 'Yunusabad district',
  },
};

/** Label of an option in the current language (the backend label is the Russian one). */
export function optionLabel(group: string, value: string, ruLabel: string): string {
  if (current !== 'en') return ruLabel;
  return EN_OPTION_LABELS[group]?.[value] ?? ruLabel;
}

/** Russian label → English label over all option groups (to translate values the backend formats in Russian). */
const RU_TO_EN = new Map<string, string>();
export function registerRussianLabels(groups: Record<string, { value: string; label: string }[] | unknown>) {
  for (const [group, opts] of Object.entries(groups)) {
    if (!Array.isArray(opts)) continue;
    for (const o of opts as { value: string; label: string }[]) {
      const en = EN_OPTION_LABELS[group]?.[o.value];
      if (en) RU_TO_EN.set(o.label, en);
    }
  }
}

/** Best-effort English for a factor value the backend formatted in Russian («45 м²», «3 из 9», «не указано»). */
export function translateValue(v: string): string {
  if (current !== 'en') return v;
  const known = RU_TO_EN.get(v);
  if (known) return known;
  return v
    .replace(/^не указано$/, 'not specified')
    .replace(/^частный дом$/, 'private house')
    .replace(/^да$/i, 'Yes')
    .replace(/^нет$/i, 'No')
    .replace(/^(\d+) из (\d+)$/, '$1 of $2')
    .replace(/^упомянуто в описании$/, 'mentioned in the description')
    .replace(/^(\d+) символов$/, '$1 characters')
    .replace(/^(\d+),(\d) км до центра$/, '$1.$2 km to the center')
    .replace(/^(\d+) эт\.$/, '$1 floors')
    .replace(/^м\. /, 'metro ')
    .replace(/ — ([\d.,]+) км$/, ' — $1 km')
    .replace(/ м²$/, ' m²')
    .replace(/ км$/, ' km')
    .replace(/ м$/, ' m')
    .replace(/ сот\.$/, ' ares');
}
