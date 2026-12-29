/** Small original 16px line icons. */
import type { CSSProperties } from 'react';

const P: Record<string, string> = {
  image: 'M2.5 2.5h11v11h-11zM2.5 11l3.5-3.5 2.5 2.5 2-2 3 3M10.5 5.5h.01',
  crop: 'M4.5 1.5v10h10M1.5 4.5h10v10',
  rotateRight: 'M12.5 4.5A5.5 5.5 0 1 0 13.5 9M12.8 1.8v2.9H9.9',
  rotateLeft: 'M3.5 4.5A5.5 5.5 0 1 1 2.5 9M3.2 1.8v2.9h2.9',
  copy: 'M5.5 5.5h8v8h-8zM2.5 10.5v-8h8',
  cut: 'M4.5 13.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM11.5 13.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5.9 10 12 2.5M10.1 10 4 2.5',
  paste: 'M5.5 2.5h5v2h-5zM4 3.5H2.5v10h11v-10H12',
  duplicate: 'M5.5 5.5h8v8h-8zM2.5 10.5v-8h8M9.5 7.5v4M7.5 9.5h4',
  layers: 'M8 2 14 5.5 8 9 2 5.5zM2 8.5 8 12l6-3.5',
  layerUp: 'M8 2.5 14 6 8 9.5 2 6zM8 13.5v-3M6.5 12l1.5 1.5L9.5 12',
  layerDown: 'M8 6.5 14 10 8 13.5 2 10zM8 2.5v3M6.5 4l1.5-1.5L9.5 4',
  layerTop: 'M8 2 14 5.5 8 9 2 5.5zM2 9.5 8 13l6-3.5',
  layerBottom: 'M2 6.5 8 10l6-3.5M8 7 14 10.5 8 14 2 10.5z',
  check: 'M3 8.5 6.5 12 13 4.5',
  books: 'M2.5 2.5h3v11h-3zM6.5 2.5h3v11h-3zM10.3 3.2l2.8-.8 2 10.6-2.8.8z',
  notebook: 'M3.5 1.5h9v13h-9zM5.5 1.5v13M7.5 5h3.5M7.5 7h3.5',
  star: 'M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z',
  clock: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM8 4.5V8l2.5 1.5',
  folder: 'M1.5 3.5h5l1.5 1.5h6.5v8.5h-13z',
  folderPlus: 'M1.5 3.5h5l1.5 1.5h6.5v8.5h-13zM8 7v4.5M5.75 9.25h4.5',
  trash: 'M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.6 6.5v5M9.4 6.5v5',
  restore: 'M3 8a5 5 0 1 0 1.5-3.6M3 2.5v2.8h2.8',
  search: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.3 10.3l3.7 3.7',
  plus: 'M8 2.5v11M2.5 8h11',
  import: 'M8 2v8M4.8 6.8 8 10l3.2-3.2M2.5 11v2.5h11V11',
  export: 'M8 10.5V2M4.8 5.2 8 2l3.2 3.2M2.5 11v2.5h11V11',
  grid: 'M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z',
  list: 'M2.5 3.5h11M2.5 8h11M2.5 12.5h11',
  sort: 'M4.5 2.5v11M2.2 11.2l2.3 2.3 2.3-2.3M9 4h5M9 7.5h3.5M9 11h2',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  close: 'M3.5 3.5l9 9M12.5 3.5l-9 9',
  chevronRight: 'M6 3.5 10.5 8 6 12.5',
  chevronUp: 'M3.5 10 8 5.5 12.5 10',
  toolbarShow: 'M2.5 3.5h11M2.5 6.5h11M5 10l3 3 3-3',
  chevronDown: 'M3.5 6 8 10.5 12.5 6',
  chevronLeft: 'M10 3.5 5.5 8l4.5 4.5',
  pen: 'M11 2.5l2.5 2.5-8 8-3.3.8.8-3.3zM9.5 4l2.5 2.5',
  highlighter: 'M9.8 2.2l4 4-5.5 5.5-4-4zM4.3 7.7l-1.8 4.8 1 1 4.8-1.8M2 14.5h5',
  eraser: 'M9.3 2.5l4.2 4.2-6.8 6.8H4.2L2.5 11.8zM6 6l4 4M7 13.5h6.5',
  cursor: 'M3 2l9.5 5-4.2 1.2L6.5 12.5z',
  undo: 'M5.5 3 2.5 6l3 3M2.8 6h6.7a4 4 0 0 1 0 8H6',
  redo: 'M10.5 3l3 3-3 3M13.2 6H6.5a4 4 0 0 0 0 8H10',
  table: 'M2 3h12v10H2zM2 6.4h12M2 9.7h12M6 3v10M10 3v10',
  text: 'M3 3.5h10M8 3.5v9.5M6 13h4',
  zoomIn: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.3 10.3l3.7 3.7M7 5v4M5 7h4',
  zoomOut: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.3 10.3l3.7 3.7M5 7h4',
  split: 'M2 3h12v10H2zM8 3v10',
  lock: 'M4 7.5h8v6H4zM5.5 7.5V5.5a2.5 2.5 0 0 1 5 0v2',
  unlock: 'M4 7.5h8v6H4zM5.5 7.5V5.5a2.5 2.5 0 0 1 4.8-1',
  bookmark: 'M4 2h8v12l-4-3-4 3z',
  page: 'M4 1.5h5.5l3 3v10H4zM9.5 1.5v3h3',
  maximize: 'M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9',
  minimize: 'M13.5 2.5 9.5 6.5M9.5 3v3.5H13M2.5 13.5l4-4M3 9.5h3.5V13',
  popout: 'M9 2.5h4.5V7M13.5 2.5 7.5 8.5M11.5 9.5v4h-9v-9h4',
  grip: 'M6 3.5h.01M10 3.5h.01M6 8h.01M10 8h.01M6 12.5h.01M10 12.5h.01',
  sidebar: 'M2 3h12v10H2zM6 3v10',
  alert: 'M8 2 14.5 13.5h-13zM8 6.5v3.2M8 11.8h.01',
  arrowUp: 'M8 13V3M4 7l4-4 4 4',
  arrowDown: 'M8 3v10M4 9l4 4 4-4',
  merge: 'M2 3h12v10H2zM5 8h6M5 8l1.5-1.5M5 8l1.5 1.5M11 8 9.5 6.5M11 8l-1.5 1.5',
  splitCell: 'M2 3h12v10H2zM8 3v10M3.8 8h2.5M12.2 8H9.7',
  rowAdd: 'M2 2.5h12v6H2zM2 5.5h12M8 10.5v4M6 12.5h4',
  colAdd: 'M2 2h6v12H2zM5 2v12M10.5 8h4M12.5 6v4',
  rowDel: 'M2 2.5h12v6H2zM2 5.5h12M6 12.5h4',
  colDel: 'M2 2h6v12H2zM5 2v12M10.5 8h4',
  paint: 'M3 9.5 9 3.5l3.5 3.5-6 6zM12.5 10.5s1.5 1.8 1.5 2.7a1.5 1.5 0 0 1-3 0c0-.9 1.5-2.7 1.5-2.7z',
  move: 'M8 1.5v13M1.5 8h13M8 1.5 6.3 3.2M8 1.5l1.7 1.7M8 14.5l-1.7-1.7M8 14.5l1.7-1.7M1.5 8l1.7-1.7M1.5 8l1.7 1.7M14.5 8l-1.7-1.7M14.5 8l-1.7 1.7',
  keyboard: 'M1.5 4h13v8h-13zM4 6.5h.01M6.5 6.5h.01M9 6.5h.01M11.5 6.5h.01M5 9.5h6',
  help: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM6.3 6.3A1.8 1.8 0 1 1 8 8.2v1M8 11.5h.01',
  alignLeft: 'M2.5 3.5h11M2.5 6.5h7M2.5 9.5h11M2.5 12.5h7',
  alignCenter: 'M2.5 3.5h11M4.5 6.5h7M2.5 9.5h11M4.5 12.5h7',
  alignRight: 'M2.5 3.5h11M6.5 6.5h7M2.5 9.5h11M6.5 12.5h7',
  alignTop: 'M2.5 2.5h11M5 5.5h6M5 8h6',
  alignMiddle: 'M2.5 2.5h11M2.5 13.5h11M5 6.8h6M5 9.2h6',
  alignBottom: 'M2.5 13.5h11M5 8h6M5 10.5h6',
  eraserPart: 'M2 12.5c2-3 3.5-3.5 5-1.5M9.5 8.5c1.5 1.5 3 1 4.5-2M7.6 9.6h1.6',
  eraserWhole: 'M2 11c3-5 6-6 12-4M3 4.5l10 9M13 4.5l-10 9',
  magnet: 'M4 2.5v5.5a4 4 0 0 0 8 0V2.5M4 2.5h2.5v5.5a1.5 1.5 0 0 0 3 0V2.5H12M4 5.5h2.5M9.5 5.5H12',
  home: 'M2 7.5 8 2.5l6 5M3.5 6.3v7.2h9V6.3',
  file: 'M4 1.5h5.5l3 3v10H4zM9.5 1.5v3h3',
};

export type IconName = keyof typeof P;

export function Icon({ name, size = 16, filled = false, style }: { name: IconName; size?: number; filled?: boolean; style?: CSSProperties }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={name === 'more' || name === 'grip' ? 2.4 : 1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={style}
    >
      <path d={P[name]} />
    </svg>
  );
}
