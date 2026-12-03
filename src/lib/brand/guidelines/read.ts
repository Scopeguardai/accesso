import {
  clusters,
  gap,
  height,
  inside,
  isBlob,
  larger,
  num,
  pageShapes,
  unionBox,
  width,
  type Box,
  type Matrix,
  type Shape,
} from '../pdf-graphics';

/**
 * Reads brand guidelines page by page, without the agent: the text with the
 * real fonts it is set in, every drawing that could be the logo (in its own
 * colours, with where it sits on the page), embedded pictures, colour swatches
 * with the codes printed beside them, and the colour codes in the text. The
 * agent then looks at the pages and decides; nothing here decides.
 */

export class GuidelinesError extends Error {}

export type TextRun = { text: string; size: number; font: string; x: number; y: number; w: number };

export type FontUse = {
  /** The family, worked out from the PostScript name: "SourceSerif4Roman-12pt" → "Source Serif 4". */
  family: string;
  names: string[];
  weights: number[];
  italic: boolean;
  chars: number;
  pages: number[];
  sizes: number[];
};

export type Candidate = {
  id: string;
  page: number;
  kind: 'drawing' | 'picture';
  box: Box;
  /** For drawings: the fill colours, most used first. */
  colours: string[];
  shapes: number;
  /** For drawings: the SVG in its own colours, and in one colour that follows the slide. */
  svg?: string;
  mono?: string;
  /** For a group of drawings set together (a symbol beside a wordmark), the ids of its parts. */
  parts?: string[];
  /** Other pages where the same drawing appears. */
  alsoOn: number[];
  /** The shapes themselves, kept while the guidelines are being read so chosen drawings can be combined. */
  group?: Shape[];
};

export type Swatch = { page: number; colour: string; box: Box; label: string };

export type GuidePage = {
  n: number;
  w: number;
  h: number;
  text: string;
  /** The largest line of text near the top: usually the page's heading. */
  heading: string;
  background: string | null;
  runs: TextRun[];
  swatches: Swatch[];
  /** Colour codes written in the text, as #RRGGBB (from HEX or RGB values). */
  codes: string[];
};

export type Reading = { pages: GuidePage[]; candidates: Candidate[]; fonts: FontUse[]; pageCount: number };

const MAX_BYTES = 40_000_000;
const MAX_PAGES = 80;
const MAX_PER_PAGE = 16;

/* ---------- Fonts ---------- */

const WEIGHTS: [RegExp, number][] = [
  [/hairline|thin/i, 100],
  [/extra ?light|ultra ?light/i, 200],
  [/semi ?light|light/i, 300],
  [/semi ?bold|demi ?bold|demi/i, 600],
  [/extra ?bold|ultra ?bold/i, 800],
  [/black|heavy/i, 900],
  [/bold/i, 700],
  [/medium/i, 500],
  [/regular|book|roman|normal|plain|text/i, 400],
];
const STYLE_WORDS =
  /\b(hairline|thin|extra ?light|ultra ?light|semi ?light|light|regular|book|roman|normal|plain|medium|semi ?bold|demi ?bold|demi|bold|extra ?bold|ultra ?bold|black|heavy|italic|oblique|it|mt|ps|psmt|\d+pt|condensed ?)$/i;

/** "AAAAAA+SourceSerif4Roman-12pt" → { family: "Source Serif 4", weight: 400, italic: false }. */
export function parseFontName(ps: string): { family: string; weight: number; italic: boolean } {
  const bare = ps.replace(/^[A-Z]{6}\+/, '').replace(/,.*$/, '');
  const [base, ...rest] = bare.split('-');
  const style = rest.join(' ');
  const spaced = base
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .replace(/(\d)([A-Z])/g, '$1 $2')
    .replace(/[_]+/g, ' ')
    .trim();
  // Style words glued to the family ("GothamBook", "SourceSerif4Roman", "ArialMT") come off the end.
  let family = spaced;
  let tail = '';
  for (let i = 0; i < 4; i += 1) {
    const m = STYLE_WORDS.exec(family);
    if (!m || m.index === 0) break;
    tail = `${m[0]} ${tail}`;
    family = family.slice(0, m.index).trim();
  }
  const words = `${style} ${tail}`;
  const weight = WEIGHTS.find(([re]) => re.test(words))?.[1] ?? 400;
  return { family: family || bare, weight, italic: /italic|oblique|\bit\b/i.test(words) };
}

/* ---------- Colour codes in text ---------- */

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

export function colourCodes(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/(?:#|\bhex\b\s*:?\s*#?|\bhtml\b\s*:?\s*#?)\s*([0-9a-f]{6})\b/gi)) found.add(`#${m[1].toUpperCase()}`);
  for (const m of text.matchAll(/\brgb\b\s*:?\s*\(?\s*(\d{1,3})[\s,/]+(\d{1,3})[\s,/]+(\d{1,3})/gi)) {
    const [r, g, b] = [m[1], m[2], m[3]].map(Number);
    if ([r, g, b].every((v) => v <= 255)) found.add(`#${hex2(r)}${hex2(g)}${hex2(b)}`.toUpperCase());
  }
  for (const m of text.matchAll(/\bR\s*:?\s*(\d{1,3})\s+G\s*:?\s*(\d{1,3})\s+B\s*:?\s*(\d{1,3})\b/g)) {
    const [r, g, b] = [m[1], m[2], m[3]].map(Number);
    if ([r, g, b].every((v) => v <= 255)) found.add(`#${hex2(r)}${hex2(g)}${hex2(b)}`.toUpperCase());
  }
  return [...found];
}

/* ---------- Drawings ---------- */

export function svgOf(group: Shape[], box: Box, mono: boolean): string {
  const pad = larger(box) * 0.02;
  const view = [box[0] - pad, box[1] - pad, width(box) + pad * 2, height(box) + pad * 2].map(num).join(' ');
  const strokeOf = (s: Shape, colour: string) =>
    s.stroke
      ? ` stroke="${colour}" stroke-width="${num(s.stroke.width)}" stroke-linecap="${['butt', 'round', 'square'][s.stroke.cap] ?? 'butt'}" stroke-linejoin="${['miter', 'round', 'bevel'][s.stroke.join] ?? 'miter'}"`
      : '';
  let paths: string;
  if (!mono) {
    paths = group
      .map((s) => `<path d="${s.d}"${s.evenOdd ? ' fill-rule="evenodd"' : ''} fill="${s.fill === 'none' ? 'none' : s.fill.toUpperCase()}"${strokeOf(s, s.stroke?.colour.toUpperCase() ?? '')}/>`)
      .join('');
  } else {
    // In one colour, a detail drawn on top of a shape in another colour (the sun on a circle, a
    // white knockout) must stay visible, so it becomes a hole in the shape beneath it.
    const holes = new Map<number, string[]>();
    const own: number[] = [];
    group.forEach((s, i) => {
      let under = -1;
      for (let j = i - 1; j >= 0 && s.fill !== 'none' && !s.stroke; j -= 1) {
        if (group[j].fill !== 'none' && group[j].fill !== s.fill && inside(s.box, group[j].box) && width(s.box) * height(s.box) < width(group[j].box) * height(group[j].box) * 0.9) {
          under = j;
          break;
        }
      }
      if (under >= 0 && own.includes(under)) holes.set(under, [...(holes.get(under) ?? []), s.d]);
      else own.push(i);
    });
    paths = own
      .map((i) => {
        const extra = holes.get(i);
        const g = group[i];
        const outline = strokeOf(g, 'currentColor') + (g.fill === 'none' ? ' fill="none"' : '');
        return extra
          ? `<path d="${g.d}${extra.join('')}" fill-rule="evenodd"${outline}/>`
          : `<path d="${g.d}"${g.evenOdd ? ' fill-rule="evenodd"' : ''}${outline}/>`;
      })
      .join('');
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}"${mono ? ' fill="currentColor"' : ''}>${paths}</svg>`;
}

const near = (a: string, b: string) => {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return Math.abs(x[0] - y[0]) + Math.abs(x[1] - y[1]) + Math.abs(x[2] - y[2]) < 24;
};

function coloursOf(group: Shape[]): string[] {
  const area = new Map<string, number>();
  for (const s of group) {
    const a = width(s.box) * height(s.box);
    if (s.fill !== 'none') area.set(s.fill.toUpperCase(), (area.get(s.fill.toUpperCase()) ?? 0) + a);
    if (s.stroke) area.set(s.stroke.colour.toUpperCase(), (area.get(s.stroke.colour.toUpperCase()) ?? 0) + a * 0.2);
  }
  return [...area.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}

/** Drawings set side by side or stacked closely enough to read as one logo: a symbol and its wordmark. */
function lockups(parts: Box[]): number[][] {
  const parent = parts.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let a = 0; a < parts.length; a += 1) {
    for (let b = a + 1; b < parts.length; b += 1) {
      const [p, q] = [parts[a], parts[b]];
      const vOverlap = Math.min(p[3], q[3]) - Math.max(p[1], q[1]);
      const hOverlap = Math.min(p[2], q[2]) - Math.max(p[0], q[0]);
      const minH = Math.min(height(p), height(q));
      const minW = Math.min(width(p), width(q));
      const sideBySide = vOverlap >= 0.5 * minH && gap(p, q) <= 1.2 * Math.max(minH, 12);
      const stacked = hOverlap >= 0.5 * minW && gap(p, q) <= 0.8 * Math.max(minH, 12);
      if (sideBySide || stacked) parent[find(a)] = find(b);
    }
  }
  const groups = new Map<number, number[]>();
  parts.forEach((_, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), i]));
  return [...groups.values()].filter((g) => g.length > 1);
}

/* ---------- Text near a swatch ---------- */

function labelFor(box: Box, runs: TextRun[]): string {
  const w = width(box);
  const picked = runs.filter((r) => {
    const cx = r.x + Math.min(r.w, w) / 2;
    const below = r.y > box[3] - 2 && r.y < box[3] + 95 && cx >= box[0] - 6 && cx <= box[2] + 6 && r.x < box[2];
    const within = r.y > box[1] && r.y < box[3] && r.x >= box[0] - 2 && r.x < box[2];
    const beside = r.x > box[2] && r.x < box[2] + 160 && r.y > box[1] - 4 && r.y < box[3] + 4;
    return below || within || beside;
  });
  return picked
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((r) => r.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

/* ---------- The whole reading ---------- */

type Pdfjs = { OPS: Record<string, number> };

export async function readGuidelines(bytes: Uint8Array): Promise<Reading> {
  if (bytes.length > MAX_BYTES) throw new GuidelinesError('That PDF is too large. Use guidelines under 40 MB.');
  if (Buffer.from(bytes.subarray(0, 5)).toString('latin1') !== '%PDF-') {
    throw new GuidelinesError('That file is not a PDF. Upload the guidelines as a PDF.');
  }
  const { getDocumentProxy, getResolvedPDFJS } = await import('unpdf');
  const { OPS } = (await getResolvedPDFJS()) as unknown as Pdfjs;
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    // fontExtraProperties keeps each font's real name, which is how the typefaces are recognised.
    pdf = await getDocumentProxy(new Uint8Array(bytes), { fontExtraProperties: true });
  } catch {
    throw new GuidelinesError('That PDF could not be read. It may be damaged or password-protected.');
  }

  const pages: GuidePage[] = [];
  const candidates: Candidate[] = [];
  const fontMap = new Map<string, FontUse>();
  const pageCount = pdf.numPages;

  for (let n = 1; n <= Math.min(pageCount, MAX_PAGES); n += 1) {
    const page = await pdf.getPage(n);
    const view = page.getViewport({ scale: 1 });
    const vt = view.transform as Matrix;
    const page2 = { n, w: view.width, h: view.height };
    let ops: { fnArray: number[]; argsArray: unknown[] } = { fnArray: [], argsArray: [] };
    try {
      ops = (await page.getOperatorList()) as unknown as typeof ops;
    } catch {
      /* drawings on this page are skipped */
    }

    // Text, with the real font and size of each run.
    const runs: TextRun[] = [];
    try {
      const tc = await page.getTextContent();
      for (const item of tc.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const t = item.transform as number[];
        const size = Math.hypot(t[0], t[1]);
        let font = '';
        try {
          font = (page.commonObjs.get(item.fontName) as { name?: string } | null)?.name ?? '';
        } catch {
          font = '';
        }
        const x = vt[0] * t[4] + vt[2] * t[5] + vt[4];
        const y = vt[1] * t[4] + vt[3] * t[5] + vt[5];
        runs.push({ text: item.str, size: Math.round(size * 10) / 10, font, x, y, w: item.width });
        if (font) {
          const { family, weight, italic } = parseFontName(font);
          const key = `${family}|${italic}`;
          const use = fontMap.get(key) ?? { family, names: [], weights: [], italic, chars: 0, pages: [], sizes: [] };
          const bare = font.replace(/^[A-Z]{6}\+/, '');
          if (!use.names.includes(bare)) use.names.push(bare);
          if (!use.weights.includes(weight)) use.weights.push(weight);
          if (!use.pages.includes(n)) use.pages.push(n);
          const rounded = Math.round(size);
          if (!use.sizes.includes(rounded)) use.sizes.push(rounded);
          use.chars += item.str.length;
          fontMap.set(key, use);
        }
      }
    } catch {
      /* a page whose text cannot be read still has its drawings */
    }
    const text = runs
      .slice()
      .sort((a, b) => Math.round(a.y / 4) - Math.round(b.y / 4) || a.x - b.x)
      .map((r) => r.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    // The heading: the topmost line set nearly as large as the largest text near the top.
    const top = runs.filter((r) => r.y < view.height * 0.4 && r.text.trim().length > 2);
    const biggest = Math.max(0, ...top.map((r) => r.size));
    const large = top.filter((r) => r.size >= biggest * 0.74).sort((a, b) => a.y - b.y);
    const heading = large
      .filter((r) => Math.abs(r.y - (large[0]?.y ?? 0)) < 4)
      .map((r) => r.text)
      .join(' ')
      .trim()
      .slice(0, 120);

    // Drawings.
    const pictures: Box[] = [];
    let all: Shape[] = [];
    if (ops.fnArray.length <= 250_000) {
      all = pageShapes(ops, OPS, vt, pictures, true).filter((s) => s.box[2] > 0 && s.box[3] > 0 && s.box[0] < view.width && s.box[1] < view.height);
    }
    const pageArea = view.width * view.height;
    // A page background is a plain block covering most of the page; a large curved shape may be a brand shape.
    const isBackground = (s: Shape) => s.fill !== 'none' && width(s.box) * height(s.box) > pageArea * (s.rect || isBlob(s) ? 0.5 : 0.92);
    const backgrounds = all.filter(isBackground);
    const background = backgrounds.length ? backgrounds[backgrounds.length - 1].fill.toUpperCase() : null;
    const isLarge = (s: Shape) => !s.rect && width(s.box) * height(s.box) > pageArea * 0.2;
    const shapes = all.filter((s) => {
      if (isBackground(s) || isLarge(s)) return false;
      if (Math.min(width(s.box), height(s.box)) < 1.2) return false;
      return true;
    });
    // Large shapes are kept out of grouping, or everything drawn over them would join them.
    const bigOnes = all.filter((s) => !isBackground(s) && isLarge(s));

    // Swatches: plain filled blocks of a decent size standing on their own, with text beside them.
    const swatches: Swatch[] = [];
    const drawable = shapes.filter((s) => !(s.rect && shapes.some((o) => o !== s && inside(o.box, s.box))));
    const groups = clusters(drawable);
    // A row of swatches groups together, but holds nothing except plain blocks.
    const plainGroups = new Set(groups.filter((g) => g.every((x) => x.rect || isBlob(x))).flat());
    for (const s of shapes) {
      if (!plainGroups.has(s)) continue;
      if (shapes.some((o) => o !== s && !o.rect && inside(s.box, o.box))) continue;
      const area = width(s.box) * height(s.box);
      if (s.fill === 'none') continue;
      // A swatch is a square-cornered or round block: a rectangle, or a circle-like shape about as wide as it is tall.
      const ratio = width(s.box) / Math.max(1, height(s.box));
      const plain = s.rect || (isBlob(s) && ratio > 0.8 && ratio < 1.25);
      if (!plain || Math.min(width(s.box), height(s.box)) < 18 || area > pageArea * 0.2) continue;
      const holds = shapes.some((o) => o !== s && inside(o.box, s.box) && width(o.box) * height(o.box) < area * 0.9);
      if (holds) continue;
      const colour = s.fill.toUpperCase();
      if (background && near(colour, background)) continue;
      const label = labelFor(s.box, runs);
      if (!label) continue;
      if (!swatches.some((w) => w.colour === colour && w.label === label)) swatches.push({ page: n, colour, box: s.box, label });
    }

    // Logo candidates: groups of shapes, then groups of groups set together.
    const parts = groups
      .map((g) => ({ g, box: unionBox(g) }))
      .filter(({ g, box }) => {
        if (larger(box) < 24 || Math.min(width(box), height(box)) < 6) return false;
        if (g.every((s) => s.rect)) return false;
        if (g.length === 1 && isBlob(g[0]) && swatches.some((w) => w.box === g[0].box)) return false;
        if (g.length > 2500) return false;
        return true;
      })
      .sort((a, b) => larger(b.box) - larger(a.box))
      .slice(0, MAX_PER_PAGE);
    let letter = 0;
    const nextId = () => {
      const l = letter < 26 ? String.fromCharCode(65 + letter) : `Z${letter - 25}`;
      letter += 1;
      return `P${n}-${l}`;
    };
    const partIds = parts.map(() => nextId());
    const made: Candidate[] = parts.map(({ g, box }, i) => ({
      id: partIds[i],
      page: n,
      kind: 'drawing',
      box,
      colours: coloursOf(g),
      shapes: g.length,
      svg: svgOf(g, box, false),
      mono: svgOf(g, box, true),
      alsoOn: [],
      group: g,
    }));
    for (const idx of lockups(parts.map((p) => p.box))) {
      const group = idx.flatMap((i) => parts[i].g);
      const box = unionBox(group);
      made.unshift({
        id: nextId(),
        page: n,
        kind: 'drawing',
        box,
        colours: coloursOf(group),
        shapes: group.length,
        svg: svgOf(group, box, false),
        mono: svgOf(group, box, true),
        parts: idx.map((i) => partIds[i]),
        alsoOn: [],
        group,
      });
    }
    for (const big of bigOnes) {
      made.push({
        id: nextId(),
        page: n,
        kind: 'drawing',
        box: big.box,
        colours: coloursOf([big]),
        shapes: 1,
        svg: svgOf([big], big.box, false),
        mono: svgOf([big], big.box, true),
        alsoOn: [],
        group: [big],
      });
    }
    for (const box of pictures) {
      if (larger(box) < 30 || width(box) * height(box) > pageArea * 0.6) continue;
      made.push({ id: nextId(), page: n, kind: 'picture', box, colours: [], shapes: 0, alsoOn: [] });
    }
    candidates.push(...made.filter((c) => !c.svg || c.svg.length < 280_000));

    pages.push({ ...page2, text, heading, background, runs, swatches, codes: colourCodes(text) });
  }

  // The same drawing on many pages (a footer logo): note where else it appears.
  const keyOf = (c: Candidate) => `${c.kind}:${c.shapes}:${Math.round((width(c.box) / height(c.box)) * 10)}:${c.colours.join(',')}`;
  for (const c of candidates) {
    c.alsoOn = [...new Set(candidates.filter((o) => o !== c && o.page !== c.page && keyOf(o) === keyOf(c) && Math.abs(larger(o.box) - larger(c.box)) < 2).map((o) => o.page))];
  }

  const fonts = [...fontMap.values()].sort((a, b) => b.chars - a.chars);
  for (const f of fonts) f.weights.sort((a, b) => a - b);
  if (pages.every((p) => p.text.replace(/\s/g, '').length < 20)) {
    throw new GuidelinesError('That PDF has almost no text in it, so it is probably scanned pictures. Voila needs guidelines with real text.');
  }
  return { pages, candidates, fonts, pageCount };
}
