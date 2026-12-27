/** Small, read-only rendering of a page for the sidebar. Rendered lazily. */
import { memo, useEffect, useRef, useState } from 'react';
import { canvasScale, drawStrokes } from '../ink/render';
import type { Page } from '../model/types';
import { Paper } from './Paper';
import { TableView } from '../table/TableView';
import { PdfPageView } from '../pdf/PdfPageView';
import { ImageView } from '../images/ImageView';

const noop = () => {};

export const PageThumb = memo(function PageThumb({ page, width, height, thumbWidth }: { page: Page; width: number; height: number; thumbWidth: number }) {
  const zoom = thumbWidth / width;
  const ref = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Mount content near the viewport and unmount it again when far away, so long PDFs do not keep hundreds of bitmaps.
    const io = new IntersectionObserver((entries) => setVisible(entries[entries.length - 1].isIntersecting), { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !visible) return;
    const s = canvasScale(width, height, zoom);
    c.width = Math.round(width * s);
    c.height = Math.round(height * s);
    const ctx = c.getContext('2d')!;
    ctx.setTransform(s, 0, 0, s, 0, 0);
    drawStrokes(ctx, page.strokes);
  }, [page.strokes, visible, width, height, zoom]);

  return (
    <div ref={ref} className="thumb-page" style={{ width: thumbWidth, height: height * zoom }}>
      {visible && (
        <>
          <div className="page-content" style={{ width, height, transform: `scale(${zoom})` }} aria-hidden="true">
            <Paper template={page.template} width={width} height={height} />
            {page.background?.kind === 'pdf' && (
              <PdfPageView pdfId={page.background.pdfId} pageIndex={page.background.pageIndex} width={width} height={height} zoom={zoom} label="PDF" maxScale={0.5} />
            )}
            {page.objects.map((o) =>
              o.type === 'table' ? (
                <TableView key={o.id} table={o} zoom={zoom} editable={false} selection={null} onSelectionChange={noop} onUpdate={noop} onCellCommit={noop} />
              ) : o.type === 'image' ? (
                <ImageView key={o.id} obj={o} zoom={zoom} editable={false} selected={false} thumb />
              ) : (
                <div key={o.id} className="text-obj" style={{ left: o.x, top: o.y, width: o.width, fontSize: o.fontSize }}>
                  <div className="text-static">{o.text}</div>
                </div>
              ),
            )}
          </div>
          <canvas ref={canvas} className="ink-canvas" style={{ width: thumbWidth, height: height * zoom }} />
        </>
      )}
    </div>
  );
});
