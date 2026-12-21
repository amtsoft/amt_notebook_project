/** Paper backgrounds drawn with CSS gradients / SVG tiles in page units. */
import { memo, type CSSProperties } from 'react';
import { PAPER_TEMPLATES } from '../model/catalog';
import type { PaperTemplateId } from '../model/types';

const LINE = '#cfd8ee';
const MARGIN = '#f1b9c8';

const hanziTile = (s: number) => {
  const h = s / 2;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${s}' height='${s}' viewBox='0 0 ${s} ${s}'>
<rect x='0.5' y='0.5' width='${s - 1}' height='${s - 1}' fill='none' stroke='#e7a3b4' stroke-width='1'/>
<g stroke='#f0c9d3' stroke-width='0.8' stroke-dasharray='3 3' fill='none'>
<path d='M${h} 0V${s}M0 ${h}H${s}M0 0L${s} ${s}M${s} 0L0 ${s}'/></g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
};

export const Paper = memo(function Paper({ template, width, height }: { template: PaperTemplateId; width: number; height: number }) {
  const sp = PAPER_TEMPLATES[template]?.spacing ?? 0;
  let style: CSSProperties = {};
  let inner: CSSProperties | null = null;
  switch (template) {
    case 'ruled':
      style = {
        backgroundImage: `linear-gradient(${MARGIN}, ${MARGIN}), linear-gradient(to bottom, transparent ${sp - 1}px, ${LINE} ${sp - 1}px)`,
        backgroundSize: `1px 100%, 100% ${sp}px`,
        backgroundPosition: `72px 0, 0 ${sp * 2}px`,
        backgroundRepeat: 'no-repeat, repeat-y',
      };
      break;
    case 'grid':
      style = {
        backgroundImage: `linear-gradient(to right, ${LINE} 1px, transparent 1px), linear-gradient(to bottom, ${LINE} 1px, transparent 1px)`,
        backgroundSize: `${sp}px ${sp}px`,
        backgroundPosition: `${(width % sp) / 2}px ${(height % sp) / 2}px`,
      };
      break;
    case 'dots':
      style = {
        backgroundImage: `radial-gradient(circle, #b3b8cf 1.1px, transparent 1.5px)`,
        backgroundSize: `${sp}px ${sp}px`,
        backgroundPosition: `${(width % sp) / 2 - sp / 2}px ${(height % sp) / 2 - sp / 2}px`,
      };
      break;
    case 'hanzi': {
      const top = height > 400 ? 80 : 8;
      const cols = Math.max(1, Math.floor((width - 16) / sp));
      const rows = Math.max(1, Math.floor((height - top - 40) / sp));
      inner = {
        position: 'absolute',
        left: (width - cols * sp) / 2,
        top,
        width: cols * sp,
        height: rows * sp,
        backgroundImage: hanziTile(sp),
        backgroundSize: `${sp}px ${sp}px`,
      };
      break;
    }
  }
  return (
    <div className="paper" style={{ width, height, ...style }}>
      {inner && <div style={inner} />}
    </div>
  );
});
