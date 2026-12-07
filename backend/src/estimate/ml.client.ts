import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ModelFeatures, Prediction } from '../../../shared/contract';

export type { ModelFeatures, Prediction };

/** HTTP client for the ML service built by the ML team (contract: shared/contract.ts, docs/CONTRACT.md §4). */

@Injectable()
export class MlClient {
  private readonly log = new Logger(MlClient.name);
  constructor(private readonly config: ConfigService) {}

  private get url() {
    return this.config.get('ML_SERVICE_URL', 'http://localhost:8000');
  }

  async predict(features: ModelFeatures): Promise<Prediction> {
    try {
      const res = await fetch(`${this.url}/predict`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(features),
        signal: AbortSignal.timeout(Number(this.config.get('ML_TIMEOUT_MS', 5000))),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
      return (await res.json()) as Prediction;
    } catch (e) {
      this.log.error(`ML service error: ${e}`);
      throw new ServiceUnavailableException('Сервис модели недоступен, попробуйте позже');
    }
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
