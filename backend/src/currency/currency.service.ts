import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface UsdRate {
  usd_uzs: number;
  date: string;
  source: 'cbu' | 'fallback';
}

/** USD→UZS rate from the Central Bank of Uzbekistan, cached for 6 hours. */
@Injectable()
export class CurrencyService {
  private readonly log = new Logger(CurrencyService.name);
  private cached: { rate: UsdRate; at: number } | null = null;

  constructor(private readonly config: ConfigService) {}

  async usdRate(): Promise<UsdRate> {
    if (this.cached && Date.now() - this.cached.at < 6 * 3600_000) return this.cached.rate;
    try {
      const res = await fetch('https://cbu.uz/ru/arkhiv-kursov-valyut/json/USD/', {
        signal: AbortSignal.timeout(3000),
      });
      const [j] = (await res.json()) as { Rate: string; Date: string }[];
      const rate: UsdRate = { usd_uzs: Number(j.Rate), date: j.Date, source: 'cbu' };
      if (!Number.isFinite(rate.usd_uzs)) throw new Error('bad rate');
      this.cached = { rate, at: Date.now() };
      return rate;
    } catch (e) {
      this.log.warn(`CBU rate unavailable (${e}), using fallback`);
      return {
        usd_uzs: Number(this.config.get('FALLBACK_USD_UZS', 12100)),
        date: new Date().toISOString().slice(0, 10),
        source: 'fallback',
      };
    }
  }
}
