import type { EstimateResponse, Verdict } from '@contract';

const usd = (n: number) => `$${Math.round(n).toLocaleString('ru-RU')}`;
const uzs = (n: number) => `${Math.round(n).toLocaleString('ru-RU')} сум`;

const VERDICT: Record<Verdict, { text: string; cls: string }> = {
  below_market: { text: 'Ниже рынка', cls: 'good' },
  fair: { text: 'В пределах рынка', cls: 'ok' },
  above_market: { text: 'Выше рынка', cls: 'bad' },
};

export function ResultPanel({ result }: { result: EstimateResponse }) {
  const { estimate, offer_check, explanation } = result;
  const maxImpact = Math.max(1, ...explanation.factors.map((f) => Math.abs(f.impact_usd)));

  return (
    <section className="result">
      <div className="price">
        <div className="price-main">{usd(estimate.price_usd)}</div>
        <div className="muted">
          {usd(estimate.price_per_m2_usd)} за м² · ≈ {uzs(estimate.price_uzs)} · рыночный диапазон {usd(estimate.low_usd)} – {usd(estimate.high_usd)}
        </div>
      </div>

      {offer_check && (
        <div className={`verdict ${VERDICT[offer_check.verdict].cls}`}>
          <b>{VERDICT[offer_check.verdict].text}</b>: вам предложили {usd(offer_check.offered_usd)},{' '}
          {offer_check.diff_percent > 0 ? '+' : ''}
          {offer_check.diff_percent}% к оценке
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
            <div className="bar-track">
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
      <p className="muted small">
        Модель: {result.model_version} · курс {result.currency_rate.usd_uzs} сум/$ ({result.currency_rate.source})
        {result.derived_fields.length > 0 && ` · определено автоматически: ${result.derived_fields.join(', ')}`}
      </p>
    </section>
  );
}
