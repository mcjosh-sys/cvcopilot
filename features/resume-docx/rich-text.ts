import {
  editorStateToHtml,
  isSerializedRichText,
} from "@/components/editor/utils/rich-text-conversions";
import { safeHref, sanitizeRichHtml } from "@/lib/sanitize-html";
import {
  ExternalHyperlink,
  Paragraph,
  TextRun,
  type IParagraphOptions,
  type ParagraphChild,
} from "docx";
import { docxText } from "./docx-text";

/** The numbering definitions the document registers for rich-text lists. */
export const LIST_REFERENCE = {
  bullets: "resume-bullets",
  numbers: "resume-numbers",
} as const;

/** Word numbering has nine levels (0 to 8). */
const MAX_LIST_LEVEL = 8;

/**
 * Shared by every rich-text field in one document: each numbered list gets its
 * own instance, so it counts from 1 instead of carrying on from the last one.
 */
export type ListCounter = { numbered: number };

type Marks = {
  bold?: boolean;
  italics?: boolean;
  underline?: boolean;
  strike?: boolean;
  superScript?: boolean;
  subScript?: boolean;
};

type Piece =
  | { kind: "text"; text: string; marks: Marks; href: string | null }
  | { kind: "break" };

type Block = Pick<IParagraphOptions, "numbering" | "indent"> & { bold?: boolean };

type List = { reference: string; instance: number };

type Context = {
  marks: Marks;
  href: string | null;
  block: Block;
  list: List | null;
  level: number;
};

/** Elements that start a paragraph of their own. The sanitizer allows no others. */
const BLOCKS = new Set([
  "p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "li", "ul", "ol", "hr",
]);

function marksOf(element: Element, tag: string): Marks {
  const style = element.getAttribute("style") ?? "";
  const marks: Marks = {};
  if (tag === "strong" || tag === "b" || /font-weight:\s*(bold|[6-9]00)/i.test(style)) {
    marks.bold = true;
  }
  if (tag === "em" || tag === "i" || /font-style:\s*italic/i.test(style)) marks.italics = true;
  if (tag === "u" || /text-decoration[^;]*underline/i.test(style)) marks.underline = true;
  if (
    tag === "s" ||
    tag === "strike" ||
    tag === "del" ||
    /text-decoration[^;]*line-through/i.test(style)
  ) {
    marks.strike = true;
  }
  if (tag === "sup") marks.superScript = true;
  if (tag === "sub") marks.subScript = true;
  return marks;
}

/** Drops line breaks and spaces at the start and end of a paragraph. */
function trimmed(pieces: Piece[]): Piece[] {
  const out = [...pieces];
  while (out[0]?.kind === "break") out.shift();
  while (out.at(-1)?.kind === "break") out.pop();
  const first = out[0];
  if (first?.kind === "text") out[0] = { ...first, text: first.text.trimStart() };
  const last = out.at(-1);
  if (last?.kind === "text") out[out.length - 1] = { ...last, text: last.text.trimEnd() };
  return out;
}

function run(piece: Piece, block: Block, link: boolean): TextRun {
  if (piece.kind === "break") return new TextRun({ break: 1 });
  const { marks } = piece;
  return new TextRun({
    text: piece.text,
    bold: marks.bold || block.bold || undefined,
    italics: marks.italics,
    underline: marks.underline ? {} : undefined,
    strike: marks.strike,
    superScript: marks.superScript,
    subScript: marks.subScript,
    style: link ? "Hyperlink" : undefined,
  });
}

/**
 * Walks sanitized rich-text HTML into Word paragraphs: blocks become
 * paragraphs, lists become real Word lists, and bold, italics, underline,
 * strikethrough and links are kept. Text keeps its line breaks, as the
 * templates show it (`white-space: pre-line`).
 */
class RichTextWriter {
  readonly paragraphs: Paragraph[] = [];
  private pieces: Piece[] = [];

  constructor(private readonly lists: ListCounter) {}

  walk(node: Node, context: Context): void {
    if (node.nodeType === 3) {
      this.text(node as Text, context);
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const tag = element.tagName.toLowerCase();
    const children = (next: Context) => {
      for (const child of Array.from(element.childNodes)) this.walk(child, next);
    };

    if (tag === "br") {
      this.pieces.push({ kind: "break" });
      return;
    }
    if (tag === "hr") {
      this.flush(context.block);
      return;
    }
    if (tag === "ul" || tag === "ol") {
      this.flush(context.block);
      const list: List =
        tag === "ol"
          ? { reference: LIST_REFERENCE.numbers, instance: ++this.lists.numbered }
          : { reference: LIST_REFERENCE.bullets, instance: 0 };
      children({ ...context, list, level: context.list ? context.level + 1 : 0 });
      this.flush(context.block); // stray text directly inside the list
      return;
    }
    if (tag === "li") {
      this.flush(context.block);
      const block: Block = context.list
        ? {
            numbering: {
              reference: context.list.reference,
              level: Math.min(context.level, MAX_LIST_LEVEL),
              instance: context.list.instance,
            },
          }
        : context.block;
      children({ ...context, block });
      this.flush(block);
      return;
    }
    if (BLOCKS.has(tag)) {
      this.flush(context.block);
      // Headings inside a description are bold text, not Word headings, so an
      // ATS doesn't mistake them for resume sections.
      const block: Block = /^h[1-6]$/.test(tag)
        ? { ...context.block, bold: true }
        : tag === "blockquote"
          ? { ...context.block, indent: { left: 360 } }
          : context.block;
      children({ ...context, block });
      this.flush(block);
      return;
    }

    // Inline: span, strong, em, a and the like.
    const href = tag === "a" ? safeHref(element.getAttribute("href") ?? "") : context.href;
    children({ ...context, marks: { ...context.marks, ...marksOf(element, tag) }, href });
  }

  private text(node: Text, context: Context) {
    const raw = docxText(node.data);
    if (!raw.trim()) {
      // Whitespace between tags is source formatting, except between words.
      const next = node.nextSibling;
      const beforeBlock =
        !next || (next.nodeType === 1 && BLOCKS.has((next as Element).tagName.toLowerCase()));
      if (this.pieces.length && !beforeBlock) {
        this.pieces.push({ kind: "text", text: " ", marks: context.marks, href: context.href });
      }
      return;
    }
    raw.split("\n").forEach((line, index) => {
      if (index > 0) this.pieces.push({ kind: "break" });
      const text = line.replace(/[ \r\f]+/g, " ");
      if (text) this.pieces.push({ kind: "text", text, marks: context.marks, href: context.href });
    });
  }

  flush(block: Block) {
    const pieces = trimmed(this.pieces);
    this.pieces = [];
    if (!pieces.some((piece) => piece.kind === "text" && piece.text.trim())) return;

    // Neighbouring pieces with the same link share one hyperlink.
    const children: ParagraphChild[] = [];
    let index = 0;
    while (index < pieces.length) {
      const piece = pieces[index];
      const href = piece.kind === "text" ? piece.href : null;
      if (!href) {
        children.push(run(piece, block, false));
        index++;
        continue;
      }
      const runs: TextRun[] = [];
      while (index < pieces.length) {
        const next = pieces[index];
        if (next.kind !== "text" || next.href !== href) break;
        runs.push(run(next, block, true));
        index++;
      }
      children.push(new ExternalHyperlink({ link: href, children: runs }));
    }
    this.paragraphs.push(
      new Paragraph({ children, numbering: block.numbering, indent: block.indent }),
    );
  }
}

/** Plain text: one paragraph per line, blank lines dropped. */
function plainParagraphs(text: string): Paragraph[] {
  return docxText(text)
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \r\f]+/g, " ").trim())
    .filter(Boolean)
    .map((line) => new Paragraph({ children: [new TextRun(line)] }));
}

/**
 * A rich-text field (Lexical JSON, HTML or plain text, as the templates accept
 * it) as Word paragraphs. HTML goes through `sanitizeRichHtml` first, like the
 * templates. Needs a DOM: call it inside `runWithDom`.
 */
export function richTextParagraphs(
  content: string | null | undefined,
  lists: ListCounter,
): Paragraph[] {
  if (!content?.trim()) return [];
  const isRichText = isSerializedRichText(content);
  const isHtml = /<[a-z][\s\S]*>/i.test(content);
  if (!isRichText && !isHtml) return plainParagraphs(content);

  const root = document.createElement("div");
  root.innerHTML = sanitizeRichHtml(isRichText ? editorStateToHtml(content) : content);
  const writer = new RichTextWriter(lists);
  const context: Context = { marks: {}, href: null, block: {}, list: null, level: 0 };
  for (const child of Array.from(root.childNodes)) writer.walk(child, context);
  writer.flush(context.block);
  return writer.paragraphs;
}
