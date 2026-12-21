/**
 * Draws one PDF page as a page background. Sized in page units inside the
 * scaled page content, so it lines up with ink and objects at every zoom.
 *
 * Rendering is on demand: the component only exists for pages near the
 * viewport (and visible thumbnails). Zoom changes are debounced and quantised;
 * the old bitmap stays visible (stretched) until the sharper one is ready, an
 * obsolete render is cancelled, and the canvas is released on unmount.
 */
import { memo, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { canvasScale } from '../ink/render';
import { quantizeScale } from '../model/pdf';
import { Icon } from '../ui/Icon';
import { acquireDocument, PdfError, releaseDocument, renderPage, type RenderHandle } from './pdfRuntime';


interface Props {
  pdfId: string;
  pageIndex: number;
  width: number;
  height: number;
  zoom: number;
  label: string;
  /** Lower ceiling for thumbnails. */
  maxScale?: number;
}

type Status = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; error: PdfError['kind']; message: string };

const isCancel = (e: unknown) => {
  const n = (e as Error)?.name;
  return n === 'RenderingCancelledException' || n === 'AbortException' || (e as Error)?.message === 'cancelled';
};

export const PdfPageView = memo(function PdfPageView({ pdfId, pageIndex, width, height, zoom, label, maxScale = Infinity }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const rendered = useRef(false);

  // Share the document with every other view of this PDF.
  useEffect(() => {
    let alive = true;
    setStatus({ kind: 'loading' });
    acquireDocument(pdfId, label).then(
      (d) => alive && setDoc(d),
      (e: PdfError) => alive && setStatus({ kind: 'error', error: e.kind ?? 'failed', message: e.message }),
    );
    return () => {
      alive = false;
      setDoc(null);
      releaseDocument(pdfId);
    };
  }, [pdfId, label, attempt]);

  const pixelWidth = Math.round(width * Math.min(maxScale, quantizeScale(canvasScale(width, height, zoom))));

  useEffect(() => {
    if (!doc) return;
    let handle: RenderHandle | null = null;
    let alive = true;
    // Debounce while zooming or scrolling quickly; first paint starts almost at once.
    const timer = setTimeout(() => {
      handle = renderPage(doc, pageIndex, pixelWidth);
      handle.promise.then(
        (canvas) => {
          const el = box.current;
          if (!alive || !el) {
            canvas.width = canvas.height = 0;
            return;
          }
          canvas.className = 'pdf-canvas';
          const old = el.querySelector('canvas');
          el.appendChild(canvas);
          if (old) {
            old.remove();
            old.width = old.height = 0;
          }
          rendered.current = true;
          setStatus({ kind: 'ready' });
        },
        (e) => {
          if (alive && !isCancel(e)) setStatus({ kind: 'error', error: 'failed', message: `Page ${pageIndex + 1} could not be drawn.` });
        },
      );
    }, rendered.current ? 140 : 30);
    return () => {
      alive = false;
      clearTimeout(timer);
      handle?.cancel();
    };
  }, [doc, pageIndex, pixelWidth]);

  // While a page needs action (unlock / retry), let clicks reach its button even with a drawing tool selected.
  const needsAction = status.kind === 'error' && status.error !== 'missing';
  useEffect(() => {
    const frame = box.current?.closest('.page-frame');
    if (!frame) return;
    if (needsAction) frame.setAttribute('data-pdf-blocked', '');
    else frame.removeAttribute('data-pdf-blocked');
    return () => frame.removeAttribute('data-pdf-blocked');
  }, [needsAction]);

  // Free the bitmap memory when the page leaves the screen.
  useEffect(
    () => () => {
      box.current?.querySelectorAll('canvas').forEach((c) => {
        c.width = c.height = 0;
      });
    },
    [],
  );

  return (
    <div className="pdf-page" ref={box} style={{ width, height }} aria-hidden={status.kind !== 'error'}>
      {status.kind === 'loading' && !rendered.current && <div className="pdf-status">Loading page {pageIndex + 1}…</div>}
      {status.kind === 'error' && (
        <div className="pdf-status error" role="note">
          <Icon name={status.error === 'locked' ? 'lock' : 'alert'} size={20} />
          <span>{status.message}</span>
          {status.error === 'locked' && (
            <button className="btn small" onClick={() => setAttempt((a) => a + 1)}>
              Enter password
            </button>
          )}
          {status.error === 'failed' && (
            <button className="btn small" onClick={() => setAttempt((a) => a + 1)}>
              Retry
            </button>
          )}
        </div>
      )}
    </div>
  );
});
