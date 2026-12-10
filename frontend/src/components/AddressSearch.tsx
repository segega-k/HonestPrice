import type { GeoSearchResult } from '@contract';
import { useEffect, useId, useRef, useState } from 'react';
import { tr } from '../i18n';
import { api, isAbort } from '../api';

const DEBOUNCE_MS = 500;
const MIN_CHARS = 3;
const MAX_CHARS = 200;

type Status = 'idle' | 'loading' | 'done' | 'error';

interface Props {
  onPick: (r: GeoSearchResult) => void;
}

/** Address search (forward geocoding) as an ARIA combobox above the map. */
export function AddressSearch({ onPick }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeoSearchResult[]>([]);
  const [status, setStatus] = useState<Status>('idle');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const skipNext = useRef(false); // don't search again for the label we just picked
  const rootRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const listId = `${uid}-list`;

  useEffect(() => {
    const q = query.trim();
    if (skipNext.current) {
      skipNext.current = false;
      return;
    }
    if (q.length < MIN_CHARS) {
      setResults([]);
      setStatus('idle');
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setStatus('loading');
      api
        .search(q.slice(0, MAX_CHARS), ctrl.signal)
        .then((r) => {
          setResults(Array.isArray(r) ? r.slice(0, 5) : []);
          setActive(-1);
          setStatus('done');
          setOpen(true);
        })
        .catch((e) => {
          if (isAbort(e)) return;
          // search is a convenience: fail quietly, the map click still works
          setResults([]);
          setStatus('error');
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query]);

  // close the dropdown on outside click
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, []);

  const pick = (r: GeoSearchResult) => {
    if (r.label !== query) {
      skipNext.current = true;
      setQuery(r.label);
    }
    setOpen(false);
    setActive(-1);
    onPick(r);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      if (results.length) setActive((i) => (i + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length) setActive((i) => (i <= 0 ? results.length - 1 : i - 1));
    } else if (e.key === 'Enter') {
      if (open && results.length) {
        e.preventDefault();
        pick(results[active >= 0 ? active : 0]);
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setOpen(false);
      } else setQuery('');
    }
  };

  const showList = open && query.trim().length >= MIN_CHARS && (status === 'done' || status === 'error');

  return (
    <div className="search" ref={rootRef}>
      <label htmlFor={`${uid}-input`} className="visually-hidden">
        {tr('Поиск адреса', 'Address search')}
      </label>
      <input
        id={`${uid}-input`}
        type="search"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && active >= 0 ? `${uid}-opt-${active}` : undefined}
        placeholder={tr('Найти адрес: улица, дом, ориентир…', 'Find an address: street, house, landmark…')}
        autoComplete="off"
        maxLength={MAX_CHARS}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => results.length && setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {status === 'loading' && <span className="spinner search-spinner" aria-label={tr('Ищем…', 'Searching…')} />}
      {showList && (
        <ul className="search-list" id={listId} role="listbox" aria-label={tr('Найденные адреса', 'Found addresses')}>
          {results.map((r, i) => (
            <li
              key={`${r.lat},${r.lon},${i}`}
              id={`${uid}-opt-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : ''}
              onPointerDown={(e) => e.preventDefault()} // keep focus in the input
              onClick={() => pick(r)}
              onMouseEnter={() => setActive(i)}
            >
              {r.label}
            </li>
          ))}
          {status === 'done' && results.length === 0 && (
            <li className="search-empty" role="presentation">
              {tr(
                'Ничего не найдено. Попробуйте иначе или отметьте точку на карте.',
                'Nothing found. Try different words or mark the point on the map.',
              )}
            </li>
          )}
          {status === 'error' && (
            <li className="search-empty" role="presentation">
              {tr('Поиск сейчас недоступен — отметьте точку на карте.', 'Search is unavailable right now — mark the point on the map.')}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
