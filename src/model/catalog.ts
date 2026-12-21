/** Static catalogues: paper templates, page sizes, covers and creation presets. */
import type { CoverColor, CoverMotif, PageSize, PaperTemplate, PaperTemplateId } from './types';

export const PAPER_TEMPLATES: Record<PaperTemplateId, PaperTemplate> = {
  blank: { id: 'blank', name: 'Blank', description: 'Plain white paper', spacing: 0 },
  ruled: { id: 'ruled', name: 'Ruled', description: 'Horizontal lines with a margin', spacing: 32 },
  grid: { id: 'grid', name: 'Grid', description: 'Square grid', spacing: 24 },
  dots: { id: 'dots', name: 'Dot grid', description: 'Evenly spaced dots', spacing: 24 },
  hanzi: {
    id: 'hanzi',
    name: 'Character grid',
    description: 'Chinese character practice squares with guide lines',
    spacing: 72,
  },
};

export const TEMPLATE_ORDER: PaperTemplateId[] = ['blank', 'ruled', 'grid', 'dots', 'hanzi'];

export const PAGE_SIZES: PageSize[] = [
  { id: 'a4', name: 'A4 portrait', width: 794, height: 1123 },
  { id: 'a4-landscape', name: 'A4 landscape', width: 1123, height: 794 },
  { id: 'letter', name: 'US Letter', width: 816, height: 1056 },
  { id: 'a5', name: 'A5 portrait', width: 559, height: 794 },
  { id: 'square', name: 'Square', width: 900, height: 900 },
];

export const COVER_COLORS: { id: CoverColor; name: string }[] = [
  { id: 'lavender', name: 'Lavender' },
  { id: 'mint', name: 'Mint' },
  { id: 'powder', name: 'Powder blue' },
  { id: 'peach', name: 'Peach' },
  { id: 'butter', name: 'Pale yellow' },
  { id: 'rose', name: 'Rose' },
];

export const COVER_MOTIFS: { id: CoverMotif; name: string }[] = [
  { id: 'plain', name: 'Plain' },
  { id: 'dots', name: 'Dots' },
  { id: 'waves', name: 'Waves' },
  { id: 'stripes', name: 'Stripes' },
  { id: 'stars', name: 'Stars' },
  { id: 'leaf', name: 'Leaf' },
  { id: 'grid', name: 'Grid' },
];

export const INK_COLORS = {
  pen: ['#1d1b2e', '#2f5bd3', '#c8324a', '#23875a', '#7b46c9', '#d9741c'],
  highlighter: ['#fff07a', '#b6f2cf', '#ffc6dd', '#bfe0ff', '#ffd3a8'],
};

export const PEN_WIDTHS = [1.5, 2.5, 4, 7];
export const HIGHLIGHTER_WIDTHS = [12, 18, 26];

export const CELL_BACKGROUNDS = [
  { id: '', name: 'None' },
  { id: '#efe9ff', name: 'Lavender' },
  { id: '#e3f7ec', name: 'Mint' },
  { id: '#e4f0fd', name: 'Powder blue' },
  { id: '#ffeadb', name: 'Peach' },
  { id: '#fff7cf', name: 'Pale yellow' },
];

/* ------------------------------------------------------------------ Presets */

/**
 * A preset configures a new notebook. Today presets only set defaults and
 * starter pages; discipline presets (medicine, engineering, linguistics,
 * mathematics) can later add their own page formats, tables and tools by
 * adding entries here — nothing else in the app needs to change.
 */
export interface StarterPage {
  title: string;
  template?: PaperTemplateId;
  table?: { rows: number; cols: number; header?: string[] };
}

export interface NotebookPreset {
  id: string;
  name: string;
  description: string;
  defaultTemplate?: PaperTemplateId;
  pageSizeId?: string;
  starterPages?: StarterPage[];
}

export const PRESETS: NotebookPreset[] = [
  { id: 'general', name: 'General', description: 'One page using the paper you choose.' },
  {
    id: 'language',
    name: 'Language practice',
    description: 'Character grid pages and a vocabulary table.',
    defaultTemplate: 'hanzi',
    starterPages: [
      { title: 'Vocabulary', template: 'ruled', table: { rows: 8, cols: 3, header: ['Word', 'Reading', 'Meaning'] } },
      { title: 'Practice 1', template: 'hanzi' },
    ],
  },
  {
    id: 'planner',
    name: 'Weekly planning',
    description: 'A week overview table followed by a notes page.',
    defaultTemplate: 'dots',
    starterPages: [
      {
        title: 'This week',
        template: 'dots',
        table: { rows: 8, cols: 2, header: ['Day', 'Plan'] },
      },
      { title: 'Notes', template: 'ruled' },
    ],
  },
];
