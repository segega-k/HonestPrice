import { validatePrediction } from './ml.client';

const valid = () => ({
  price_usd: 78000,
  low_usd: 71000,
  high_usd: 85000,
  base_usd: 65000,
  contributions: [
    { feature: 'district', impact_usd: 8500 },
    { feature: 'renovation', impact_usd: 4500 },
  ],
  model_version: 'test-1',
  model_id: 'v1',
  base_scope: 'market',
});

describe('validatePrediction', () => {
  it('accepts a valid prediction', () => {
    expect(validatePrediction(valid())).toBeNull();
  });

  it('tolerates rounding within 1%', () => {
    expect(validatePrediction({ ...valid(), price_usd: 78500 })).toBeNull();
  });

  it('rejects non-objects', () => {
    expect(validatePrediction(null)).toBe('not an object');
    expect(validatePrediction('78000')).toBe('not an object');
  });

  it('rejects a non-numeric price', () => {
    expect(validatePrediction({ ...valid(), price_usd: '78000' })).toMatch(/price_usd/);
    expect(validatePrediction({ ...valid(), high_usd: NaN })).toMatch(/high_usd/);
  });

  it('rejects a price outside low..high', () => {
    expect(validatePrediction({ ...valid(), low_usd: 80000 })).toMatch(/low_usd <= price_usd <= high_usd/);
    expect(validatePrediction({ ...valid(), high_usd: 75000 })).toMatch(/low_usd <= price_usd <= high_usd/);
  });

  it('rejects contributions that do not add up to the price', () => {
    const p = valid();
    p.contributions[0].impact_usd = 2000;
    expect(validatePrediction(p)).toMatch(/do not add up/);
  });

  it('rejects a malformed contribution', () => {
    expect(validatePrediction({ ...valid(), contributions: [{ feature: 'district' }] })).toBe('malformed contribution');
    expect(validatePrediction({ ...valid(), contributions: [null] })).toBe('malformed contribution');
    expect(validatePrediction({ ...valid(), contributions: [{ feature: 1, impact_usd: 13000 }] })).toBe(
      'malformed contribution',
    );
  });

  it('rejects missing contributions or model_version', () => {
    expect(validatePrediction({ ...valid(), contributions: undefined })).toMatch(/contributions/);
    expect(validatePrediction({ ...valid(), model_version: undefined })).toMatch(/model_version/);
    expect(validatePrediction({ ...valid(), model_id: 'v9' })).toMatch(/model_id/);
    expect(validatePrediction({ ...valid(), base_scope: 'galaxy' })).toMatch(/base_scope/);
  });
});
