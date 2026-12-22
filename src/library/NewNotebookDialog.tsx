/** Notebook creation dialog: title, cover, collection, page size, paper and preset. */
import { useState } from 'react';
import { COVER_COLORS, COVER_MOTIFS, PAGE_SIZES, PAPER_TEMPLATES, PRESETS, TEMPLATE_ORDER } from '../model/catalog';
import type { CoverColor, CoverMotif, PaperTemplateId } from '../model/types';
import { Paper } from '../editor/Paper';
import * as A from '../state/actions';
import { useApp } from '../state/store';
import { Dialog } from '../ui/dialogs';
import { NotebookCover } from './NotebookCover';

export function NewNotebookDialog({ onClose, defaultCollection = null, defaultFolder = null, openAfter = true }: { onClose: () => void; defaultCollection?: string | null; defaultFolder?: string | null; openAfter?: boolean }) {
  const collections = useApp((s) => s.collections);
  const [title, setTitle] = useState('');
  const [color, setColor] = useState<CoverColor>('lavender');
  const [motif, setMotif] = useState<CoverMotif>('dots');
  const [collectionId, setCollectionId] = useState<string | null>(defaultCollection);
  const [pageSizeId, setPageSizeId] = useState('a4');
  const [template, setTemplate] = useState<PaperTemplateId>('ruled');
  const [presetId, setPresetId] = useState('general');

  const create = () => {
    // Created inside the folder being viewed, unless the user picked another collection.
    const folderId = collectionId === defaultCollection ? defaultFolder : null;
    const nb = A.createNotebook({ title, color, motif, collectionId, pageSizeId, template, presetId, folderId });
    onClose();
    A.notify(`Created “${nb.title}”`);
    if (openAfter) A.openNotebook(nb.id, { newTab: true });
  };

  return (
    <Dialog
      title="New notebook"
      onClose={onClose}
      width={640}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={create}>Create notebook</button>
        </>
      }
    >
      <div className="new-nb">
        <div className="new-nb-preview">
          <NotebookCover cover={{ color, motif }} title={title || 'Untitled notebook'} />
        </div>
        <div className="new-nb-form">
          <label className="field">
            <span>Title</span>
            <input autoFocus value={title} placeholder="Untitled notebook" onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} />
          </label>
          <fieldset className="field">
            <legend>Cover colour</legend>
            <div className="chip-row" role="radiogroup" aria-label="Cover colour">
              {COVER_COLORS.map((c) => (
                <button key={c.id} role="radio" aria-checked={color === c.id} aria-label={c.name} title={c.name} className={`color-chip cover-${c.id}`} onClick={() => setColor(c.id)} />
              ))}
            </div>
          </fieldset>
          <fieldset className="field">
            <legend>Cover style</legend>
            <div className="chip-row" role="radiogroup" aria-label="Cover style">
              {COVER_MOTIFS.map((m) => (
                <button key={m.id} role="radio" aria-checked={motif === m.id} className="motif-chip" title={m.name} onClick={() => setMotif(m.id)}>
                  <NotebookCover cover={{ color, motif: m.id }} small />
                  <span>{m.name}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <div className="field-row">
            <label className="field">
              <span>Collection</span>
              <select value={collectionId ?? ''} onChange={(e) => setCollectionId(e.target.value || null)}>
                <option value="">None</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Page size</span>
              <select value={pageSizeId} onChange={(e) => setPageSizeId(e.target.value)}>
                {PAGE_SIZES.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Starter preset</span>
              <select value={presetId} onChange={(e) => setPresetId(e.target.value)} title={PRESETS.find((p) => p.id === presetId)?.description}>
                {PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </label>
          </div>
          {collectionId === defaultCollection && defaultFolder && (
            <p className="muted small">Will be created in {A.locationName({ collectionId: defaultCollection!, folderId: defaultFolder })}.</p>
          )}
          <fieldset className="field">
            <legend>Paper</legend>
            <div className="paper-row" role="radiogroup" aria-label="Paper template">
              {TEMPLATE_ORDER.map((t) => (
                <button key={t} role="radio" aria-checked={template === t} className="paper-chip" title={PAPER_TEMPLATES[t].description} onClick={() => setTemplate(t)}>
                  <span className="paper-sample">
                    <span style={{ transform: 'scale(0.5)', transformOrigin: '0 0', position: 'absolute', left: 0, top: 0, width: 124, height: 160 }}>
                      <Paper template={t} width={124} height={160} />
                    </span>
                  </span>
                  <span>{PAPER_TEMPLATES[t].name}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <p className="muted small">{PRESETS.find((p) => p.id === presetId)?.description}</p>
        </div>
      </div>
    </Dialog>
  );
}

/** Ask the app shell to show the New notebook dialog (works from any screen). */
export const requestNewNotebook = (collectionId: string | null = null, folderId: string | null = null) =>
  window.dispatchEvent(new CustomEvent('notebook:new', { detail: { collectionId, folderId } }));
