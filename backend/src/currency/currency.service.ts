import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface UsdRate {
  usd_uzs: number;
  date: string;
  source: 'cbu' | 'fallback';
}

const FRESH_MS = 6 * 3600_000; // a CBU rate is reused for 6 hours
const RETRY_MS = 10 * 60_000; // after a failure, do not call CBU again for 10 minutes

/**
 * USD→UZS rate from the Central Bank of Uzbekistan.
 * On failure the last known CBU rate is reused (even if stale), otherwise FALLBACK_USD_UZS.
 * Concurrent callers share one in-flight request.
 */
@Injectable()
export class CurrencyService {
  private readonly log = new Logger(CurrencyService.name);
  private cached: { rate: UsdRate; at: number } | null = null;
  private failedAt = 0;
  private inflight: Promise<UsdRate> | null = null;

  constructor(private readonly config: ConfigService) {}

  async usdRate(): Promise<UsdRate> {
    const now = Date.now();
    if (this.cached && now - this.cached.at < FRESH_MS) return this.cached.rate;
    if (now - this.failedAt < RETRY_MS) return this.fallback();
    this.inflight ??= this.fetchRate().finally(() => (this.inflight = null));
    return this.inflight;
  }

  private async fetchRate(): Promise<UsdRate> {
    try {
      const res = await fetch('https://cbu.uz/ru/arkhiv-kursov-valyut/json/USD/', {
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const [j] = (await res.json()) as { Rate: string; Date: string }[];
      const rate: UsdRate = { usd_uzs: Number(j?.Rate), date: j?.Date, source: 'cbu' };
      if (!Number.isFinite(rate.usd_uzs) || rate.usd_uzs <= 0) throw new Error('bad rate');
      this.cached = { rate, at: Date.now() };
      return rate;
    } catch (e) {
      this.log.warn(`CBU rate unavailable (${e}), using fallback`);
      this.failedAt = Date.now();
      return this.fallback();
    }
  }

  private fallback(): UsdRate {
    if (this.cached) return this.cached.rate; // stale CBU rate is better than a constant
    return {
      usd_uzs: Number(this.config.get('FALLBACK_USD_UZS', 12100)),
      date: new Date().toISOString().slice(0, 10),
      source: 'fallback',
    };
  }
}
