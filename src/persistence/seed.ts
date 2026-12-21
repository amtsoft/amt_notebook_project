/** Example content created on first launch. Everything here is ordinary, editable data. */
import { PAGE_SIZES } from '../model/catalog';
import { newId } from '../model/ids';
import { createPage } from '../model/notebook';
import { createTable, mergeRange } from '../model/table';
import type { Collection, InkStroke, Notebook, Page, TableObject, TextObject, Workspace } from '../model/types';
import { createPane, createTab } from '../model/workspace';

const DAY = 86_400_000;

function stroke(tool: InkStroke['tool'], color: string, width: number, pts: [number, number][], pressure = false): InkStroke {
  const points: number[] = [];
  pts.forEach(([x, y], i) => points.push(x, y, pressure ? 0.35 + 0.4 * Math.sin((i / pts.length) * Math.PI) : 0.5));
  return { id: newId('stk'), tool, color, width, points, hasPressure: pressure, createdAt: Date.now() };
}

const line = (x1: number, y1: number, x2: number, y2: number, n = 12): [number, number][] =>
  Array.from({ length: n + 1 }, (_, i) => [x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n + Math.sin(i) * 0.6]);

const ellipse = (cx: number, cy: number, rx: number, ry: number): [number, number][] =>
  Array.from({ length: 41 }, (_, i) => {
    const a = (i / 40) * Math.PI * 2.1 - 0.3;
    return [cx + Math.cos(a) * rx * (1 + i * 0.002), cy + Math.sin(a) * ry];
  });

const check = (x: number, y: number): [number, number][] => [
  [x, y], [x + 4, y + 5], [x + 8, y + 10], [x + 14, y + 2], [x + 20, y - 7], [x + 26, y - 14],
];

/** A loose cursive-looking scribble, so the page looks handwritten without claiming to be text. */
function scribble(x: number, y: number, width: number, seed = 1): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= width; i += 2.2) {
    const t = i / 9 + seed;
    pts.push([x + i + Math.sin(t * 2.1) * 3, y + Math.sin(t) * 6 + Math.cos(t * 3.3 + seed) * 3]);
  }
  return pts;
}

const arrow = (x1: number, y1: number, x2: number, y2: number): [number, number][][] => {
  const a = Math.atan2(y2 - y1, x2 - x1);
  return [
    line(x1, y1, x2, y2, 16),
    [[x2 - Math.cos(a - 0.5) * 12, y2 - Math.sin(a - 0.5) * 12], [x2, y2], [x2 - Math.cos(a + 0.5) * 12, y2 - Math.sin(a + 0.5) * 12]],
  ];
};

function text(x: number, y: number, width: number, body: string, fontSize = 15): TextObject {
  return { type: 'text', id: newId('txt'), x, y, width, text: body, fontSize };
}

function table(x: number, y: number, rows: string[][], colWidths: number[], headerBg = '#efe9ff'): TableObject {
  const t = createTable({ x, y, rows: rows.length, cols: colWidths.length });
  t.colWidths = colWidths;
  t.cells = t.cells.map((c) => ({
    ...c,
    text: rows[c.row]?.[c.col] ?? '',
    ...(c.row === 0 ? { background: headerBg } : {}),
  }));
  return t;
}

function page(template: Page['template'], title: string, objects: Page['objects'], strokes: InkStroke[] = [], bookmarked = false): Page {
  return { ...createPage(template, title), objects, strokes, bookmarked };
}

export function createSeed(): { notebooks: Notebook[]; collections: Collection[]; workspace: Workspace } {
  const now = Date.now();
  const collections: Collection[] = [
    { id: 'col_university', name: 'University', color: 'lavender', createdAt: now },
    { id: 'col_personal', name: 'Personal', color: 'peach', createdAt: now },
    { id: 'col_projects', name: 'Projects', color: 'mint', createdAt: now },
  ];
  const a4 = PAGE_SIZES[0];

  /* ---------------- Reading Notes */
  const vocab = table(
    56, 560,
    [
      ['Term', 'Meaning', 'Example'],
      ['Working memory', 'Small, short-lived store used while thinking', 'Holding a phone number'],
      ['Chunking', 'Grouping items so they count as one', 'FBI-CIA-USA'],
      ['Spacing effect', 'Reviews spread out beat cramming', '1, 3, 7, 14 days'],
      ['Retrieval practice', 'Recalling from memory strengthens it', 'Flashcards, self-quiz'],
      ['Interleaving', 'Mixing problem types during practice', 'Alternate topics'],
    ],
    [170, 270, 240],
  );
  const reading1 = page('ruled', 'Ch. 3 — Memory', [
    text(56, 70, 680, 'Chapter 3 · How memory works', 24),
    text(56, 130, 680,
      'Main idea: remembering is reconstruction, not playback. Every time we recall something we rebuild it, which is why testing yourself changes what you remember.\n\nThree stages: encoding → storage → retrieval. Most forgetting is a retrieval failure, not lost storage.', 15),
    text(56, 330, 680, 'Questions to bring to the seminar:\n• Is chunking a strategy or a by-product of expertise?\n• How long should the first review gap be?', 15),
    vocab,
  ], [
    stroke('highlighter', '#fff07a', 18, line(60, 92, 395, 92, 10)),
    stroke('pen', '#c8324a', 2.5, ellipse(205, 232, 130, 22), true),
    ...arrow(470, 470, 560, 545).map((p) => stroke('pen', '#2f5bd3', 2.5, p, true)),
    stroke('pen', '#2f5bd3', 2.2, scribble(560, 470, 160, 2), true),
    stroke('highlighter', '#b6f2cf', 20, line(60, 680, 732, 680, 14)),
    stroke('pen', '#1d1b2e', 2.5, check(740, 610), true),
  ], true);
  const reading2 = page('ruled', 'Ch. 4 — Attention', [
    text(56, 70, 680, 'Chapter 4 · Attention and load', 24),
    text(56, 130, 680, 'Attention is a bottleneck: we can switch quickly but we do not truly do two demanding things at once. Every switch has a cost.\n\nCognitive load\n– intrinsic: difficulty of the material\n– extraneous: caused by poor presentation\n– germane: effort that builds understanding', 15),
  ], [
    stroke('pen', '#7b46c9', 2.2, scribble(80, 420, 300, 4), true),
    stroke('pen', '#7b46c9', 2.2, scribble(80, 452, 240, 7), true),
    stroke('highlighter', '#ffc6dd', 18, line(60, 200, 520, 200, 10)),
  ]);
  const reading3 = page('hanzi', 'Character practice', [text(56, 40, 680, '记忆 · memory     注意 · attention', 18)], [
    ...[[0, 0], [72, 0], [144, 0]].flatMap(([dx]) => [
      stroke('pen', '#1d1b2e', 3, line(84 + dx, 108, 120 + dx, 108, 6), true),
      stroke('pen', '#1d1b2e', 3, line(102 + dx, 90, 102 + dx, 150, 8), true),
    ]),
  ]);
  const readingNotes: Notebook = {
    id: 'nb_reading', title: 'Reading Notes', cover: { color: 'lavender', motif: 'leaf' },
    collectionId: 'col_university', favorite: true, pageSize: a4, defaultTemplate: 'ruled',
    pages: [reading1, reading2, reading3], createdAt: now - 20 * DAY, modifiedAt: now - 1 * DAY,
    lastOpenedAt: now - DAY, deletedAt: null, presetId: 'general',
  };

  /* ---------------- Weekly Planner */
  const week = table(
    48, 120,
    [
      ['Day', 'Focus', 'Tasks', 'Done'],
      ['Mon', 'Lecture prep', 'Read ch. 3, make flashcards', ''],
      ['Tue', 'Problem set', 'Stats sheet Q1–Q6', ''],
      ['Wed', 'Lab', 'Write up results', ''],
      ['Thu', 'Review', 'Spaced review: ch. 1–3', ''],
      ['Fri', 'Project', 'Draft notebook spec', ''],
      ['Sat', 'Rest', 'Market, long walk', ''],
      ['Sun', 'Plan', 'Plan next week', ''],
    ],
    [80, 160, 360, 96],
    '#fff3b8',
  );
  const merged = mergeRange(week, { r1: 6, c1: 1, r2: 7, c2: 1 });
  const weekTable = merged.ok ? merged.value : week;
  const plannerP1 = page('dots', 'This week', [text(48, 52, 600, 'Week 51 · goals', 24), weekTable,
    text(48, 520, 690, 'Habits: 8h sleep · 20 min reading · walk outside', 15)], [
    stroke('pen', '#23875a', 2.5, check(752, 166), true),
    stroke('pen', '#23875a', 2.5, check(752, 198), true),
    stroke('highlighter', '#ffd3a8', 18, line(130, 268, 740, 268, 12)),
    stroke('pen', '#c8324a', 2.2, ellipse(380, 300, 120, 16), true),
  ], true);
  const budget = table(48, 120, [
    ['Item', 'Planned', 'Actual'],
    ['Rent', '', ''],
    ['Groceries', '', ''],
    ['Transport', '', ''],
    ['Books', '', ''],
  ], [260, 140, 140], '#e3f7ec');
  const plannerP2 = page('dots', 'Monthly budget', [text(48, 52, 600, 'December budget', 24), budget]);
  const plannerP3 = page('ruled', 'Notes', [text(56, 70, 680, 'Ideas and loose notes', 20)], [
    stroke('pen', '#1d1b2e', 2.2, scribble(70, 150, 420, 1), true),
    stroke('pen', '#1d1b2e', 2.2, scribble(70, 182, 360, 5), true),
  ]);
  const planner: Notebook = {
    id: 'nb_planner', title: 'Weekly Planner', cover: { color: 'butter', motif: 'stars' },
    collectionId: 'col_personal', favorite: false, pageSize: a4, defaultTemplate: 'dots',
    pages: [plannerP1, plannerP2, plannerP3], createdAt: now - 40 * DAY, modifiedAt: now - 2 * 3600_000,
    lastOpenedAt: now - 3600_000, deletedAt: null, presetId: 'planner',
  };

  /* ---------------- Research */
  const lit = table(48, 150, [
    ['Source', 'Method', 'Key finding', 'Use?'],
    ['Paper A (2019)', 'Survey, n = 420', 'Students switch apps every 3–4 min while studying', 'Yes'],
    ['Paper B (2021)', 'Lab study', 'Side-by-side layout reduced look-up time', 'Yes'],
    ['Paper C (2022)', 'Interviews', 'Tablet users want fewer modal dialogs', 'Maybe'],
    ['Paper D (2023)', 'Log analysis', 'Most sessions use 2+ documents', 'Yes'],
  ], [150, 140, 300, 90], '#e4f0fd');
  const research1 = page('grid', 'Literature table', [text(48, 60, 700, 'Multitasking in study tools — sources', 22), lit,
    text(48, 470, 690, 'Next: find a study on handwriting vs typing for recall.', 15)], [
    stroke('highlighter', '#fff07a', 18, line(200, 262, 640, 262, 12)),
    stroke('pen', '#c8324a', 2.4, scribble(560, 520, 170, 3), true),
  ]);
  const research2 = page('grid', 'Interface sketch', [text(48, 60, 700, 'Split view sketch', 22)], [
    stroke('pen', '#1d1b2e', 2, [[80, 140], [720, 140], [720, 560], [80, 560], [80, 140]]),
    stroke('pen', '#1d1b2e', 2, line(400, 140, 400, 560, 8)),
    stroke('pen', '#2f5bd3', 2, scribble(110, 200, 240, 2), true),
    stroke('pen', '#23875a', 2, scribble(430, 200, 240, 6), true),
    stroke('highlighter', '#bfe0ff', 22, line(84, 170, 716, 170, 10)),
  ], true);
  const research3 = page('blank', 'Interview questions', [
    text(48, 60, 700, 'Interview questions', 22),
    text(48, 120, 700, '1. How many documents do you keep open while studying?\n2. What makes switching between them slow?\n3. When do you write by hand instead of typing?', 15),
  ]);
  const research: Notebook = {
    id: 'nb_research', title: 'Research', cover: { color: 'powder', motif: 'grid' },
    collectionId: 'col_projects', favorite: true, pageSize: a4, defaultTemplate: 'grid',
    pages: [research1, research2, research3], createdAt: now - 10 * DAY, modifiedAt: now - 5 * DAY,
    lastOpenedAt: now - 2 * DAY, deletedAt: null, presetId: 'general',
  };

  const left = createPane(readingNotes.id, reading1.id, 0.72);
  const right = createPane(planner.id, plannerP1.id, 0.72);
  const splitTab = createTab([left, right]);
  const researchTab = createTab([createPane(research.id, research1.id, 0.9)]);
  const workspace: Workspace = { version: 1, tabs: [splitTab, researchTab], activeTabId: splitTab.id };

  return { notebooks: [readingNotes, planner, research], collections, workspace };
}
