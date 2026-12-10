import type { EstimateResponse, LatLon } from '@contract';
import type { FormState } from './components/ApartmentForm';

/** One estimate the user made: what was entered and what came back. Stored in this browser only. */
export interface HistoryEntry {
  id: string;
  at: string; // ISO time
  point: LatLon;
  address: string | null;
  form: FormState;
  result: EstimateResponse;
}

const KEY = 'honestprice.history';
const MAX_ENTRIES = 50;

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw)
      ? raw.filter((e) => e && typeof e.id === 'string' && e.result?.estimate && e.form && e.point)
      : [];
  } catch {
    return [];
  }
}

function save(list: HistoryEntry[]): HistoryEntry[] {
  // a full storage drops the oldest entries until the list fits
  for (let n = list.length; n >= 0; n--) {
    try {
      localStorage.setItem(KEY, JSON.stringify(list.slice(0, n)));
      return list.slice(0, n);
    } catch {
      /* quota exceeded: try with fewer entries */
    }
  }
  return [];
}

/** Adds an estimate at the top (newest first); returns the new list. */
export function addHistory(entry: Omit<HistoryEntry, 'id' | 'at'>): HistoryEntry[] {
  const full: HistoryEntry = {
    ...entry,
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    at: new Date().toISOString(),
  };
  return save([full, ...loadHistory()].slice(0, MAX_ENTRIES));
}

export const removeHistory = (id: string): HistoryEntry[] => save(loadHistory().filter((e) => e.id !== id));

export const clearHistory = (): HistoryEntry[] => save([]);
