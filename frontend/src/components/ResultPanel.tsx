import type { EstimateResponse, Verdict } from '@contract';
import { fieldLabel, usd, uzsShort } from '../format';

const VERDICT: Record<Verdict, { text: string; cls: string }> = {
  below_market: { text: 'Ниже рынка', cls: 'good' },
  fair: { text: 'В пределах рынка', cls: 'ok' },
  above_market: { text: 'Выше рынка', cls: 'bad' },
};

const pct = (n: number) =>
  `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`;

const SOURCE: Record<EstimateResponse['currency_rate']['source'], string> = {
  cbu: 'ЦБ РУз',
  fallback: 'резервный курс',
};

interface Props {
  result: EstimateResponse;
  /** The form or the point changed after this estimate was made. */
  stale: boolean;
  /** Re-run the estimate with the current inputs; undefined when the form is not valid. */
  onRefresh?: () => void;
  loading: boolean;
}

export function ResultPanel({ result, stale, onRefresh, loading }: Props) {
  const { estimate, offer_check, explanation } = result;
  const maxImpact = Math.max(1, ...explanation.factors.map((f) => Math.abs(f.impact_usd)));
  const rateDate = new Date(result.currency_rate.date);

  return (
    <section className={stale ? 'result stale' : 'result'} aria-live="polite" aria-labelledby="result-title">
      <h2 id="result-title" className="visually-hidden">
        Результат оценки
      </h2>
      {stale && (
        <div className="stale-banner" role="status">
          <span>Параметры изменились — эта оценка относится к прежним данным.</span>
          {onRefresh && (
            <button type="button" className="small-btn" onClick={onRefresh} disabled={loading}>
              {loading ? 'Считаем…' : 'Пересчитать'}
            </button>
          )}
        </div>
      )}

      <div className="price">
        <div className="muted small">Рыночная стоимость{stale && ' (устарела)'}</div>
        <div className="price-main">{usd(estimate.price_usd)}</div>
        <div className="price-sub">≈ {uzsShort(estimate.price_uzs)}</div>
        <dl className="price-facts">
          <div>
            <dt>За м²</dt>
            <dd>{usd(estimate.price_per_m2_usd)}</dd>
          </div>
          <div>
            <dt>Рыночный диапазон</dt>
            <dd>
              {usd(estimate.low_usd)} – {usd(estimate.high_usd)}
            </dd>
          </div>
        </dl>
      </div>

      {offer_check && (
        <div className={`verdict ${VERDICT[offer_check.verdict].cls}`}>
          <b>{VERDICT[offer_check.verdict].text}</b>: вам предложили {usd(offer_check.offered_usd)} —{' '}
          {pct(offer_check.diff_percent)} ({offer_check.diff_usd >= 0 ? '+' : '−'}
          {usd(Math.abs(offer_check.diff_usd))}) к оценке
        </div>
      )}

      <h3>Почему такая цена</h3>
      <p className="muted">
        Средняя цена по рынку — {usd(explanation.base_usd)}. Каждый параметр сдвигает её вверх или вниз:
      </p>
      <ul className="factors">
        {explanation.factors.map((f) => (
          <li key={f.feature}>
            <div className="factor-label">
              <span>{f.label}</span>
              <span className="muted">{f.value}</span>
            </div>
            <div className="bar-track" aria-hidden="true">
              <div
                className={f.impact_usd >= 0 ? 'bar pos' : 'bar neg'}
                style={{ width: `${(Math.abs(f.impact_usd) / maxImpact) * 50}%` }}
              />
            </div>
            <div className={f.impact_usd >= 0 ? 'impact pos' : 'impact neg'}>
              {f.impact_usd >= 0 ? '+' : '−'}
              {usd(Math.abs(f.impact_usd))}
            </div>
          </li>
        ))}
      </ul>

      {result.derived_fields.length > 0 && (
        <p className="derived small">
          <span className="muted">Определено автоматически: </span>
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
        Модель: {result.model_version} · курс {result.currency_rate.usd_uzs.toLocaleString('ru-RU')} сум/$ (
        {SOURCE[result.currency_rate.source] ?? result.currency_rate.source}
        {!Number.isNaN(rateDate.getTime()) && `, ${rateDate.toLocaleDateString('ru-RU')}`})
      </p>
    </section>
  );
}
