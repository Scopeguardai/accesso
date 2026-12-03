import { z } from 'zod';
import { COLOUR_ROLES, type ColourRole } from '../design';
import { CORNERS, COVERS, LOOKS } from '../looks';

/** What the agent decides from the guidelines: one confident choice for each part of the design system. */

const hex = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'Write colours as # and six digits.')
  .transform((v) => v.toUpperCase());
const line = (max: number) => z.string().trim().max(max).regex(/^[^<>\n\r]*$/, 'Plain text on one line only.');
const candidate = z.string().regex(/^P\d+-[A-Z]\d*$/, 'Use an id from the index, like P4-D.');
const page = z.number().int().min(1);

const fontPick = z.object({
  family: line(60).min(1).describe('The typeface exactly as the guidelines name it'),
  weight: z.number().int().min(100).max(900).describe('The weight the guidelines use for this role, such as 700 for bold headlines'),
  page: page.describe('The page that specifies it'),
  substitute: z
    .object({ family: line(60).min(1), why: line(200) })
    .optional()
    .describe('Only when check_font says the typeface is not on Google Fonts: the free font to use instead'),
});

export const decisionSchema = z.object({
  summary: line(300).describe('One sentence on what the guidelines are and how complete they are'),
  logo: z.object({
    page: page.describe('The page that presents the primary logo'),
    primary: z.array(candidate).min(1).max(8).describe('The id of the primary logo (a lockup id when it combines a symbol and a wordmark)'),
    symbol: z.array(candidate).max(8).optional().describe('The symbol on its own, when the guidelines define one'),
    why: line(300),
  }),
  tagline: line(120).optional().describe('Exactly as written; leave out if none is given'),
  palettes: z
    .array(
      z.object({
        label: line(60).min(1),
        page,
        colours: z.object(Object.fromEntries(COLOUR_ROLES.map((r) => [r, hex])) as Record<ColourRole, typeof hex>),
      }),
    )
    .min(1)
    .max(6),
  fonts: z.object({ headline: fontPick, body: fontPick, detail: fontPick.optional() }),
  type: z.object({
    headingCase: z.enum(['as written', 'capitals']),
    headingTracking: z.number().min(-100).max(300).describe('In thousandths of an em, as designers write tracking: -10, 0, 50'),
    labelFont: z.enum(['headline', 'body', 'detail']),
    labelCase: z.enum(['as written', 'capitals']),
    labelTracking: z.number().min(-50).max(500).describe('In thousandths of an em'),
  }),
  design: z.object({ look: z.enum(LOOKS), cover: z.enum(COVERS), corners: z.enum(CORNERS), why: line(300) }),
  photos: z
    .array(
      z.object({
        id: z.string().regex(/^PH\d+$/, 'Use a photo id from the index, like PH3.'),
        alt: line(200).min(1).describe('What the photo shows, plainly, in one sentence'),
        use: line(300).describe('When a slide should use it, such as a cover, a section opener or a slide about people'),
      }),
    )
    .max(24)
    .describe('The brand photography to add to the image library; leave out everything that is not'),
  graphics: z
    .array(
      z.object({
        ids: z
          .array(z.string().regex(/^(P\d+-[A-Z]\d*|CO\d+)$/, 'Use drawing ids like P6-B, or one cut-out id like CO2.'))
          .min(1)
          .max(8)
          .describe('The drawing id(s) that make up one graphic, or one cut-out id'),
        kind: z.enum(['shape', 'character']),
        alt: line(200).min(1).describe('What it shows, plainly'),
        use: line(300).describe('When a slide should use it'),
        main: z.boolean().optional().describe('True for the one brand shape that cover, section and closing slides show'),
      }),
    )
    .max(16)
    .describe('The brand shapes and illustrated characters the guidelines define; none if they define none'),
  guide: z.string().trim().min(400).max(24000).describe('The brand rules for presentation designers, in Markdown'),
  notes: z.array(line(300)).max(10).describe('Only real gaps, conflicts or stand-in fonts a person should know about'),
});
export type Decision = z.infer<typeof decisionSchema>;

/* ---------- Checks the decision must pass ---------- */

const luminance = (hexColour: string) => {
  const c = [1, 3, 5]
    .map((i) => parseInt(hexColour.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
export const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

/** Text must be readable on the background it is set on. */
const PAIRS: [ColourRole, ColourRole, number][] = [
  ['onDark', 'dark', 4.5],
  ['ink', 'light', 4.5],
  ['ink', 'paper', 4.5],
  ['ink', 'tint', 4.5],
  ['onAccent', 'accent', 3],
  ['muted', 'paper', 3],
];

export function contrastProblems(d: Decision): string[] {
  const out: string[] = [];
  for (const p of d.palettes) {
    for (const [fg, bg, min] of PAIRS) {
      const ratio = contrast(p.colours[fg], p.colours[bg]);
      if (ratio < min) {
        out.push(`Palette "${p.label}": ${fg} ${p.colours[fg]} on ${bg} ${p.colours[bg]} has contrast ${ratio.toFixed(2)}, below ${min}.`);
      }
    }
  }
  return out;
}
