/** Application shell: boot, screen switching and global overlays. */
import { useEffect, useState } from 'react';
import { EditorScreen } from '../editor/EditorScreen';
import { LibraryScreen } from '../library/LibraryScreen';
import { NewNotebookDialog } from '../library/NewNotebookDialog';
import { FolderDialogs, LibDragLayer } from '../library/Folders';
import { installUnloadFlush } from '../persistence/autosave';
import * as A from '../state/actions';
import { setState, useApp } from '../state/store';
import { DialogHost } from '../ui/dialogs';
import { Icon } from '../ui/Icon';
import { MenuHost } from '../ui/menu';
import { DragLayer } from '../workspace/DragLayer';

function Toast() {
  const toast = useApp((s) => s.toast);
  if (!toast) return null;
  return (
    <div className={`toast ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
      <Icon name={toast.kind === 'error' ? 'alert' : 'check'} />
      <span>{toast.message}</span>
      <button className="btn icon flat" aria-label="Dismiss" onClick={() => setState({ toast: null })}>
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}

function StorageBanner() {
  const save = useApp((s) => s.save);
  const [hidden, setHidden] = useState(false);
  if (save.state !== 'unavailable' || hidden) return null;
  return (
    <div className="banner" role="alert">
      <Icon name="alert" />
      <span>
        <strong>Browser storage is unavailable, so nothing will be saved.</strong> {save.message} You can still try the app and use “Back up all” in the
        library to download your work.
      </span>
      <button className="btn small" onClick={() => setHidden(true)}>Dismiss</button>
    </div>
  );
}

export function App() {
  const ready = useApp((s) => s.ready);
  const screen = useApp((s) => s.screen);
  const [newNb, setNewNb] = useState<{ collectionId: string | null; folderId: string | null } | null>(null);

  useEffect(() => {
    void A.initApp();
    installUnloadFlush();
    const on = (e: Event) => setNewNb({ collectionId: (e as CustomEvent).detail?.collectionId ?? null, folderId: (e as CustomEvent).detail?.folderId ?? null });
    window.addEventListener('notebook:new', on);
    return () => window.removeEventListener('notebook:new', on);
  }, []);

  if (!ready) {
    return (
      <div className="boot">
        <Icon name="notebook" size={28} />
        <span>Opening notebooks…</span>
      </div>
    );
  }

  return (
    <div className="app">
      <StorageBanner />
      {screen === 'library' ? <LibraryScreen /> : <EditorScreen />}
      {newNb && <NewNotebookDialog onClose={() => setNewNb(null)} defaultCollection={newNb.collectionId} defaultFolder={newNb.folderId} />}
      <FolderDialogs />
      <LibDragLayer />
      <MenuHost />
      <DialogHost />
      <DragLayer />
      <Toast />
    </div>
  );
}
