/** Modal dialog frame plus promise-based prompt/confirm helpers. */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

export function Dialog({
  title,
  onClose,
  children,
  footer,
  width = 420,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const first = el?.querySelector<HTMLElement>('[autofocus], input, select, textarea, button:not(.dialog-close)');
    first?.focus();
    return () => prev?.focus?.({ preventScroll: true });
  }, []);
  return createPortal(
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{ width }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
          if (e.key === 'Tab') {
            const f = [...(ref.current?.querySelectorAll<HTMLElement>('button, input, select, textarea, [tabindex="0"]') ?? [])].filter((x) => !x.hasAttribute('disabled'));
            if (!f.length) return;
            const i = f.indexOf(document.activeElement as HTMLElement);
            if (e.shiftKey && i <= 0) {
              f[f.length - 1].focus();
              e.preventDefault();
            } else if (!e.shiftKey && i === f.length - 1) {
              f[0].focus();
              e.preventDefault();
            }
          }
        }}
      >
        <div className="dialog-title">
          <span>{title}</span>
          <button className="dialog-close btn icon flat" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={14} />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* ---------------------------------------------------- prompt / confirm */

type Pending =
  | { kind: 'prompt'; title: string; label: string; value: string; okLabel: string; secret: boolean; resolve: (v: string | null) => void }
  | { kind: 'confirm'; title: string; message: string; okLabel: string; danger: boolean; resolve: (v: boolean) => void };

let pending: Pending | null = null;
const subs = new Set<() => void>();
const set = (p: Pending | null) => {
  pending = p;
  subs.forEach((s) => s());
};

/** `secret` shows a password field; the value is never stored by the dialog. */
export const promptText = (title: string, label: string, value = '', okLabel = 'OK', secret = false) =>
  new Promise<string | null>((resolve) => set({ kind: 'prompt', title, label, value, okLabel, secret, resolve }));

export const confirmDialog = (title: string, message: string, okLabel = 'OK', danger = false) =>
  new Promise<boolean>((resolve) => set({ kind: 'confirm', title, message, okLabel, danger, resolve }));

function PromptBody({ p }: { p: Extract<Pending, { kind: 'prompt' }> }) {
  const [v, setV] = useState(p.value);
  const close = (value: string | null) => {
    set(null);
    p.resolve(value);
  };
  return (
    <Dialog
      title={p.title}
      onClose={() => close(null)}
      footer={
        <>
          <button className="btn" onClick={() => close(null)}>Cancel</button>
          <button className="btn primary" disabled={!v.trim()} onClick={() => close(v)}>{p.okLabel}</button>
        </>
      }
    >
      <label className="field">
        <span>{p.label}</span>
        <input
          autoFocus
          type={p.secret ? 'password' : 'text'}
          autoComplete={p.secret ? 'off' : undefined}
          value={v}
          onChange={(e) => setV(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => e.key === 'Enter' && v.trim() && close(v)}
        />
      </label>
    </Dialog>
  );
}

export function DialogHost() {
  const p = useSyncExternalStore((cb) => (subs.add(cb), () => subs.delete(cb)), () => pending);
  if (!p) return null;
  if (p.kind === 'prompt') return <PromptBody key={p.title + p.value} p={p} />;
  const close = (v: boolean) => {
    set(null);
    p.resolve(v);
  };
  return (
    <Dialog
      title={p.title}
      onClose={() => close(false)}
      footer={
        <>
          <button className="btn" onClick={() => close(false)}>Cancel</button>
          <button className={`btn ${p.danger ? 'danger' : 'primary'}`} autoFocus onClick={() => close(true)}>{p.okLabel}</button>
        </>
      }
    >
      <p className="dialog-message">{p.message}</p>
    </Dialog>
  );
}
