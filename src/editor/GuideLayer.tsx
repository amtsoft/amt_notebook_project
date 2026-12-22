/** Temporary alignment guides for one page. Never part of the page's data. */
import { memo, useMemo, useState } from 'react';
import type { Guide } from '../model/snap';
import type { GuideSink } from './objectDrag';

export function useGuideSink(): [Guide[], GuideSink] {
  const [guides, setGuides] = useState<Guide[]>([]);
  const sink = useMemo<GuideSink>(
    () => ({
      set: (g) =>
        setGuides((cur) =>
          cur.length === g.length && cur.every((c, i) => c.axis === g[i].axis && c.pos === g[i].pos && c.from === g[i].from && c.to === g[i].to) ? cur : g,
        ),
    }),
    [],
  );
  return [guides, sink];
}

export const GuideLayer = memo(function GuideLayer({ guides, zoom }: { guides: Guide[]; zoom: number }) {
  if (!guides.length) return null;
  const t = 1 / Math.max(zoom, 0.1); // one screen pixel at any zoom
  return (
    <div className="guide-layer" aria-hidden="true">
      {guides.map((g, i) =>
        g.axis === 'x' ? (
          <div key={i} className={`guide v ${g.kind}`} style={{ left: g.pos - t / 2, top: g.from, height: g.to - g.from, width: t }} />
        ) : (
          <div key={i} className={`guide h ${g.kind}`} style={{ top: g.pos - t / 2, left: g.from, width: g.to - g.from, height: t }} />
        ),
      )}
    </div>
  );
});
