import { ConfigService } from '@nestjs/config';
import { GeocoderService } from './geocoder.service';

const NOMINATIM_SEARCH = [
  {
    lat: '41.3110',
    lon: '69.2797',
    name: 'Сквер Амира Темура',
    display_name: 'Сквер Амира Темура, Ташкент, Узбекистан',
    address: { road: 'проспект Амира Темура', suburb: 'Мирабадский район' },
  },
  { lat: '41.2744', lon: '69.2050', name: '', address: { road: 'улица Бунёдкор', house_number: '5' } },
  { lat: 'bad', lon: '69.2' },
];

const okJson = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;

describe('GeocoderService.search', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  const create = (env: Record<string, string> = {}) =>
    new GeocoderService(new ConfigService({ NOMINATIM_URL: 'http://nominatim.test', ...env }));

  it('queries Nominatim within the Tashkent viewbox and builds short labels', async () => {
    fetchMock.mockResolvedValueOnce(okJson(NOMINATIM_SEARCH));
    const res = await create().search('Амира Темура');
    expect(res).toEqual([
      { label: 'Сквер Амира Темура, проспект Амира Темура, Мирабадский район', lat: 41.311, lon: 69.2797 },
      { label: 'улица Бунёдкор, 5', lat: 41.2744, lon: 69.205 },
    ]);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe('http://nominatim.test/search');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      format: 'jsonv2',
      'accept-language': 'ru',
      countrycodes: 'uz',
      limit: '5',
      viewbox: '69.05,41.45,69.50,41.15',
      bounded: '1',
      q: 'амира темура',
    });
    expect(fetchMock.mock.calls[0][1].headers['User-Agent']).toBeDefined();
  });

  it('caches results by normalized query', async () => {
    fetchMock.mockResolvedValueOnce(okJson(NOMINATIM_SEARCH));
    const geocoder = create();
    await geocoder.search('Амира  Темура');
    const again = await geocoder.search(' амира темура ');
    expect(again).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns [] on upstream failure and does not cache it', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503 } as Response);
    const geocoder = create();
    await expect(geocoder.search('Чиланзар')).resolves.toEqual([]);
    fetchMock.mockRejectedValueOnce(new Error('timeout'));
    await expect(geocoder.search('Чиланзар')).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does nothing when the geocoder is disabled', async () => {
    await expect(create({ GEOCODER_ENABLED: 'false' }).search('Чиланзар')).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
