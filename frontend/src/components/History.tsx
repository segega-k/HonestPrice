import { type HistoryEntry } from '../history';
import { usd } from '../format';
import { locale, optionLabel, tr } from '../i18n';
import { Modal } from './Modal';

/** Square button next to the address search that opens the history. */
export function HistoryButton({ count, onClick }: { count: number; onClick: () => void }) {
  const label = tr('История оценок', 'Estimate history');
  return (
    <button type="button" className="history-btn" onClick={onClick} aria-label={label} title={label}>
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
        {/* clock with a counter-clockwise arrow */}
        <path
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M3 12a9 9 0 1 0 2.64-6.36L3 8.3M3 3.5V8.3h4.8M12 7.5V12l3 2"
        />
      </svg>
      {count > 0 && <span className="history-count">{count > 99 ? '99+' : count}</span>}
    </button>
  );
}

interface Props {
  open: boolean;
  entries: HistoryEntry[];
  onClose: () => void;
  /** Show this entry's report again. */
  onOpenReport: (e: HistoryEntry) => void;
  /** Put this entry's point and answers back into the map and the form. */
  onRestore: (e: HistoryEntry) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
}

function summary(e: HistoryEntry): string {
  const f = e.form;
  const type = optionLabel('property_types', f.property_type, f.property_type === 'house' ? 'Дом' : 'Квартира');
  const parts = [type, `${f.rooms} ${tr('комн.', 'rooms')}`, `${f.total_area} ${tr('м²', 'm²')}`];
  if (f.property_type === 'apartment' && f.floor) parts.push(`${f.floor}/${f.floors_total} ${tr('эт.', 'fl.')}`);
  return parts.join(' · ');
}

/** All estimates made in this browser, newest first. */
export function HistoryModal({ open, entries, onClose, onOpenReport, onRestore, onRemove, onClear }: Props) {
  return (
    <Modal open={open} onClose={onClose} title={tr('История оценок', 'Estimate history')} className="history-modal">
      {entries.length === 0 ? (
        <p className="muted history-empty">
          {tr(
            'Здесь появятся ваши оценки. Они хранятся только в этом браузере.',
            'Your estimates will appear here. They are kept in this browser only.',
          )}
        </p>
      ) : (
        <>
          <ul className="history-list">
            {entries.map((e) => {
              const d = e.result.location.district;
              const when = new Date(e.at);
              return (
                <li key={e.id}>
                  <div className="history-main">
                    <div className="history-price">{usd(e.result.estimate.price_usd)}</div>
                    <div className="history-address" title={e.address ?? undefined}>
                      {e.address ?? `${e.point.lat.toFixed(5)}, ${e.point.lon.toFixed(5)}`}
                    </div>
                    <div className="muted small">
                      {summary(e)}
                      {d && ` · ${optionLabel('districts', d.code, d.name)}`}
                    </div>
                    <div className="muted small">
                      {when.toLocaleDateString(locale())}{' '}
                      {when.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                  <div className="history-actions">
                    <button type="button" className="small-btn" onClick={() => onOpenReport(e)}>
                      {tr('Отчёт', 'Report')}
                    </button>
                    <button type="button" className="small-btn" onClick={() => onRestore(e)}>
                      {tr('В форму', 'To the form')}
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => onRemove(e.id)}
                      aria-label={tr('Удалить из истории', 'Remove from history')}
                      title={tr('Удалить', 'Remove')}
                    >
                      ×
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="history-foot">
            <span className="muted small">
              {tr('Хранится только в этом браузере', 'Kept in this browser only')} · {entries.length}
            </span>
            <button type="button" className="link" onClick={onClear}>
              {tr('Очистить историю', 'Clear history')}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
