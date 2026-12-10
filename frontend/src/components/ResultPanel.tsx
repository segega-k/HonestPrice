import type { EstimateResponse, Verdict } from '@contract';
import { fieldLabel, fmtDec, usd, uzsShort } from '../format';
import { locale, optionLabel, tr, translateValue } from '../i18n';

const VERDICT: Record<Verdict, { text: [ru: string, en: string]; cls: string }> = {
  below_market: { text: ['Ниже рынка', 'Below market'], cls: 'good' },
  fair: { text: ['В пределах рынка', 'Within market range'], cls: 'ok' },
  above_market: { text: ['Выше рынка', 'Above market'], cls: 'bad' },
};

const pct = (n: number) =>
  `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmtDec(Math.abs(n))}%`;

const SOURCE: Record<EstimateResponse['currency_rate']['source'], [ru: string, en: string]> = {
  cbu: ['ЦБ РУз', 'Central Bank of Uzbekistan'],
  fallback: ['резервный курс', 'fallback rate'],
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
  const district = result.location.district;
  const districtName = district ? optionLabel('districts', district.code, district.name) : '';

  return (
    <section className={stale ? 'result stale' : 'result'} aria-live="polite" aria-labelledby="result-title">
      <h2 id="result-title" className="visually-hidden">
        {tr('Результат оценки', 'Estimate result')}
      </h2>
      {stale && (
        <div className="stale-banner" role="status">
          <span>
            {tr(
              'Параметры изменились — эта оценка относится к прежним данным.',
              'The inputs have changed — this estimate is for the previous data.',
            )}
          </span>
          {onRefresh && (
            <button type="button" className="small-btn" onClick={onRefresh} disabled={loading}>
              {loading ? tr('Считаем…', 'Calculating…') : tr('Пересчитать', 'Recalculate')}
            </button>
          )}
        </div>
      )}

      <div className="price">
        <div className="muted small">{tr('Рыночная стоимость', 'Market value')}
          {stale && tr(' (устарела)', ' (outdated)')}</div>
        <div className="price-main">{usd(estimate.price_usd)}</div>
        <div className="price-sub">≈ {uzsShort(estimate.price_uzs)}</div>
        <dl className="price-facts">
          <div>
            <dt>{tr('За м²', 'Per m²')}</dt>
            <dd>{usd(estimate.price_per_m2_usd)}</dd>
          </div>
          <div>
            <dt>{tr('Рыночный диапазон', 'Market range')}</dt>
            <dd>
              {usd(estimate.low_usd)} – {usd(estimate.high_usd)}
            </dd>
          </div>
        </dl>
      </div>

      {offer_check && (
        <div className={`verdict ${VERDICT[offer_check.verdict].cls}`}>
          <b>{tr(...VERDICT[offer_check.verdict].text)}</b>: {tr('вам предложили', 'you were offered')}{' '}
          {usd(offer_check.offered_usd)} — {pct(offer_check.diff_percent)} ({offer_check.diff_usd >= 0 ? '+' : '−'}
          {usd(Math.abs(offer_check.diff_usd))}) {tr('к оценке', 'vs. the estimate')}
        </div>
      )}

      <h3>{tr('Почему такая цена', 'Why this price')}</h3>
      <p className="muted">
        {explanation.base_scope === 'district' && district ? (
          <>
            {tr('Типичная цена такого жилья в районе', 'Typical price of such a property in')}{' '}
            {tr(`«${districtName}»`, districtName)} — {usd(explanation.base_usd)}.{' '}
            {tr('Чем этот объект отличается от типичного:', 'How this one differs from the typical one:')}
          </>
        ) : (
          <>
            {tr('Средняя цена по рынку', 'Average market price')} — {usd(explanation.base_usd)}.{' '}
            {tr('Каждый параметр сдвигает её вверх или вниз:', 'Each parameter moves it up or down:')}
          </>
        )}
      </p>
      <ul className="factors">
        {explanation.factors.map((f) => (
          <li key={f.feature}>
            <div className="factor-label">
              <span>{tr(f.label, fieldLabel(f.feature) === f.feature ? f.label : fieldLabel(f.feature))}</span>
              <span className="muted">{translateValue(f.value)}</span>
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
