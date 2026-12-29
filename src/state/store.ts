/**
 * Application store: a tiny external store read with useSyncExternalStore.
 * Components subscribe to slices through selectors, so a change to one page
 * only re-renders the components that read that page.
 */
import { useSyncExternalStore } from 'react';
import type { Collection, Folder, Notebook, Workspace } from '../model/types';
import { emptyWorkspace } from '../model/workspace';

export type Tool = 'select' | 'pen' | 'highlighter' | 'eraser';

export interface ToolSettings {
  /** The main editor toolbar is hidden to give the notes more room (0.6). Editing stays available. */
  toolbarHidden: boolean;
  tool: Tool;
  penColor: string;
  penWidth: number;
  highlighterColor: string;
  highlighterWidth: number;
  eraserSize: number;
  /** 'stroke' erases only where the eraser passes; 'object' removes whole strokes. */
  eraserMode: 'stroke' | 'object';
  /** Object positioning (0.3). */
  snapToGrid: boolean;
  smartGuides: boolean;
  showGrid: boolean;
  /** Snap grid spacing in page units. */
  gridSize: number;
}

export type SaveState = 'loading' | 'saved' | 'saving' | 'pending' | 'error' | 'unavailable';

export type LibrarySection =
  | { kind: 'all' }
  | { kind: 'favorites' }
  | { kind: 'recent' }
  | { kind: 'trash' }
  | { kind: 'collection'; id: string; /** Folder being viewed inside the collection (0.3). */ folderId?: string | null }
  /** The Folders section: every folder, whatever its collection (0.4). */
  | { kind: 'folders'; folderId?: string | null };

export type SortKey = 'custom' | 'modified' | 'created' | 'title' | 'opened';

export interface NavRequest {
  pageId: string;
  nonce: number;
  highlight?: { objectId: string; row?: number; col?: number };
}

export interface Toast {
  id: number;
  message: string;
  kind: 'info' | 'error';
}

export interface AppState {
  ready: boolean;
  screen: 'library' | 'editor';
  notebooks: Record<string, Notebook>;
  collections: Collection[];
  /** Library folders inside collections (0.3), persisted in meta 'folders'. */
  folders: Folder[];
  workspace: Workspace;
  tools: ToolSettings;
  save: { state: SaveState; message?: string; lastSavedAt?: number };
  library: { section: LibrarySection; layout: 'grid' | 'list'; sort: SortKey; query: string };
  sidebarOpen: boolean;
  /** Pane id → one-shot navigation request (not persisted). */
  nav: Record<string, NavRequest>;
  /** Pane id that is temporarily expanded to fill the workspace. */
  expandedPaneId: string | null;
  historyVersion: number;
  /** Extracted PDF text per PDF id (one string per page), for search. Not part of notebooks. */
  pdfText: Record<string, string[]>;
  toast: Toast | null;
}

export const defaultTools: ToolSettings = {
  tool: 'pen',
  penColor: '#1d1b2e',
  penWidth: 2.5,
  highlighterColor: '#fff07a',
  highlighterWidth: 18,
  eraserSize: 10,
  eraserMode: 'stroke',
  snapToGrid: false,
  smartGuides: true,
  showGrid: false,
  gridSize: 12,
  toolbarHidden: false,
};

const initial: AppState = {
  ready: false,
  screen: 'editor',
  notebooks: {},
  collections: [],
  folders: [],
  workspace: emptyWorkspace(),
  tools: defaultTools,
  save: { state: 'loading' },
  library: { section: { kind: 'all' }, layout: 'grid', sort: 'modified', query: '' },
  sidebarOpen: typeof window === 'undefined' ? true : window.innerWidth >= 900,
  nav: {},
  expandedPaneId: null,
  historyVersion: 0,
  pdfText: {},
  toast: null,
};

type Listener = () => void;
let state: AppState = initial;
const listeners = new Set<Listener>();

export const getState = () => state;

export function setState(update: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const patch = typeof update === 'function' ? update(state) : update;
  let changed = false;
  for (const k in patch) {
    if ((patch as Record<string, unknown>)[k] !== (state as unknown as Record<string, unknown>)[k]) {
      changed = true;
      break;
    }
  }
  if (!changed) return;
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function subscribe(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useApp<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state), () => selector(state));
}

/** For tests. */
export function resetState() {
  state = initial;
}
