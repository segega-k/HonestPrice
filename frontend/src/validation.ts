import type { Layout, OptionsResponse } from '@contract';
import type { FormState } from './components/ApartmentForm';
import { locale, optionLabel, tr } from './i18n';

/**
 * Client-side mirror of the backend rules (backend/src/estimate/estimate.dto.ts +
 * EstimateService.checkConsistency). The backend stays the source of truth: anything
 * missed here still comes back as a 400 and is shown under the form.
 */
export type FormErrors = Partial<Record<keyof FormState, string>>;

interface NumRule {
  label: string; // short name for the "why is submit disabled" summary (Russian)
  labelEn: string;
  min: number;
  max: number;
  int?: boolean;
  unit?: string;
  unitEn?: string;
}

export const NUM_RULES = {
  rooms: { label: 'комнаты', labelEn: 'rooms', min: 1, max: 10, int: true },
  total_area: { label: 'общая площадь', labelEn: 'total area', min: 10, max: 500, unit: 'м²', unitEn: 'm²' },
  floor: { label: 'этаж', labelEn: 'floor', min: 1, max: 60, int: true },
  floors_total: { label: 'этажность', labelEn: 'number of floors', min: 1, max: 60, int: true },
  land_area: { label: 'участок', labelEn: 'plot', min: 0.5, max: 100, unit: 'сот.', unitEn: 'ares' },
  living_area: { label: 'жилая площадь', labelEn: 'living area', min: 5, max: 1500, unit: 'м²', unitEn: 'm²' },
  kitchen_area: { label: 'кухня', labelEn: 'kitchen', min: 2, max: 100, unit: 'м²', unitEn: 'm²' },
  year_built: { label: 'год постройки', labelEn: 'year built', min: 1900, max: 2030, int: true },
  bathrooms_count: { label: 'санузлы', labelEn: 'bathrooms', min: 1, max: 5, int: true },
} satisfies Partial<Record<keyof FormState, NumRule>>;

type NumField = keyof typeof NUM_RULES;

/** Houses are bigger: the model's dataset has houses up to 2000 m² (apartments up to 370). */
export const HOUSE_MAX_AREA = 2000;

/** The rule for a field, adjusted to the property type. */
export function ruleFor(f: FormState, k: NumField): NumRule {
  const rule: NumRule = NUM_RULES[k];
  return k === 'total_area' && f.property_type === 'house' ? { ...rule, max: HOUSE_MAX_AREA } : rule;
}

const fmt = (n: number) => n.toLocaleString(locale());

/** Message for an empty required field (also used to find missing fields). */
const REQUIRED = () => tr('Обязательное поле', 'Required field');
const ENTER_NUMBER = () => tr('Введите число', 'Enter a number');

function checkNumber(raw: string, rule: NumRule): string | null {
  const n = Number(raw.replace(',', '.'));
  if (!Number.isFinite(n)) return ENTER_NUMBER();
  if (rule.int && !Number.isInteger(n)) return tr('Введите целое число', 'Enter a whole number');
  if (n < rule.min || n > rule.max) {
    const unit = tr(rule.unit ?? '', rule.unitEn ?? rule.unit ?? '');
    const range = tr(`Допустимо от ${fmt(rule.min)} до ${fmt(rule.max)}`, `Allowed from ${fmt(rule.min)} to ${fmt(rule.max)}`);
    return unit ? `${range} ${unit}` : range;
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
const HOUSE_ONLY: (keyof FormState)[] = ['land_area', 'is_first_line'];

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
      if (required.includes(k)) errors[k] = REQUIRED();
      continue;
    }
    const msg = checkNumber(raw, ruleFor(f, k));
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
      errors.floor = tr(
        `Этаж не может быть больше этажности дома (${floorsTotal})`,
        `Floor cannot be higher than the number of floors (${floorsTotal})`,
      );
    }
  }

  if (!errors.living_area && !errors.kitchen_area && !errors.total_area && total != null) {
    const parts = (living ?? 0) + (kitchen ?? 0);
    if (parts > total) {
      const msg = tr(
        `Жилая площадь + кухня (${fmt(parts)} м²) больше общей (${fmt(total)} м²)`,
        `Living area + kitchen (${fmt(parts)} m²) exceed the total area (${fmt(total)} m²)`,
      );
      if (living != null) errors.living_area = msg;
      else errors.kitchen_area = msg;
    }
  }

  if (!errors.rooms && !errors.total_area && rooms != null && total != null && total / rooms < 8) {
    errors.total_area = tr(
      'Слишком маленькая площадь для такого числа комнат (меньше 8 м² на комнату)',
      'Area is too small for this many rooms (less than 8 m² per room)',
    );
  }

  if (f.property_type === 'apartment' && f.layout && !errors.rooms && rooms != null) {
    const layoutRooms = (options?.layout_rooms ?? {})[f.layout as Layout];
    if (layoutRooms != null && layoutRooms !== rooms) {
      const ru = options?.layouts.find((l) => l.value === f.layout)?.label ?? f.layout;
      const name = optionLabel('layouts', f.layout, ru);
      errors.rooms = tr(`Планировка «${name}» означает ${layoutRooms} комн.`, `Layout “${name}” means ${layoutRooms} rooms`);
    }
  }

  if (f.offered_amount.trim() !== '') {
    const amount = parseNum(f.offered_amount);
    if (amount == null) errors.offered_amount = ENTER_NUMBER();
    else if (amount <= 0) errors.offered_amount = tr('Цена должна быть больше нуля', 'Price must be greater than zero');
  }

  return errors;
}

/** One short sentence explaining why the form cannot be submitted, or null. */
export function blockReason(f: FormState, errors: FormErrors): string | null {
  const missing = requiredFields(f).filter((k) => errors[k] === REQUIRED());
  if (missing.length) {
    const names = missing.map((k) => tr(NUM_RULES[k].label, NUM_RULES[k].labelEn)).join(', ');
    return tr(`Заполните: ${names}`, `Fill in: ${names}`);
  }
  const n = Object.keys(errors).length;
  if (n === 1) return tr('Исправьте ошибку в форме', 'Fix the error in the form');
  if (n) return tr(`Исправьте ошибки в форме (${n})`, `Fix the errors in the form (${n})`);
  return null;
}
