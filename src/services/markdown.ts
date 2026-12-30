// Converts Markdown to LanguageTool AnnotatedText format using remark-parse.
//
// LanguageTool's `data` parameter accepts an annotation array where each
// element is either:
//   { text: "..." }           – checked for errors
//   { markup: "...", interpretAs?: "..." } – skipped (markup region)
//
// Reference: https://languagetool.org/http-api/swagger-ui/#!/default/post_check

import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import type { Root, Node, Parent } from 'mdast';


export type AnnotationPart =
  | { text: string }
  | { markup: string; interpretAs?: string };


interface MarkupRegion {
  start: number;
  end: number;
  interpretAs?: string;
}


interface MarkdownParser {
  extractMarkupRegions(markdown: string): MarkupRegion[];
}


class RemarkMarkdownParser implements MarkdownParser {
  private readonly processor = unified().use(remarkParse).use(remarkGfm);

  extractMarkupRegions(markdown: string): MarkupRegion[] {
    const tree = this.processor.parse(markdown) as Root;
    const regions: MarkupRegion[] = [];
    this.visitNode(tree, markdown, regions);
    return regions;
  }


  private visitNode(node: Node, markdown: string, regions: MarkupRegion[]): void {
    switch (node.type) {
      case 'code':
        this.addWholeNode(node, regions, '\n');
        break;

      case 'inlineCode':
      case 'image':
      case 'imageReference':
        this.addWholeNode(node, regions, 'X');
        break;

      case 'html':
      case 'definition':
      case 'table':
        this.addWholeNode(node, regions, '');
        break;

      case 'link':
      case 'linkReference':
        this.visitLinkNode(node as Node & Parent, regions);
        break;

      case 'listItem': {
        const listItem = node as Node & Parent;
        const pos = listItem.position;
        if (pos && listItem.children.length > 0) {
          const firstChild = listItem.children[0];
          const listItemStart = pos.start.offset;
          const firstChildStart = firstChild.position?.start.offset;
          if (listItemStart != null && firstChildStart != null && firstChildStart > listItemStart) {
            regions.push({ start: listItemStart, end: firstChildStart });
          }
        }
        for (const child of listItem.children) {
          this.visitNode(child, markdown, regions);
        }
        break;
      }

      default:
        if ('children' in node) {
          for (const child of (node as Parent).children) {
            this.visitNode(child, markdown, regions);
          }
        }
        break;
    }
  }


  private addWholeNode(
    node: Node,
    regions: MarkupRegion[],
    interpretAs: string,
  ): void {
    const pos = node.position;
    if (!pos) return;
    const start = pos.start.offset;
    const end = pos.end.offset;
    if (start == null || end == null) return;
    regions.push({ start, end, interpretAs });
  }


  private visitLinkNode(node: Node & Parent, regions: MarkupRegion[]): void {
    const pos = node.position;
    if (!pos) return;
    const nodeStart = pos.start.offset;
    const nodeEnd = pos.end.offset;
    if (nodeStart == null || nodeEnd == null) return;

    const children = node.children;

    if (children.length === 0) {
      regions.push({ start: nodeStart, end: nodeEnd, interpretAs: '' });
      return;
    }

    const firstChild = children[0];
    const lastChild = children[children.length - 1];

    const firstChildStart = firstChild.position?.start.offset;
    const lastChildEnd = lastChild.position?.end.offset;

    if (firstChildStart == null || lastChildEnd == null) {
      regions.push({ start: nodeStart, end: nodeEnd, interpretAs: '' });
      return;
    }

    if (firstChildStart > nodeStart) {
      regions.push({ start: nodeStart, end: firstChildStart });
    }

    for (const child of children) {
      this.visitNode(child, '', regions);
    }

    if (nodeEnd > lastChildEnd) {
      regions.push({ start: lastChildEnd, end: nodeEnd });
    }
  }
}


const defaultParser: MarkdownParser = new RemarkMarkdownParser();

/**
 * Converts a Markdown string to a LanguageTool AnnotatedText array.
 *
 * Markup syntax (code blocks, inline code, images, HTML, link syntax, etc.)
 * is wrapped in `{ markup }` parts so LanguageTool skips them. Plain text
 * content is wrapped in `{ text }` parts and will be spell/grammar checked.
 *
 * @param markdown - The Markdown source string.
 * @param parser   - Optional parser adapter (defaults to RemarkMarkdownParser).
 *                   Inject a custom implementation in tests or to swap parsers.
 */
export interface MaskedRegion {
  start: number;
  end: number;
}

export interface MaskedMarkdown {
  text: string;
  regions: MaskedRegion[];
}

export function maskMarkdown(
  markdown: string,
  parser: MarkdownParser = defaultParser,
): MaskedMarkdown {
  const regions: MaskedRegion[] = [];
  let pos = 0;
  for (const region of [...parser.extractMarkupRegions(markdown)].sort((a, b) => a.start - b.start)) {
    if (region.start < pos) continue;
    regions.push({ start: region.start, end: region.end });
    pos = region.end;
  }

  const chars = markdown.split('');
  for (const region of regions) {
    for (let i = region.start; i < region.end; i++) {
      if (chars[i] !== '\n') chars[i] = ' ';
    }
  }
  return { text: chars.join(''), regions };
}

export function overlapsMaskedRegion(
  offset: number,
  length: number,
  regions: MaskedRegion[],
): boolean {
  const end = offset + Math.max(length, 1);
  return regions.some((r) => offset < r.end && end > r.start);
}

export function markdownToAnnotatedText(
  markdown: string,
  parser: MarkdownParser = defaultParser,
): AnnotationPart[] {
  const regions = parser.extractMarkupRegions(markdown);

  const sorted = [...regions].sort((a, b) => a.start - b.start);

  const parts: AnnotationPart[] = [];
  let pos = 0;

  for (const region of sorted) {
    if (region.start < pos) continue;

    if (region.start > pos) {
      parts.push({ text: markdown.slice(pos, region.start) });
    }

    const markupStr = markdown.slice(region.start, region.end);
    const part: { markup: string; interpretAs?: string } = { markup: markupStr };
    if (region.interpretAs !== undefined) {
      part.interpretAs = region.interpretAs;
    }
    parts.push(part);

    pos = region.end;
  }

  if (pos < markdown.length) {
    parts.push({ text: markdown.slice(pos) });
  }

  return parts.filter((p) =>
    'text' in p ? p.text.length > 0 : p.markup.length > 0,
  );
}
