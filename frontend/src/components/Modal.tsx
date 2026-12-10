import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { tr } from '../i18n';

/** How long the closing fade takes (keep in sync with .modal-* transitions in styles.css). */
const CLOSE_MS = 200;

interface Props {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Visually hide the title (it still names the dialog for screen readers). */
  hideTitle?: boolean;
  className?: string;
  children: ReactNode;
}

/** Dialog over the whole page: fades in and out, closes on Esc / backdrop click, returns focus when closed. */
export function Modal({ open, onClose, title, hideTitle, className, children }: Props) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const titleId = useId();

  // mount → next frame show (so the fade-in runs); hide → unmount after the fade-out
  useEffect(() => {
    if (open) {
      returnFocus.current = document.activeElement as HTMLElement | null;
      setMounted(true);
      const raf = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(raf);
    }
    setShown(false);
    const t = setTimeout(() => setMounted(false), CLOSE_MS);
    return () => clearTimeout(t);
  }, [open]);

  // onClose may be a new function on every render: read it through a ref, so that typing elsewhere on the page
  // (which re-renders the parent) never re-runs the focus logic below
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // focus moves into the dialog when it appears and back to where it was ONLY when it goes away
  useEffect(() => {
    if (!mounted) return;
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      returnFocus.current?.focus?.();
      returnFocus.current = null;
    };
  }, [mounted]);

  if (!mounted) return null;
  return createPortal(
    <div
      className={shown ? 'modal-backdrop shown' : 'modal-backdrop'}
      onMouseDown={(e) => e.target === e.currentTarget && onCloseRef.current()}
    >
      <div
        ref={dialogRef}
        className={`modal ${className ?? ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="modal-head">
          <h2 id={titleId} className={hideTitle ? 'visually-hidden' : undefined}>
            {title}
          </h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label={tr('Закрыть', 'Close')}>
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
