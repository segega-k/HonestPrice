import { BadGatewayException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DEFAULT_MODEL, MODEL_IDS, type ModelFeatures, type ModelId, type Prediction } from '../../../shared/contract';

export type { ModelFeatures, Prediction };

/** HTTP client for the ML service built by the ML team (contract: shared/contract.ts, docs/CONTRACT.md §4). */

@Injectable()
export class MlClient {
  private readonly log = new Logger(MlClient.name);
  constructor(private readonly config: ConfigService) {}

  private get url() {
    return this.config.get('ML_SERVICE_URL', 'http://localhost:8000');
  }

  async predict(features: ModelFeatures, model: ModelId = DEFAULT_MODEL): Promise<Prediction> {
    let body: unknown;
    try {
      const res = await fetch(`${this.url}/predict?model=${model}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(features),
        signal: AbortSignal.timeout(Number(this.config.get('ML_TIMEOUT_MS', 5000))),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
      body = await res.json();
    } catch (e) {
      this.log.error(`ML service error: ${e}`);
      throw new ServiceUnavailableException('Сервис модели недоступен, попробуйте позже');
    }
    const problem = validatePrediction(body);
    if (problem) {
      this.log.error(`ML service returned an invalid prediction: ${problem}`);
      throw new BadGatewayException('Сервис модели вернул некорректный ответ');
    }
    return body as Prediction;
  }

  async health(): Promise<unknown> {
    try {
      const res = await fetch(`${this.url}/health`, { signal: AbortSignal.timeout(2000) });
      return await res.json();
    } catch {
      return { status: 'unavailable' };
    }
  }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Returns a description of the first contract violation, or null if the prediction is valid. */
export function validatePrediction(p: unknown): string | null {
  if (!p || typeof p !== 'object') return 'not an object';
  const o = p as Record<string, unknown>;
  for (const k of ['price_usd', 'low_usd', 'high_usd', 'base_usd'] as const) {
    if (!isNum(o[k])) return `${k} is not a finite number`;
  }
  const price = o.price_usd as number;
  if (price <= 0) return 'price_usd must be positive';
  if (!((o.low_usd as number) <= price && price <= (o.high_usd as number))) return 'expected low_usd <= price_usd <= high_usd';
  if (typeof o.model_version !== 'string') return 'model_version is missing';
  if (!MODEL_IDS.includes(o.model_id as ModelId)) return 'model_id is missing';
  if (o.base_scope !== 'market' && o.base_scope !== 'district') return 'base_scope is missing';
  if (!Array.isArray(o.contributions)) return 'contributions is not an array';
  let sum = o.base_usd as number;
  for (const c of o.contributions) {
    if (!c || typeof c.feature !== 'string' || !isNum(c.impact_usd)) return 'malformed contribution';
    sum += c.impact_usd;
  }
  // base_usd + Σ impact_usd must equal price_usd (1% tolerance for rounding)
  if (Math.abs(sum - price) > Math.max(1, price * 0.01)) {
    return `contributions do not add up: base + Σ = ${sum.toFixed(0)}, price = ${price.toFixed(0)}`;
  }
  return null;
}
