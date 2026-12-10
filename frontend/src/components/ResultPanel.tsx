import type { EstimateResponse, Factor, Verdict } from '@contract';
import { useEffect, useRef, useState } from 'react';
import { fieldLabel, fmtDec, usd, uzsShort } from '../format';
import { locale, optionLabel, tr, translateValue } from '../i18n';

const VERDICT: Record<Verdict, { text: [ru: string, en: string]; cls: string }> = {
  below_market: { text: ['Ниже рынка', 'Below market'], cls: 'good' },
  fair: { text: ['В пределах рынка', 'Within market range'], cls: 'ok' },
  above_market: { text: ['Выше рынка', 'Above market'], cls: 'bad' },
};

const pct = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmtDec(Math.abs(n))}%`;
const signedUsd = (n: number) => `${n >= 0 ? '+' : '−'}${usd(Math.abs(n))}`;

const SOURCE: Record<EstimateResponse['currency_rate']['source'], [ru: string, en: string]> = {
  cbu: ['ЦБ РУз', 'Central Bank of Uzbekistan'],
  fallback: ['резервный курс', 'fallback rate'],
};

// ── animation timing (ms) ──
const START_DELAY = 350; // the report shows the average values first
const STEP = 170; // next factor starts after this
const FACTOR_MS = 480; // one factor's bar and counters
const VERDICT_DELAY = 450; // after the last factor

export const prefersReducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A number that runs from its previous value to `target` (ease-out), digits changing on the way. */
function useTween(target: number, duration: number, animate: boolean): number {
  const [value, setValue] = useState(target);
  const current = useRef(target);
  useEffect(() => {
    if (!animate) {
      current.current = target;
      setValue(target);
      return;
    }
    const from = current.current;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - start) / duration);
      const v = from + (target - from) * (1 - (1 - k) ** 3);
      current.current = v;
      setValue(v);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration, animate]);
  return value;
}

interface FactorRowProps {
  factor: Factor;
  active: boolean;
  maxImpact: number;
  base: number;
  animate: boolean;
}

function FactorRow({ factor: f, active, maxImpact, base, animate }: FactorRowProps) {
  const impact = useTween(active ? f.impact_usd : 0, FACTOR_MS, animate);
  const positive = f.impact_usd >= 0;
  const width = active ? (Math.abs(f.impact_usd) / maxImpact) * 50 : 0;
  return (
    <li className={active ? 'active' : undefined}>
      <div className="factor-label">
        <span>{tr(f.label, fieldLabel(f.feature) === f.feature ? f.label : fieldLabel(f.feature))}</span>
        {f.value && <span className="muted">{translateValue(f.value)}</span>}
      </div>
      <div className="bar-track" aria-hidden="true">
        <div className={positive ? 'bar pos' : 'bar neg'} style={{ width: `${width}%` }} />
      </div>
      <div className={positive ? 'impact pos' : 'impact neg'}>
        <span>{signedUsd(Math.round(impact))}</span>
        <span className="impact-pct">{pct(base ? (impact / base) * 100 : 0)}</span>
      </div>
    </li>
  );
}

interface Props {
  result: EstimateResponse;
  /** Play the reveal animation (false: show the final numbers at once). */
  animate?: boolean;
}

/**
 * The estimate report. With animation: the average values first and the bars in the middle, then the factors
 * one by one from the top — bars grow, dollar and percent counters run, the price adds them up — and finally the
 * charts move down and the offered price verdict appears in their place.
 */
export function ResultPanel({ result, animate: wantAnimate = true }: Props) {
  const { estimate, offer_check, explanation } = result;
  const factors = explanation.factors;
  const animate = wantAnimate && !prefersReducedMotion();
  const [step, setStep] = useState(animate ? 0 : factors.length); // factors applied so far
  const [done, setDone] = useState(!animate);

  useEffect(() => {
    if (!animate) return;
    const timers = factors.map((_, i) => setTimeout(() => setStep(i + 1), START_DELAY + i * STEP));
    timers.push(setTimeout(() => setDone(true), START_DELAY + factors.length * STEP + VERDICT_DELAY));
    return () => timers.forEach(clearTimeout);
  }, [animate, factors]);

  const base = explanation.base_usd;
  const applied = factors.slice(0, step).reduce((s, f) => s + f.impact_usd, base);
  const price = useTween(done ? estimate.price_usd : applied, done ? FACTOR_MS : STEP + 120, animate);
  // the other figures follow the running price
  const k = estimate.price_usd ? price / estimate.price_usd : 1;
  const maxImpact = Math.max(1, ...factors.map((f) => Math.abs(f.impact_usd)));
  const rateDate = new Date(result.currency_rate.date);
  const district = result.location.district;
  const districtName = district ? optionLabel('districts', district.code, district.name) : '';

  return (
    <section className="result" aria-labelledby="result-title" aria-busy={!done}>
      <h2 id="result-title" className="visually-hidden">
        {tr('Результат оценки', 'Estimate result')}
      </h2>

      <div className="price">
        <div className="muted small">
          {done
            ? tr('Рыночная стоимость', 'Market value')
            : explanation.base_scope === 'district'
              ? tr('Типичная цена в районе…', 'Typical price in the district…')
              : tr('Средняя цена по рынку…', 'Average market price…')}
        </div>
        <div className="price-main">{usd(price)}</div>
        <div className="price-sub">≈ {uzsShort(estimate.price_uzs * k)}</div>
        <dl className="price-facts">
          <div>
            <dt>{tr('За м²', 'Per m²')}</dt>
            <dd>{usd(estimate.price_per_m2_usd * k)}</dd>
          </div>
          <div>
            <dt>{tr('Рыночный диапазон', 'Market range')}</dt>
            <dd>
              {usd(estimate.low_usd * k)} – {usd(estimate.high_usd * k)}
            </dd>
          </div>
        </dl>
      </div>

      {offer_check && (
        <div className={done ? 'verdict-slot open' : 'verdict-slot'} aria-hidden={!done}>
          <div className="verdict-slot-inner">
            <div className={`verdict ${VERDICT[offer_check.verdict].cls}`} role="status">
              <b>{tr(...VERDICT[offer_check.verdict].text)}</b>: {tr('вам предложили', 'you were offered')}{' '}
              {usd(offer_check.offered_usd)} — {pct(offer_check.diff_percent)} ({signedUsd(offer_check.diff_usd)}){' '}
              {tr('к оценке', 'vs. the estimate')}
            </div>
          </div>
        </div>
      )}

      <h3>{tr('Почему такая цена', 'Why this price')}</h3>
      <p className="muted">
        {explanation.base_scope === 'district' && district ? (
          <>
            {tr('Типичная цена такого жилья в районе', 'Typical price of such a property in')}{' '}
            {tr(`«${districtName}»`, districtName)} — {usd(base)}.{' '}
            {tr('Чем этот объект отличается от типичного:', 'How this one differs from the typical one:')}
          </>
        ) : (
          <>
            {tr('Средняя цена по рынку', 'Average market price')} — {usd(base)}.{' '}
            {tr('Каждый параметр сдвигает её вверх или вниз:', 'Each parameter moves it up or down:')}
          </>
        )}
      </p>
      <ul className={animate ? 'factors animated' : 'factors'}>
        {factors.map((f, i) => (
          <FactorRow key={f.feature} factor={f} active={i < step} maxImpact={maxImpact} base={base} animate={animate} />
        ))}
      </ul>

      {result.derived_fields.length > 0 && (
        <p className="derived small">
          <span className="muted">{tr('Определено автоматически', 'Detected automatically')}: </span>
          {result.derived_fields.map((code, i) => (
            <span key={code}>
              {i > 0 && ', '}
              {fieldLabel(code)}
              {code === 'year_built' && result.location.building.year_built != null &&
                ` (${result.location.building.year_built})`}
            </span>
          ))}
        </p>
      )}
      <p className="muted small">
        {tr('Модель', 'Model')}: {result.model_version} · {tr('курс', 'rate')}{' '}
        {result.currency_rate.usd_uzs.toLocaleString(locale())} {tr('сум/$', 'sum/$')} (
        {SOURCE[result.currency_rate.source] ? tr(...SOURCE[result.currency_rate.source]) : result.currency_rate.source}
        {!Number.isNaN(rateDate.getTime()) && `, ${rateDate.toLocaleDateString(locale())}`})
      </p>
    </section>
  );
}
