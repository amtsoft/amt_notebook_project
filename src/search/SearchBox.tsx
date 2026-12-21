/** Search field with a results list (notebooks, pages, table cells, text). */
import { useMemo, useRef, useState } from 'react';
import * as A from '../state/actions';
import { useApp } from '../state/store';
import { Icon, type IconName } from '../ui/Icon';
import { search, type SearchHit } from './search';

const KIND_ICON: Record<SearchHit['kind'], IconName> = { notebook: 'notebook', page: 'page', table: 'table', text: 'text', pdf: 'file' };
const KIND_LABEL: Record<SearchHit['kind'], string> = { notebook: 'Notebook', page: 'Page', table: 'Table cell', text: 'Text', pdf: 'PDF text' };

export function SearchResults({ hits, activeIndex, onPick }: { hits: SearchHit[]; activeIndex: number; onPick: (h: SearchHit) => void }) {
  return (
    <ul className="search-results" role="listbox" aria-label="Search results">
      {hits.map((h, i) => (
        <li
          key={`${h.kind}:${h.notebookId}:${h.pageId}:${h.objectId}:${h.cell?.row}:${h.cell?.col}:${i}`}
          role="option"
          aria-selected={i === activeIndex}
          className={i === activeIndex ? 'active' : ''}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => onPick(h)}
        >
          <Icon name={KIND_ICON[h.kind]} />
          <span className="sr-main">
            <span className="sr-snippet">
              {h.snippet.before}
              <mark>{h.snippet.match}</mark>
              {h.snippet.after}
            </span>
            <span className="sr-loc">
              {KIND_LABEL[h.kind]} · {h.location}
              {h.cell ? ` · row ${h.cell.row + 1}, col ${h.cell.col + 1}` : ''}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function SearchBox({ id = 'global-search', placeholder = 'Search notebooks, pages, tables…' }: { id?: string; placeholder?: string }) {
  const notebooks = useApp((s) => s.notebooks);
  const pdfText = useApp((s) => s.pdfText);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => search(Object.values(notebooks), q, 30, pdfText), [notebooks, q, pdfText]);

  const pick = (h: SearchHit) => {
    A.goToSearchHit(h);
    setOpen(false);
    input.current?.blur();
  };

  return (
    <div className="searchbox" role="search">
      <Icon name="search" />
      <input
        ref={input}
        id={id}
        type="search"
        value={q}
        placeholder={placeholder}
        aria-label="Search"
        aria-expanded={open && !!q}
        autoComplete="off"
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(hits.length - 1, a + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter' && hits[active]) pick(hits[active]);
          else if (e.key === 'Escape') {
            setQ('');
            input.current?.blur();
          }
        }}
      />
      {open && q.trim() && (
        <div className="search-pop">
          {hits.length ? (
            <SearchResults hits={hits} activeIndex={active} onPick={pick} />
          ) : (
            <div className="search-empty">No matches for “{q}”. Search covers notebook titles, page titles, table cells, typed text and PDF text — not handwriting or scanned images.</div>
          )}
        </div>
      )}
    </div>
  );
}
