/** Original pastel notebook cover with spine, page edges and a simple motif. */
import type { CoverMotif, NotebookCover as Cover } from '../model/types';

function Motif({ motif }: { motif: CoverMotif }) {
  const stroke = 'var(--cover-ink)';
  switch (motif) {
    case 'dots':
      return (
        <g fill={stroke} opacity="0.35">
          {Array.from({ length: 6 }, (_, r) => Array.from({ length: 5 }, (_, c) => <circle key={`${r}${c}`} cx={22 + c * 16 + (r % 2) * 8} cy={20 + r * 18} r="2.2" />))}
        </g>
      );
    case 'waves':
      return (
        <g fill="none" stroke={stroke} strokeWidth="2" opacity="0.4">
          {[0, 1, 2, 3].map((i) => <path key={i} d={`M14 ${70 + i * 12} q 12 -9 24 0 t 24 0 t 24 0 t 24 0`} />)}
        </g>
      );
    case 'stripes':
      return (
        <g stroke={stroke} strokeWidth="5" opacity="0.22">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => <line key={i} x1={14} y1={14 + i * 18} x2={118} y2={14 + i * 18} />)}
        </g>
      );
    case 'stars':
      return (
        <g fill={stroke} opacity="0.4">
          {[[40, 34, 7], [88, 52, 5], [62, 92, 9], [100, 110, 4], [32, 120, 4]].map(([x, y, r], i) => (
            <path key={i} d={`M${x} ${y - r} L${x + r * 0.3} ${y - r * 0.3} L${x + r} ${y} L${x + r * 0.3} ${y + r * 0.3} L${x} ${y + r} L${x - r * 0.3} ${y + r * 0.3} L${x - r} ${y} L${x - r * 0.3} ${y - r * 0.3}Z`} />
          ))}
        </g>
      );
    case 'leaf':
      return (
        <g fill="none" stroke={stroke} strokeWidth="2" opacity="0.45">
          <path d="M66 128 C 66 96, 66 70, 66 40" />
          <path d="M66 50 C 46 46, 38 30, 40 22 C 56 24, 66 36, 66 50" />
          <path d="M66 70 C 88 66, 96 50, 94 40 C 78 42, 68 54, 66 70" />
          <path d="M66 92 C 44 88, 36 72, 38 64 C 54 66, 64 78, 66 92" />
        </g>
      );
    case 'grid':
      return (
        <g stroke={stroke} strokeWidth="1" opacity="0.28">
          {Array.from({ length: 8 }, (_, i) => <line key={`h${i}`} x1={14} y1={16 + i * 16} x2={118} y2={16 + i * 16} />)}
          {Array.from({ length: 7 }, (_, i) => <line key={`v${i}`} x1={22 + i * 16} y1={8} x2={22 + i * 16} y2={136} />)}
        </g>
      );
    default:
      return null;
  }
}

export function NotebookCover({ cover, title, small = false }: { cover: Cover; title?: string; small?: boolean }) {
  return (
    <div className={`nb-cover cover-${cover.color}${small ? ' small' : ''}${cover.image ? ' has-image' : ''}`} aria-hidden="true">
      <div className="nb-pages" />
      <div className="nb-board">
        {cover.image ? (
          <img className="nb-image" src={cover.image} alt="" draggable={false} />
        ) : (
          <svg className="nb-motif" viewBox="0 0 132 144" preserveAspectRatio="xMidYMid slice">
            <Motif motif={cover.motif} />
          </svg>
        )}
        <div className="nb-spine" />
        {cover.image && !small && <span className="nb-badge">PDF</span>}
        {title !== undefined && !small && !cover.image && (
          <div className="nb-label">
            <span>{title}</span>
          </div>
        )}
      </div>
    </div>
  );
}
