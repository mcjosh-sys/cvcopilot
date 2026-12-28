/**
 * Cover letter fields, shared by the server actions, the editor and the PDF.
 *
 * The body is plain paragraphs separated by a blank line. The page adds the
 * date, the greeting and the sign-off, so the body holds only what the user
 * (or the AI) wrote in between.
 */
import { MAX_JOB_DESCRIPTION_LENGTH } from "@/features/ai/input-limits";
import { InputError } from "@/lib/errors";
import { z } from "zod";

export const COVER_LETTER_TONES = ["formal", "warm"] as const;
export type CoverLetterTone = (typeof COVER_LETTER_TONES)[number];

export const TONE_LABELS: Record<CoverLetterTone, string> = {
  formal: "Formal",
  warm: "Warm",
};

/** Longest letter body, in characters. A one-page letter is well under it. */
export const MAX_LETTER_LENGTH = 6_000;
/** Longest company, role or recipient. */
export const MAX_LETTER_FIELD_LENGTH = 120;

const field = (what: string) =>
  z
    .string()
    .trim()
    .max(MAX_LETTER_FIELD_LENGTH, `Keep the ${what} under ${MAX_LETTER_FIELD_LENGTH} characters.`)
    .default("");

/** The letter as the editor saves it. */
export const letterSchema = z.object({
  company: field("company name"),
  role: field("job title"),
  recipient: field("recipient's name"),
  body: z
    .string()
    .max(MAX_LETTER_LENGTH, `Keep the letter under ${MAX_LETTER_LENGTH.toLocaleString("en")} characters.`)
    .default(""),
});

/** What the AI writes a draft from, besides the resume. */
export const draftRequestSchema = z.object({
  company: field("company name"),
  role: field("job title"),
  recipient: field("recipient's name"),
  jobDescription: z
    .string()
    .trim()
    .min(1, "Paste the job description first.")
    .max(
      MAX_JOB_DESCRIPTION_LENGTH,
      `This job description is too long. Keep it under ${MAX_JOB_DESCRIPTION_LENGTH.toLocaleString("en")} characters: the role, requirements and responsibilities are enough.`,
    ),
  tone: z.enum(COVER_LETTER_TONES, { error: "Choose a tone." }),
});

export type LetterInput = z.input<typeof letterSchema>;
export type LetterData = z.output<typeof letterSchema>;
export type DraftRequest = z.input<typeof draftRequestSchema>;
export type DraftRequestData = z.output<typeof draftRequestSchema>;

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) throw new InputError(result.error.issues[0]?.message ?? "Check the letter.");
  return result.data;
}

/** Server: the letter to save, or an InputError the user can act on. */
export function parseLetterInput(input: unknown): LetterData {
  const data = parse(letterSchema, input);
  return { ...data, body: tidyParagraphs(data.body) };
}

/** Server: the draft request, or an InputError the user can act on. */
export function parseDraftRequest(input: unknown): DraftRequestData {
  return parse(draftRequestSchema, input);
}

/** The body's paragraphs, without empty ones. */
export function letterParagraphs(body: string): string[] {
  return body
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

/** Line endings and blank lines made regular; the user's words untouched. */
function tidyParagraphs(body: string): string {
  return letterParagraphs(body).join("\n\n");
}

/** "Dear Ms Adeyemi," or, with no name, "Dear Hiring Manager,". */
export function greeting(recipient: string): string {
  return `Dear ${recipient.trim() || "Hiring Manager"},`;
}

/**
 * The British convention: "Yours sincerely" to someone named, "Yours
 * faithfully" to "Dear Hiring Manager".
 */
export function signOff(recipient: string): string {
  return recipient.trim() ? "Yours sincerely," : "Yours faithfully,";
}

/** Words in the body, for the counter. */
export function wordCount(body: string): number {
  return body.trim() ? body.trim().split(/\s+/).length : 0;
}

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

const GREETING = /^(dear|hello|hi|to whom it may concern)\b/i;
const SIGN_OFF =
  /^(yours (sincerely|faithfully|truly)|sincerely|best regards|kind regards|warm regards|regards|best wishes|many thanks)\b/i;

/**
 * The AI's draft as a letter body: paragraphs of plain text, without code
 * fences, HTML, a greeting or a sign-off (the page adds those), and within
 * MAX_LETTER_LENGTH, cut at a paragraph.
 */
export function normalizeLetterDraft(raw: unknown): string {
  let text = "";
  if (typeof raw === "string") text = raw;
  else if (raw && typeof raw === "object" && Array.isArray((raw as { paragraphs?: unknown }).paragraphs)) {
    text = (raw as { paragraphs: unknown[] }).paragraphs
      .filter((p): p is string => typeof p === "string")
      .join("\n\n");
  }

  text = text
    .replace(/```[\w-]*\n?/g, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p\s*>/gi, "\n\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (entity) => ENTITIES[entity] ?? entity);

  let paragraphs = letterParagraphs(text).map((p) => p.replace(/\s+/g, " "));
  if (paragraphs.length && GREETING.test(paragraphs[0]) && paragraphs[0].length <= 80) {
    paragraphs = paragraphs.slice(1);
  }
  // A sign-off in the last two paragraphs ends the letter there, name and
  // all. A long first paragraph that happens to start "Regards" is kept.
  const end = paragraphs.findIndex(
    (p, i) => i >= paragraphs.length - 2 && SIGN_OFF.test(p) && (i > 0 || p.length <= 80),
  );
  if (end !== -1) paragraphs = paragraphs.slice(0, end);

  const kept: string[] = [];
  let length = 0;
  for (const paragraph of paragraphs) {
    const added = (kept.length ? 2 : 0) + paragraph.length;
    if (length + added > MAX_LETTER_LENGTH) {
      if (kept.length === 0) kept.push(paragraph.slice(0, MAX_LETTER_LENGTH).trimEnd());
      break;
    }
    kept.push(paragraph);
    length += added;
  }
  return kept.join("\n\n");
}

/** Keys that hold bookkeeping, never anything a letter could cite. */
const NOT_MATERIAL =
  /^(id|resumeId|userId|order|enabled|icon|level|category|createdAt|updatedAt|date)$|Date$/;

/**
 * Whether the resume, as the AI sees it, says anything a letter could be
 * written from: some text in a shown section. Ids, dates, levels and skill
 * categories alone don't count, and neither does an empty rich-text paragraph.
 */
export function resumeHasMaterial(resume: { content: unknown }[]): boolean {
  const hasText = (value: unknown, key = ""): boolean => {
    if (NOT_MATERIAL.test(key)) return false;
    if (typeof value === "string") {
      return value.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").trim() !== "";
    }
    if (Array.isArray(value)) return value.some((item) => hasText(item));
    if (value && typeof value === "object") {
      return Object.entries(value).some(([k, v]) => hasText(v, k));
    }
    return false;
  };
  return resume.some((section) => hasText(section.content));
}
