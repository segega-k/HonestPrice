import type { EstimateResponse } from '@contract';
import { useEffect, useRef, useState } from 'react';
import { tr } from '../i18n';
import { Modal } from './Modal';
import { ResultPanel, prefersReducedMotion } from './ResultPanel';

export type ReportState =
  | { status: 'loading' }
  | { status: 'ready'; data: EstimateResponse; animate: boolean }
  | { status: 'error'; message: string };

/** Spinner fade-out duration (keep in sync with .report-spinner.out in styles.css). */
const SPINNER_OUT_MS = 300;

interface Props {
  state: ReportState | null;
  onClose: () => void;
}

/** The estimate in a dialog: a spinner while the price is calculated, then the animated report. */
export function ReportModal({ state, onClose }: Props) {
  // 'spinner' → (result arrives) 'spinner-out' → 'report'
  const [view, setView] = useState<'spinner' | 'spinner-out' | 'report'>('spinner');
  // while the dialog fades out (state = null) it keeps showing what it showed, not the spinner
  const last = useRef<ReportState | null>(state);
  if (state) last.current = state;
  const shown = state ?? last.current;
  const status = state?.status;
  const prev = useRef(status);

  useEffect(() => {
    const was = prev.current;
    prev.current = status;
    if (status === 'loading') {
      setView('spinner');
      return;
    }
    if (status !== 'ready') return;
    // opened with a ready report (from the history): no spinner at all
    if (was !== 'loading' || prefersReducedMotion()) {
      setView('report');
      return;
    }
    setView((v) => (v === 'report' ? v : 'spinner-out'));
    const t = setTimeout(() => setView('report'), SPINNER_OUT_MS);
    return () => clearTimeout(t);
  }, [status]);

  return (
    <Modal open={!!state} onClose={onClose} title={tr('Оценка стоимости', 'Price estimate')} className="report-modal">
      {shown?.status === 'error' ? (
        <>
          <p className="error-box" role="alert">
            {shown.message}
          </p>
          <button type="button" className="primary report-again" onClick={onClose}>
            {tr('Посчитать снова', 'Estimate again')}
          </button>
        </>
      ) : shown?.status === 'ready' && view === 'report' ? (
        <div className="report-in">
          <ResultPanel result={shown.data} animate={shown.animate} />
          <button type="button" className="primary report-again" onClick={onClose}>
            {tr('Посчитать снова', 'Estimate again')}
          </button>
        </div>
      ) : (
        <div className={view === 'spinner-out' ? 'report-spinner out' : 'report-spinner'} role="status">
          <span className="spinner big" aria-hidden="true" />
          <span>{tr('Считаем стоимость…', 'Calculating the price…')}</span>
        </div>
      )}
    </Modal>
  );
}
