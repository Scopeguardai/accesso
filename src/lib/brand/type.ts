import { z } from 'zod';

/**
 * How a brand sets type, beyond which fonts it uses: capitals, letter spacing
 * and weight for headings, and how small labels are set. Every part is
 * optional; left out, the deck design decides. Plain data, safe in the browser.
 */

export const typeSchema = z.object({
  /** Headings in capitals, or as written. */
  headingCase: z.enum(['none', 'upper']).optional(),
  /** Letter spacing of headings, in em (designers' "tracking -10" is -0.01). */
  headingTracking: z.number().min(-0.1).max(0.3).optional(),
  /** An exact heading weight, overriding the deck design's light, medium or heavy. */
  headingWeight: z.number().int().min(100).max(900).optional(),
  labelCase: z.enum(['none', 'upper']).optional(),
  labelTracking: z.number().min(-0.05).max(0.5).optional(),
  /** Which font small labels, captions and page numbers use. */
  labelFont: z.enum(['headline', 'body', 'detail']).optional(),
});
export type TypeSettings = z.infer<typeof typeSchema>;

/** Designers write tracking in thousandths of an em: +120 → 0.12em. */
export const trackingText = (em: number | undefined) =>
  em === undefined ? 'as the deck design sets it' : `${em > 0 ? '+' : ''}${Math.round(em * 1000)} (${em.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')} em)`;
