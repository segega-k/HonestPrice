import type {
  ApiError,
  BuildingsTileResponse,
  DistrictsResponse,
  EstimateRequest,
  EstimateResponse,
  GeoLookupResponse,
  GeoSearchResponse,
  MetroStationsResponse,
  OptionsResponse,
  PoiKind,
  PoisResponse,
  RoadsResponse,
} from '@contract';
import { tr } from './i18n';

const BASE = '/api/v1';

/** HTTP error from the backend. status = 0 means the request never got a response (network). */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly messages: string[],
  ) {
    super(messages.join('; ') || `Server error (${status})`);
    this.name = 'ApiRequestError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init?.headers },
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiRequestError(0, []);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = body as Partial<ApiError> | null;
    const raw = err?.message;
    const messages = Array.isArray(raw) ? raw.map(String) : raw ? [String(raw)] : [];
    throw new ApiRequestError(res.status, messages);
  }
  return body as T;
}

export const isAbort = (e: unknown) => (e as Error | null)?.name === 'AbortError';

/** Friendly message (in the current language) for any error thrown by `api.*`. */
export function errorMessage(e: unknown): string {
  if (!(e instanceof ApiRequestError)) return tr('Что-то пошло не так. Попробуйте ещё раз.', 'Something went wrong. Please try again.');
  switch (e.status) {
    case 0:
      return tr(
        'Нет связи с сервером. Проверьте подключение к интернету и попробуйте ещё раз.',
        'No connection to the server. Check your internet connection and try again.',
      );
    case 400:
      return e.messages.length ? e.messages.join('. ') : tr('Проверьте введённые данные.', 'Please check the entered data.');
    case 422:
      return tr(
        'Точка находится за пределами Ташкента. Выберите место в одном из 13 районов города.',
        'The point is outside Tashkent. Pick a place in one of the 13 city districts.',
      );
    case 429:
      return tr('Слишком много запросов. Подождите немного и попробуйте снова.', 'Too many requests. Wait a moment and try again.');
    case 502:
      return tr('Модель вернула некорректный ответ. Попробуйте позже.', 'The model returned an invalid response. Please try later.');
    case 503:
      return tr('Модель оценки пока недоступна, попробуйте позже.', 'The pricing model is unavailable right now, please try later.');
    default:
      return e.status >= 500
        ? tr(`Ошибка на сервере (${e.status}). Попробуйте позже.`, `Server error (${e.status}). Please try later.`)
        : e.messages.join('. ') || tr(`Ошибка запроса (${e.status}).`, `Request error (${e.status}).`);
  }
}

export const api = {
  options: () => request<OptionsResponse>('/options'),
  lookup: (lat: number, lon: number, signal?: AbortSignal) =>
    request<GeoLookupResponse>(`/geo/lookup?lat=${lat}&lon=${lon}`, { signal }),
  search: (q: string, signal?: AbortSignal) =>
    request<GeoSearchResponse>(`/geo/search?q=${encodeURIComponent(q)}`, { signal }),
  buildings: (x: number, y: number, signal?: AbortSignal) =>
    request<BuildingsTileResponse>(`/geo/buildings?x=${x}&y=${y}`, { signal }),
  metro: () => request<MetroStationsResponse>('/geo/metro'),
  pois: (kind: PoiKind) => request<PoisResponse>(`/geo/pois?kind=${kind}`),
  roads: () => request<RoadsResponse>('/geo/roads'),
  districts: () => request<DistrictsResponse>('/geo/districts'),
  estimate: (body: EstimateRequest) =>
    request<EstimateResponse>('/estimate', { method: 'POST', body: JSON.stringify(body) }),
};
