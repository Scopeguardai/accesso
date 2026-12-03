import type { Layout } from '../deck/schema';

/**
 * Voila's slide types as people see them when matching a PowerPoint template.
 * Plain data, safe to use in the browser.
 */

export type SlideTypeInfo = {
  layout: Layout;
  name: string;
  text: string;
  /** How many pictures a slide of this type can carry (0 when it never has one). */
  pictures: number;
  /** Whether the picture is the point of the slide, rather than optional. */
  pictureNeeded: boolean;
};

export const SLIDE_TYPES: SlideTypeInfo[] = [
  { layout: 'cover', name: 'Cover', text: 'Title and subtitle', pictures: 0, pictureNeeded: false },
  { layout: 'agenda', name: 'Agenda', text: 'Title and a list of parts', pictures: 1, pictureNeeded: false },
  { layout: 'section', name: 'Section opener', text: 'A short title, sometimes a line of text', pictures: 1, pictureNeeded: false },
  { layout: 'statement', name: 'Statement', text: 'A strong headline and a paragraph', pictures: 0, pictureNeeded: false },
  { layout: 'split', name: 'Picture and text', text: 'Headline and text beside one picture', pictures: 1, pictureNeeded: true },
  { layout: 'stats', name: 'Key figures', text: 'Headline and two to four figures', pictures: 0, pictureNeeded: false },
  { layout: 'list', name: 'List', text: 'Headline and two to five points', pictures: 0, pictureNeeded: false },
  { layout: 'quote', name: 'Quote', text: 'A quotation and who said it', pictures: 0, pictureNeeded: false },
  { layout: 'gallery', name: 'Pictures', text: 'Headline and text beside two or three pictures', pictures: 3, pictureNeeded: true },
  { layout: 'timeline', name: 'Timeline', text: 'Headline and three to five steps', pictures: 0, pictureNeeded: false },
  { layout: 'bigNumber', name: 'Big number', text: 'One large figure and a caption', pictures: 0, pictureNeeded: false },
  { layout: 'photo', name: 'Full picture', text: 'A large picture with a short title', pictures: 1, pictureNeeded: true },
  { layout: 'closing', name: 'Closing', text: 'Sign-off and contact details', pictures: 0, pictureNeeded: false },
];

/** Whether a slide type's text is essential, rather than a caption the layout may leave out. */
export const NEEDS_TEXT: Record<Layout, boolean> = {
  cover: true,
  agenda: true,
  section: false,
  statement: true,
  split: true,
  stats: true,
  list: true,
  quote: true,
  gallery: true,
  timeline: true,
  bigNumber: true,
  photo: false,
  closing: true,
};

/** What a template layout offers, as the matching screen shows it. */
export type TemplateBox = { x: number; y: number; w: number; h: number };
export type TemplateSpace = { kind: 'title' | 'text' | 'picture' | 'content'; box: TemplateBox | null };
export type TemplateLayout = { file: string; name: string; spaces: TemplateSpace[] };

/** A brand's PowerPoint template, as the browser sees it. */
export type TemplateSummary = {
  fileName: string;
  uploadedAt: string;
  size: { w: number; h: number };
  notes: boolean;
  layouts: TemplateLayout[];
  /** Voila slide type → template layout file. */
  mapping: Record<Layout, string>;
};

/** How many pictures a template layout can hold: picture spaces first, then spare content spaces. */
export function pictureRoom(layout: TemplateLayout, needsText: boolean): number {
  const pics = layout.spaces.filter((s) => s.kind === 'picture').length;
  const content = layout.spaces.filter((s) => s.kind === 'content').length;
  const textOnly = layout.spaces.filter((s) => s.kind === 'text').length;
  // A content space can take a picture only if something else is left for the text.
  const spare = needsText && textOnly === 0 ? Math.max(0, content - 1) : content;
  return pics + spare;
}
