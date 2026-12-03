import type { ColourRole, FontRole } from '../design';
import type { Design } from '../looks';
import type { TypeSettings } from '../type';

/** What setting a brand up from its guidelines changed, and where in the guidelines each part came from. */
export type Applied = {
  summary: string;
  pages: number;
  logo: { page: number; why: string; colour: boolean; symbol: 'own' | 'from logo' | 'kept' };
  palettes: { label: string; page: number; colours: Record<ColourRole, string> }[];
  fonts: {
    role: FontRole;
    family: string;
    /** The typeface the guidelines name, when a free alternative stands in for it. */
    named?: string;
    weight: string;
    page: number;
    how: 'downloaded' | 'substitute' | 'kept';
  }[];
  type: TypeSettings;
  design: Design & { why: string };
  tagline?: string;
  /** The headings of the brand rules written from the guidelines. */
  rules: string[];
  notes: string[];
};
