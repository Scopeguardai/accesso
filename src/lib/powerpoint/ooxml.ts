import { DOMParser, onErrorStopParsing, XMLSerializer, type Document, type Element } from '@xmldom/xmldom';
import { strFromU8, strToU8, unzipSync, type Unzipped } from 'fflate';
import path from 'node:path';

/**
 * Reading and writing the files inside a PowerPoint file. A .pptx or .potx is a
 * zip of XML parts that point to each other through relationship (.rels) files.
 */

export const NS = {
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  rels: 'http://schemas.openxmlformats.org/package/2006/relationships',
  types: 'http://schemas.openxmlformats.org/package/2006/content-types',
};

const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const REL = {
  slide: `${OFFICE_REL}/slide`,
  slideLayout: `${OFFICE_REL}/slideLayout`,
  slideMaster: `${OFFICE_REL}/slideMaster`,
  notesSlide: `${OFFICE_REL}/notesSlide`,
  notesMaster: `${OFFICE_REL}/notesMaster`,
  image: `${OFFICE_REL}/image`,
};

export const TYPES = {
  presentation: 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml',
  template: 'application/vnd.openxmlformats-officedocument.presentationml.template.main+xml',
  slide: 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml',
  notesSlide: 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml',
};

/** Problems with the file the person gave, worded for them. */
export class TemplateError extends Error {}

const MAX_UNZIPPED = 400_000_000;

export function readPackage(bytes: Uint8Array): Unzipped {
  let total = 0;
  try {
    return unzipSync(bytes, {
      filter: (f) => {
        total += f.originalSize;
        if (total > MAX_UNZIPPED) throw new TemplateError('This file is too large once opened. Use a template under 60 MB.');
        return true;
      },
    });
  } catch (err) {
    if (err instanceof TemplateError) throw err;
    throw new TemplateError('This file could not be opened. Save it from PowerPoint as a .potx or .pptx and try again.');
  }
}

export function parseXml(text: string, part: string): Document {
  // Office files never declare a DOCTYPE; one here could only be an attempt to expand entities.
  if (/<!DOCTYPE/i.test(text.slice(0, 2000))) throw new TemplateError(`Part ${part} of this file is not valid.`);
  try {
    return new DOMParser({ onError: onErrorStopParsing }).parseFromString(text, 'text/xml');
  } catch {
    throw new TemplateError(`Part ${part} of this file could not be read. Open and save the file again in PowerPoint.`);
  }
}

export function readXml(files: Unzipped, part: string): Document | null {
  const bytes = files[part];
  return bytes ? parseXml(strFromU8(bytes), part) : null;
}

export function writeXml(files: Unzipped, part: string, doc: Document | string) {
  const text = typeof doc === 'string' ? doc : new XMLSerializer().serializeToString(doc);
  const withDecl = text.startsWith('<?xml') ? text : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${text}`;
  files[part] = strToU8(withDecl);
}

export const children = (node: Element, ns: string, local: string): Element[] =>
  Array.from(node.childNodes).filter(
    (n): n is Element => n.nodeType === 1 && (n as Element).namespaceURI === ns && (n as Element).localName === local,
  );

export const child = (node: Element, ns: string, local: string): Element | null => children(node, ns, local)[0] ?? null;

export const descendants = (node: Element | Document, ns: string, local: string): Element[] =>
  Array.from(node.getElementsByTagNameNS(ns, local));

/** Follow a chain of child elements, e.g. path(sp, [p,'nvSpPr'], [p,'nvPr'], [p,'ph']). */
export function walk(node: Element | null, ...steps: [string, string][]): Element | null {
  let at = node;
  for (const [ns, local] of steps) {
    if (!at) return null;
    at = child(at, ns, local);
  }
  return at;
}

export const relsPart = (part: string) => path.posix.join(path.posix.dirname(part), '_rels', `${path.posix.basename(part)}.rels`);

export type Rel = { id: string; type: string; target: string; external: boolean; part: string };

/** The relationships of a part, with each target resolved to a part name in the zip. */
export function readRels(files: Unzipped, part: string): Rel[] {
  const doc = readXml(files, relsPart(part));
  if (!doc?.documentElement) return [];
  const base = part === '' ? '' : path.posix.dirname(part);
  return descendants(doc, NS.rels, 'Relationship').map((r) => {
    const target = r.getAttribute('Target') ?? '';
    const external = r.getAttribute('TargetMode') === 'External';
    const resolved = target.startsWith('/') ? target.slice(1) : path.posix.normalize(path.posix.join(base, target));
    return { id: r.getAttribute('Id') ?? '', type: r.getAttribute('Type') ?? '', target, external, part: external ? '' : resolved };
  });
}

/** Relationship from one part to another, written as a path relative to the first. */
export const relTarget = (from: string, to: string) => path.posix.relative(path.posix.dirname(from), to);

export const escapeXml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Characters XML 1.0 does not allow at all.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');

export { strFromU8, strToU8 };
export type { Document, Element, Unzipped };
