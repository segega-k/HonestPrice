import type { Layout, OptionsResponse } from '@contract';
import type { FormState } from './components/ApartmentForm';

/**
 * Client-side mirror of the backend rules (backend/src/estimate/estimate.dto.ts +
 * EstimateService.checkConsistency). The backend stays the source of truth: anything
 * missed here still comes back as a 400 and is shown under the form.
 */
export type FormErrors = Partial<Record<keyof FormState, string>>;

interface NumRule {
  label: string; // short name for the "why is submit disabled" summary
  min: number;
  max: number;
  int?: boolean;
  unit?: string;
}

export const NUM_RULES = {
  rooms: { label: 'комнаты', min: 1, max: 10, int: true },
  total_area: { label: 'общая площадь', min: 10, max: 500, unit: 'м²' },
  floor: { label: 'этаж', min: 1, max: 60, int: true },
  floors_total: { label: 'этажность', min: 1, max: 60, int: true },
  land_area: { label: 'участок', min: 0.5, max: 100, unit: 'сот.' },
  living_area: { label: 'жилая площадь', min: 5, max: 400, unit: 'м²' },
  kitchen_area: { label: 'кухня', min: 2, max: 100, unit: 'м²' },
  year_built: { label: 'год постройки', min: 1900, max: 2030, int: true },
  bathrooms_count: { label: 'санузлы', min: 1, max: 5, int: true },
} satisfies Partial<Record<keyof FormState, NumRule>>;

type NumField = keyof typeof NUM_RULES;

const fmt = (n: number) => n.toLocaleString('ru-RU');

function checkNumber(raw: string, rule: NumRule): string | null {
  const n = Number(raw.replace(',', '.'));
  if (!Number.isFinite(n)) return 'Введите число';
  if (rule.int && !Number.isInteger(n)) return 'Введите целое число';
  if (n < rule.min || n > rule.max) {
    return `Допустимо от ${fmt(rule.min)} до ${fmt(rule.max)}${rule.unit ? ' ' + rule.unit : ''}`;
  }
  return null;
}

export const parseNum = (s: string): number | null => {
  const t = s.trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/** Fields required for the given property type. */
export function requiredFields(f: FormState): NumField[] {
  return f.property_type === 'apartment'
    ? ['rooms', 'total_area', 'floor', 'floors_total']
    : ['rooms', 'total_area', 'floors_total'];
}

/** Fields that only apply to one property type; values for the other type are ignored. */
const APARTMENT_ONLY: (keyof FormState)[] = ['floor', 'layout', 'balcony', 'is_new_building', 'has_elevator'];
const HOUSE_ONLY: (keyof FormState)[] = ['land_area'];

export function isApplicable(f: FormState, k: keyof FormState): boolean {
  if (f.property_type === 'apartment') return !HOUSE_ONLY.includes(k);
  return !APARTMENT_ONLY.includes(k);
}

export function validate(f: FormState, options: OptionsResponse | null): FormErrors {
  const errors: FormErrors = {};
  const required = requiredFields(f);

  for (const k of Object.keys(NUM_RULES) as NumField[]) {
    if (!isApplicable(f, k)) continue;
    const raw = f[k].trim();
    if (raw === '') {
      if (required.includes(k)) errors[k] = 'Обязательное поле';
      continue;
    }
    const msg = checkNumber(raw, NUM_RULES[k]);
    if (msg) errors[k] = msg;
  }

  const rooms = parseNum(f.rooms);
  const total = parseNum(f.total_area);
  const floor = parseNum(f.floor);
  const floorsTotal = parseNum(f.floors_total);
  const living = parseNum(f.living_area);
  const kitchen = parseNum(f.kitchen_area);

  if (f.property_type === 'apartment' && !errors.floor && !errors.floors_total) {
    if (floor != null && floorsTotal != null && floor > floorsTotal) {
      errors.floor = `Этаж не может быть больше этажности дома (${floorsTotal})`;
    }
  }

  if (!errors.living_area && !errors.kitchen_area && !errors.total_area && total != null) {
    const parts = (living ?? 0) + (kitchen ?? 0);
    if (parts > total) {
      const msg = `Жилая площадь + кухня (${fmt(parts)} м²) больше общей (${fmt(total)} м²)`;
      if (living != null) errors.living_area = msg;
      else errors.kitchen_area = msg;
    }
  }

  if (!errors.rooms && !errors.total_area && rooms != null && total != null && total / rooms < 8) {
    errors.total_area = 'Слишком маленькая площадь для такого числа комнат (меньше 8 м² на комнату)';
  }

  if (f.property_type === 'apartment' && f.layout && !errors.rooms && rooms != null) {
    const layoutRooms = (options?.layout_rooms ?? {})[f.layout as Layout];
    if (layoutRooms != null && layoutRooms !== rooms) {
      const name = options?.layouts.find((l) => l.value === f.layout)?.label ?? f.layout;
      errors.rooms = `Планировка «${name}» означает ${layoutRooms} комн.`;
    }
  }

  if (f.offered_amount.trim() !== '') {
    const amount = parseNum(f.offered_amount);
    if (amount == null) errors.offered_amount = 'Введите число';
    else if (amount <= 0) errors.offered_amount = 'Цена должна быть больше нуля';
  }

  return errors;
}

/** One short sentence explaining why the form cannot be submitted, or null. */
export function blockReason(f: FormState, errors: FormErrors): string | null {
  const missing = requiredFields(f).filter((k) => errors[k] === 'Обязательное поле');
  if (missing.length) return `Заполните: ${missing.map((k) => NUM_RULES[k].label).join(', ')}`;
  const n = Object.keys(errors).length;
  if (n) return n === 1 ? 'Исправьте ошибку в форме' : `Исправьте ошибки в форме (${n})`;
  return null;
}
