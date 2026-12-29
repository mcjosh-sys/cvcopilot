import "server-only";

import {
  dateRange,
  formatDate,
  location,
  type ResumeOtherField,
  type TemplateResume,
} from "@/features/editor/components/templates/shared";
import { runWithDom } from "@/lib/dom";
import { languageLevelLabel } from "@/lib/language-levels";
import { safeHref } from "@/lib/sanitize-html";
import { skillGroups } from "@/lib/skill-categories";
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  Tab,
  TabStopType,
  TextRun,
  type ILevelsOptions,
  type ParagraphChild,
} from "docx";
import { docxText } from "./docx-text";
import { LIST_REFERENCE, richTextParagraphs, type ListCounter } from "./rich-text";

/** A4 with 2 cm margins, in twips (1/20 pt). */
const PAGE = { width: 11906, height: 16838, margin: 1134 };
/** The right edge of the text, where the dates' tab stop sits. */
const TEXT_RIGHT = PAGE.width - 2 * PAGE.margin;

/** Font sizes are in half-points. */
const BODY_SIZE = 22; // 11 pt

/**
 * Standard section names, which ATS parsers look for. Built-in sections can't
 * be renamed in the editor and every template hard-codes its labels too;
 * custom sections keep the user's own title.
 */
const HEADINGS: Record<string, string> = {
  summary: "Summary",
  experience: "Experience",
  education: "Education",
  skills: "Skills",
  languages: "Languages",
  projects: "Projects",
  certifications: "Certifications",
  awards: "Awards",
};

const join = (parts: (string | null | undefined)[], separator: string) =>
  parts.map((part) => part?.trim()).filter(Boolean).join(separator);

const text = (value: string, options: { bold?: boolean; italics?: boolean } = {}) =>
  new TextRun({ text: docxText(value), ...options });

/** "github.com/ada" and the like: a web address typed without https://. */
const BARE_DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i;

/**
 * A link when it's http, https, mailto or tel; plain text otherwise. A bare
 * domain (project URLs aren't validated) links to its https:// address but
 * shows as typed.
 */
function link(url: string): ParagraphChild {
  const shown = url.trim();
  const href = safeHref(shown) ?? (BARE_DOMAIN.test(shown) ? safeHref(`https://${shown}`) : null);
  if (!href) return text(shown);
  return new ExternalHyperlink({
    link: href,
    children: [new TextRun({ text: docxText(shown), style: "Hyperlink" })],
  });
}

function heading(label: string) {
  return new Paragraph({ heading: HeadingLevel.HEADING_1, children: [text(label)] });
}

/** An entry's first line: what it is in bold, then the dates at the right edge. */
function entryTitle(title: string, dates: string) {
  return new Paragraph({
    keepNext: true,
    spacing: { before: 120, after: 0 },
    tabStops: [{ type: TabStopType.RIGHT, position: TEXT_RIGHT }],
    children: [
      text(title, { bold: true }),
      ...(dates ? [new TextRun({ children: [new Tab(), docxText(dates)] })] : []),
    ],
  });
}

/** An entry's second line, such as the company and place, in italics. */
function entryLine(value: string) {
  return new Paragraph({
    keepNext: true,
    spacing: { after: 40 },
    children: [text(value, { italics: true })],
  });
}

function linkLine(url: string) {
  return new Paragraph({ spacing: { after: 40 }, children: [link(url)] });
}

/** The paragraphs for one section, or none when it has nothing to show. */
function sectionParagraphs(
  data: TemplateResume,
  section: TemplateResume["sections"][number],
  lists: ListCounter,
): Paragraph[] {
  const body: Paragraph[] = [];
  const rich = (content?: string) => body.push(...richTextParagraphs(content, lists));

  switch (section.id) {
    case "summary":
      rich(data.summary);
      break;
    case "experience":
      for (const item of data.experience) {
        const place = location(item.city, item.country);
        const title = item.position?.trim() || item.company?.trim() || "";
        const line = join([item.position?.trim() ? item.company : "", place], ", ");
        if (!title && !line && !item.description) continue;
        body.push(entryTitle(title, dateRange(item.startDate, item.endDate, item.isCurrent)));
        if (line) body.push(entryLine(line));
        rich(item.description);
      }
      break;
    case "education":
      for (const item of data.education) {
        const place = location(item.city, item.country);
        const title = item.degree?.trim() || item.school?.trim() || "";
        const line = join([item.degree?.trim() ? item.school : "", place], ", ");
        if (!title && !line && !item.description) continue;
        body.push(entryTitle(title, dateRange(item.startDate, item.endDate, item.isCurrent)));
        if (line) body.push(entryLine(line));
        rich(item.description);
      }
      break;
    case "skills":
      for (const group of skillGroups(data.skills.filter((skill) => skill.name?.trim()))) {
        const names = group.skills.map((skill) => skill.name.trim()).join(", ");
        body.push(
          new Paragraph({
            children: [...(group.heading ? [text(`${group.heading}: `, { bold: true })] : []), text(names)],
          }),
        );
      }
      break;
    case "languages": {
      const languages = data.languages
        .filter((language) => language.name?.trim())
        .map((language) => {
          const level = languageLevelLabel(language.level);
          return `${language.name.trim()}${level ? ` (${level})` : ""}`;
        });
      if (languages.length) body.push(new Paragraph({ children: [text(languages.join(", "))] }));
      break;
    }
    case "projects":
      for (const item of data.projects) {
        if (!item.title?.trim() && !item.url?.trim() && !item.description) continue;
        body.push(entryTitle(item.title?.trim() ?? "", dateRange(item.startDate, item.endDate)));
        if (item.url?.trim()) body.push(linkLine(item.url));
        rich(item.description);
      }
      break;
    case "certifications":
      for (const item of data.certifications) {
        if (!item.name?.trim() && !item.issuer?.trim()) continue;
        body.push(entryTitle(item.name?.trim() || item.issuer?.trim() || "", formatDate(item.issueDate)));
        if (item.name?.trim() && item.issuer?.trim()) body.push(entryLine(item.issuer));
        if (item.credentialUrl?.trim()) body.push(linkLine(item.credentialUrl));
      }
      break;
    case "awards":
      for (const item of data.awards) {
        if (!item.title?.trim() && !item.issuer?.trim() && !item.description) continue;
        body.push(entryTitle(item.title?.trim() || item.issuer?.trim() || "", formatDate(item.date)));
        if (item.title?.trim() && item.issuer?.trim()) body.push(entryLine(item.issuer));
        rich(item.description);
      }
      break;
    default: {
      if (!section.id.startsWith("other-field-")) break;
      const id = section.id.slice("other-field-".length);
      const field: ResumeOtherField | undefined = data.otherFields.find((f) => f.id === id);
      if (!field) break;
      const dates = field.startDate || field.endDate ? dateRange(field.startDate, field.endDate) : "";
      if (field.title?.trim() || dates) body.push(entryTitle(field.title?.trim() ?? "", dates));
      if (field.subtitle?.trim()) body.push(entryLine(field.subtitle));
      rich(field.description);
    }
  }

  if (!body.length) return [];
  const label = HEADINGS[section.id] ?? ("title" in section ? section.title : "");
  return label.trim() ? [heading(label), ...body] : body;
}

/** Bullets and numbers, indented a quarter inch per level. */
function listLevels(format: "bullet" | "decimal"): ILevelsOptions[] {
  return Array.from({ length: 9 }, (_, level) => ({
    level,
    format: format === "bullet" ? LevelFormat.BULLET : LevelFormat.DECIMAL,
    text: format === "bullet" ? (level % 2 ? "◦" : "•") : `%${level + 1}.`,
    alignment: AlignmentType.LEFT,
    style: { paragraph: { indent: { left: 360 * (level + 1), hanging: 260 } } },
  }));
}

/**
 * A resume as a plain, one-column Word document that ATS parsers read well:
 * built-in Title and Heading 1 styles, real lists, dates on a right tab, and
 * no tables, text boxes, images, or header and footer content. It shows the
 * same sections in the same order as the PDF, from the same data. The photo,
 * colours and template are left out.
 *
 * Needs a DOM for the rich text: call it inside `runWithDom`, as
 * `resumeDocxBuffer` does.
 */
export function buildResumeDocx(data: TemplateResume): Document {
  // Cleaned here, not only in the runs: the name also goes into the document
  // properties, where a control character would make Word refuse the file.
  const name = join([docxText(data.firstName), docxText(data.lastName)], " ");
  const lists: ListCounter = { numbered: 0 };
  const children: Paragraph[] = [];

  if (name) {
    children.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [text(name)] }));
  }
  const jobTitles = join(data.jobTitle ?? [], " | ");
  if (jobTitles) children.push(new Paragraph({ spacing: { after: 40 }, children: [text(jobTitles)] }));

  // Contact details go in the body: some ATS skip Word's header and footer.
  const contact: ParagraphChild[] = [];
  const addContact = (child: ParagraphChild) => {
    if (contact.length) contact.push(text(" | "));
    contact.push(child);
  };
  const place = location(data.city, data.country);
  if (place) addContact(text(place));
  if (data.email?.trim()) addContact(text(data.email.trim()));
  if (data.phone?.trim()) addContact(text(data.phone.trim()));
  for (const { url } of data.links ?? []) if (url?.trim()) addContact(link(url));
  if (contact.length) children.push(new Paragraph({ children: contact }));

  for (const section of data.sections) {
    if (section.id === "header") continue;
    children.push(...sectionParagraphs(data, section, lists));
  }

  return new Document({
    title: name ? `${name} - Resume` : "Resume",
    creator: name || "Resume",
    lastModifiedBy: name || "Resume",
    styles: {
      default: {
        document: {
          run: { font: "Calibri", size: BODY_SIZE },
          paragraph: { spacing: { after: 60, line: 276 } },
        },
        title: {
          run: { font: "Calibri", size: 40, bold: true, color: "000000" },
          paragraph: { spacing: { after: 40 } },
        },
        heading1: {
          run: { font: "Calibri", size: 24, bold: true, smallCaps: true, color: "000000" },
          paragraph: {
            spacing: { before: 240, after: 80 },
            keepNext: true,
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "808080", space: 1 } },
          },
        },
      },
    },
    numbering: {
      config: [
        { reference: LIST_REFERENCE.bullets, levels: listLevels("bullet") },
        { reference: LIST_REFERENCE.numbers, levels: listLevels("decimal") },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: PAGE.width, height: PAGE.height },
            margin: { top: PAGE.margin, right: PAGE.margin, bottom: PAGE.margin, left: PAGE.margin },
          },
        },
        children,
      },
    ],
  });
}

/**
 * The resume as a .docx file. `runWithDom` swaps globals and is synchronous,
 * so the document is built inside it and packed after it returns: nothing is
 * awaited while the globals are swapped.
 */
export async function resumeDocxBuffer(data: TemplateResume): Promise<Buffer> {
  const document = runWithDom(() => buildResumeDocx(data));
  return Packer.toBuffer(document);
}
