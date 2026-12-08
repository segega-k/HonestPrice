import type {
  ApiError,
  EstimateRequest,
  EstimateResponse,
  GeoLookupResponse,
  OptionsResponse,
} from '@contract';

const BASE = '/api/v1';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = body as ApiError | null;
    const msg = Array.isArray(err?.message) ? err.message.join('; ') : err?.message;
    throw new Error(msg ?? `Ошибка сервера (${res.status})`);
  }
  return body as T;
}

export const api = {
  options: () => request<OptionsResponse>('/options'),
  lookup: (lat: number, lon: number) =>
    request<GeoLookupResponse>(`/geo/lookup?lat=${lat}&lon=${lon}`),
  estimate: (body: EstimateRequest) =>
    request<EstimateResponse>('/estimate', { method: 'POST', body: JSON.stringify(body) }),
};
