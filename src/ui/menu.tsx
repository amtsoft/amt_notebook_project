/**
 * Context menus and drop-down menus. One menu is open at a time; it is
 * opened imperatively with openMenu() from a click, right-click, long-press
 * or keyboard, so touch and keyboard users get the same commands.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './Icon';

export type MenuItem =
  | {
      label: string;
      icon?: IconName;
      onSelect?: () => void;
      disabled?: boolean;
      danger?: boolean;
      checked?: boolean;
      shortcut?: string;
      submenu?: MenuItem[];
    }
  | 'separator'
  | { heading: string };

interface MenuState {
  x: number;
  y: number;
  items: MenuItem[];
  returnFocus: HTMLElement | null;
}

let current: MenuState | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());

export function openMenu(x: number, y: number, items: MenuItem[]) {
  current = { x, y, items, returnFocus: document.activeElement as HTMLElement | null };
  emit();
}

/** Open a menu below (or beside) an element, e.g. a toolbar button. */
export function openMenuAt(el: Element, items: MenuItem[], placement: 'below' | 'right' = 'below') {
  const r = el.getBoundingClientRect();
  if (placement === 'right') openMenu(r.right + 2, r.top, items);
  else openMenu(r.left, r.bottom + 2, items);
}

export function closeMenu() {
  const f = current?.returnFocus;
  current = null;
  emit();
  if (f && document.contains(f)) f.focus({ preventScroll: true });
}

const useMenu = () =>
  useSyncExternalStore(
    (cb) => (subs.add(cb), () => subs.delete(cb)),
    () => current,
  );

function MenuList({ items, x, y, depth, onClose }: { items: MenuItem[]; x: number; y: number; depth: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [sub, setSub] = useState<{ index: number; x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const nx = Math.max(4, Math.min(x, window.innerWidth - r.width - 4));
    const ny = Math.max(4, Math.min(y, window.innerHeight - r.height - 4));
    setPos({ x: nx, y: ny });
    if (depth === 0) (el.querySelector('[role=menuitem]:not([aria-disabled=true])') as HTMLElement | null)?.focus();
  }, [x, y, depth]);

  const focusables = () => [...(ref.current?.querySelectorAll<HTMLElement>(':scope > [role=menuitem]:not([aria-disabled=true])') ?? [])];

  const openSub = (i: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setSub({ index: i, x: r.right - 2, y: r.top - 4 });
  };

  return (
    <>
      <div
        ref={ref}
        className="menu"
        role="menu"
        data-depth={depth}
        style={{ left: pos.x, top: pos.y }}
        onKeyDown={(e) => {
          const list = focusables();
          const i = list.indexOf(document.activeElement as HTMLElement);
          if (e.key === 'ArrowDown') list[(i + 1) % list.length]?.focus();
          else if (e.key === 'ArrowUp') list[(i - 1 + list.length) % list.length]?.focus();
          else if (e.key === 'Escape' || (e.key === 'ArrowLeft' && depth > 0)) {
            e.stopPropagation();
            onClose();
          } else return;
          e.preventDefault();
        }}
      >
        {items.map((item, i) => {
          if (item === 'separator') return <div key={i} className="menu-sep" role="separator" />;
          if ('heading' in item) return <div key={i} className="menu-heading">{item.heading}</div>;
          return (
            <div
              key={i}
              role="menuitem"
              tabIndex={-1}
              aria-disabled={item.disabled || undefined}
              aria-haspopup={item.submenu ? 'menu' : undefined}
              aria-checked={item.checked}
              className={`menu-item${item.danger ? ' danger' : ''}${sub?.index === i ? ' open' : ''}`}
              onPointerEnter={(e) => {
                if (item.submenu && !item.disabled) openSub(i, e.currentTarget);
                else setSub(null);
              }}
              onClick={(e) => {
                if (item.disabled) return;
                if (item.submenu) return openSub(i, e.currentTarget);
                closeMenu();
                item.onSelect?.();
              }}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight') && item.submenu && !item.disabled) {
                  e.preventDefault();
                  e.stopPropagation();
                  openSub(i, e.currentTarget);
                  setTimeout(() => (document.querySelector(`.menu[data-depth="${depth + 1}"] [role=menuitem]`) as HTMLElement | null)?.focus());
                } else if ((e.key === 'Enter' || e.key === ' ') && !item.disabled) {
                  e.preventDefault();
                  closeMenu();
                  item.onSelect?.();
                }
              }}
            >
              <span className="menu-icon">{item.checked ? <Icon name="check" /> : item.icon ? <Icon name={item.icon} /> : null}</span>
              <span className="menu-label">{item.label}</span>
              {item.shortcut && <span className="menu-shortcut">{item.shortcut}</span>}
              {item.submenu && <Icon name="chevronRight" size={12} />}
            </div>
          );
        })}
      </div>
      {sub && (() => {
        const it = items[sub.index];
        if (it === 'separator' || 'heading' in it || !it.submenu) return null;
        return (
          <MenuList key={sub.index} items={it.submenu} x={sub.x} y={sub.y} depth={depth + 1} onClose={() => setSub(null)} />
        );
      })()}
    </>
  );
}

export function MenuHost() {
  const m = useMenu();
  useEffect(() => {
    if (!m) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest('.menu')) closeMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu();
    };
    const onResize = () => closeMenu();
    // Delay so the opening pointer event does not immediately close the menu.
    const t = setTimeout(() => {
      window.addEventListener('pointerdown', onDown, true);
    });
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [m]);
  if (!m) return null;
  return createPortal(
    <div className="menu-layer" onContextMenu={(e) => e.preventDefault()}>
      <MenuList key={`${m.x},${m.y}`} items={m.items} x={m.x} y={m.y} depth={0} onClose={closeMenu} />
    </div>,
    document.body,
  );
}

/**
 * Long-press support for touch: returns pointer handlers that call `onLong`
 * after the pointer is held still for `ms`.
 */
export function longPress(onLong: (x: number, y: number) => void, ms = 520) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let start = { x: 0, y: 0 };
  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      start = { x: e.clientX, y: e.clientY };
      cancel();
      timer = setTimeout(() => {
        timer = null;
        onLong(start.x, start.y);
      }, ms);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (timer && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
  };
}
