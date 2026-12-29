/**
 * Interview prep fields, shared by the server actions and the page.
 *
 * The AI never quotes the resume itself. Before the prompt, each experience
 * and project description is split into bullets with ids ("E1.2" is the
 * first experience's second bullet, "P2.1" the second project's first), and
 * the AI cites those ids. The server keeps only ids that exist and stores the
 * user's own text for them, so the page quotes what the user wrote.
 */
import type { AIResume } from "@/features/ai/prompts";
import { richTextBlocks } from "@/features/ats/engine/text";
import { AppError, InputError } from "@/lib/errors";
import { randomBase62 } from "@/lib/random-id";
import { z } from "zod";

export const PREP_GROUPS = ["role", "behavioural", "motivation", "gap"] as const;
export type PrepGroup = (typeof PREP_GROUPS)[number];

export const PREP_GROUP_LABELS: Record<PrepGroup, string> = {
  role: "About the role",
  behavioural: "Behavioural",
  motivation: "Motivation",
  gap: "Gaps",
};

/** The most questions each group keeps; the prompt asks for fewer. */
const GROUP_LIMITS: Record<PrepGroup, number> = { role: 4, behavioural: 4, motivation: 2, gap: 2 };

/** The most bullets sent to the AI, across all entries, in resume order. */
export const MAX_PROMPT_BULLETS = 60;
/** Each bullet is cut to this many characters in the prompt. */
export const MAX_PROMPT_BULLET_LENGTH = 300;
/** A quoted bullet is stored up to this many characters. */
const MAX_QUOTE_LENGTH = 600;
const MAX_QUESTION_LENGTH = 300;
/** "Why they ask", the hint and each STAR prompt. */
const MAX_NOTE_LENGTH = 400;
/** The most bullets one question quotes. */
const MAX_EVIDENCE = 2;
/** The longest answer note the user can save, in characters. */
export const MAX_ANSWER_LENGTH = 2_000;

export const QUESTION_ID_LENGTH = 10;
const QUESTION_ID = /^[0-9A-Za-z]{10}$/;

/** One of the user's own bullets, as a question quotes it. */
export type Evidence = {
  /** "E1.2" or "P2.1". */
  ref: string;
  /** "Frontend Engineer, Paystack", or the project's title. */
  source: string;
  text: string;
};

export type StarPrompts = { situation: string; task: string; action: string; result: string };

export type PrepQuestion = {
  /** Random, so an answer saved against an earlier set can't land on this one. */
  id: string;
  group: PrepGroup;
  question: string;
  /** What the interviewer is checking. */
  why: string;
  evidence: Evidence[];
  /** Prompts that point at the quoted bullets; null when they don't apply. */
  star: StarPrompts | null;
  /** How to approach it, for motivation and gap questions. */
  hint: string;
};

/**
 * What Postgres can't store in jsonb: NUL, and a surrogate that isn't half of
 * a pair (JSON.stringify writes one as "\ud83d", which jsonb rejects).
 */
const UNSTORABLE = new RegExp(
  [
    "\\u0000",
    "[\\ud800-\\udbff](?![\\udc00-\\udfff])", // a high surrogate with no low one after it
    "(?<![\\ud800-\\udbff])[\\udc00-\\udfff]", // a low surrogate with no high one before it
  ].join("|"),
  "g",
);

/** The text without anything jsonb would reject. */
const storable = (text: string) => text.replace(UNSTORABLE, "");

/** "Some text…", cut to `max` UTF-16 units without splitting a surrogate pair (an emoji). */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max - 1;
  if (/[\ud800-\udbff]/.test(text[end - 1])) end--;
  return `${text.slice(0, end).trimEnd()}…`;
}

/** An AI string as plain text on one line: no tags, entities, markdown bold or unstorable characters. */
function clean(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const text = storable(value)
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\*\*|__/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cut(text, max);
}

type BulletSection = { id: string; list: string; prefix: string; source: (item: Record<string, unknown>, n: number) => string };

/** An entry's name or title on one line, storable in jsonb. */
const oneLine = (value: unknown) => (typeof value === "string" ? storable(value).replace(/\s+/g, " ").trim() : "");

/** The sections whose descriptions are split into bullets the AI can cite. */
const BULLET_SECTIONS: BulletSection[] = [
  {
    id: "experience",
    list: "workExperiences",
    prefix: "E",
    source: (item, n) => {
      const parts = [oneLine(item.position), oneLine(item.company)].filter(Boolean);
      return parts.join(", ") || `Experience ${n}`;
    },
  },
  {
    id: "projects",
    list: "projects",
    prefix: "P",
    source: (item, n) => oneLine(item.title) || `Project ${n}`,
  },
];

export type PromptEvidence = {
  /** The resume for the prompt: descriptions replaced by `bullets: [{ id, text }]`. */
  resume: AIResume;
  /** Every bullet in the prompt, by id. */
  evidence: Map<string, Evidence>;
  /** Bullets left out to keep the prompt bounded. */
  omitted: number;
};

/**
 * Splits the experience and project descriptions into numbered bullets (list
 * items, else paragraphs or lines), as the ATS check reads them. At most
 * MAX_PROMPT_BULLETS go in, in resume order, each cut to
 * MAX_PROMPT_BULLET_LENGTH. Ids count every bullet, so they stay the same
 * whether or not later ones fit.
 */
export function promptEvidence(resume: AIResume): PromptEvidence {
  const evidence = new Map<string, Evidence>();
  let omitted = 0;
  const sections = resume.map((section) => {
    const kind = BULLET_SECTIONS.find((s) => s.id === section.id);
    const items = kind && section.content?.[kind.list];
    if (!kind || !Array.isArray(items)) return section;
    const content = {
      ...section.content,
      [kind.list]: items.map((item: Record<string, unknown>, i: number) => {
        const { description, ...rest } = item ?? {};
        const { bullets, paragraphs } = richTextBlocks(typeof description === "string" ? description : "");
        const source = kind.source(rest, i + 1);
        const cited: { id: string; text: string }[] = [];
        [...paragraphs, ...bullets].forEach((line, j) => {
          const ref = `${kind.prefix}${i + 1}.${j + 1}`;
          const quote = storable(line);
          if (evidence.size >= MAX_PROMPT_BULLETS) {
            omitted++;
            return;
          }
          evidence.set(ref, { ref, source, text: cut(quote, MAX_QUOTE_LENGTH) });
          cited.push({ id: ref, text: cut(quote, MAX_PROMPT_BULLET_LENGTH) });
        });
        return { ...rest, bullets: cited };
      }),
    };
    return { ...section, content };
  });
  return { resume: sections, evidence, omitted };
}

const GROUP_ALIASES: Record<string, PrepGroup> = { behavioral: "behavioural", gaps: "gap" };

function prepGroup(value: unknown): PrepGroup | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if ((PREP_GROUPS as readonly string[]).includes(key)) return key as PrepGroup;
  return GROUP_ALIASES[key] ?? null;
}

/** A STAR prompt without the label the page already shows ("Situation: ..."). */
function starPrompt(value: unknown, label: string): string {
  return clean(value, MAX_NOTE_LENGTH).replace(new RegExp(`^${label}\\s*[:\\-–]\\s*`, "i"), "");
}

function starPrompts(value: unknown): StarPrompts | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const star = {
    situation: starPrompt(raw.situation, "situation"),
    task: starPrompt(raw.task, "task"),
    action: starPrompt(raw.action, "action"),
    result: starPrompt(raw.result, "result"),
  };
  return Object.values(star).every(Boolean) ? star : null;
}

/**
 * The AI's reply as questions to store: `{"questions": [...]}` (or the bare
 * array). Unknown groups and empty questions are dropped, each group is capped,
 * cited ids that aren't in `evidence` are dropped, and each question gets a
 * new random id. Returns [] when nothing is usable; throws when the reply
 * isn't a list of questions at all.
 */
export function normalizePrep(
  raw: unknown,
  evidence: Map<string, Evidence>,
  newId: () => string = () => randomBase62(QUESTION_ID_LENGTH),
): PrepQuestion[] {
  const list = Array.isArray(raw) ? raw : (raw as { questions?: unknown } | null)?.questions;
  if (!Array.isArray(list)) throw new Error("The reply has no questions list");

  const counts: Record<PrepGroup, number> = { role: 0, behavioural: 0, motivation: 0, gap: 0 };
  const seen = new Set<string>();
  const questions: PrepQuestion[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const q = item as Record<string, unknown>;
    const group = prepGroup(q.group);
    const question = clean(q.question, MAX_QUESTION_LENGTH);
    if (!group || !question || counts[group] >= GROUP_LIMITS[group]) continue;
    const key = question.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    counts[group]++;

    const refs = Array.isArray(q.evidence) ? q.evidence : [];
    const cited = new Map<string, Evidence>();
    for (const ref of refs) {
      const found = typeof ref === "string" ? evidence.get(ref.trim().toUpperCase()) : undefined;
      if (found && cited.size < MAX_EVIDENCE) cited.set(found.ref, found);
    }

    questions.push({
      id: newId(),
      group,
      question,
      why: clean(q.why, MAX_NOTE_LENGTH),
      evidence: [...cited.values()],
      star: starPrompts(q.star),
      hint: clean(q.hint, MAX_NOTE_LENGTH),
    });
  }
  return questions.sort((a, b) => PREP_GROUPS.indexOf(a.group) - PREP_GROUPS.indexOf(b.group));
}

const evidenceSchema = z.object({ ref: z.string(), source: z.string(), text: z.string() });
const questionSchema = z.object({
  id: z.string().regex(QUESTION_ID),
  group: z.enum(PREP_GROUPS),
  question: z.string(),
  why: z.string(),
  evidence: z.array(evidenceSchema),
  star: z.object({ situation: z.string(), task: z.string(), action: z.string(), result: z.string() }).nullable(),
  hint: z.string(),
});

/** Stored questions, read back. A malformed one is skipped rather than breaking the page. */
export function storedQuestions(value: unknown): PrepQuestion[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const parsed = questionSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/** Stored answers for these questions; anything else in the column is ignored. */
export function storedAnswers(value: unknown, questions: PrepQuestion[]): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const answers: Record<string, string> = {};
  for (const { id } of questions) {
    const answer = (value as Record<string, unknown>)[id];
    if (typeof answer === "string") answers[id] = answer;
  }
  return answers;
}

/**
 * Server: an answer to save. The id must look like a question id; the text is
 * kept as typed (line endings made regular, unstorable characters removed)
 * and empty text means "remove the answer".
 */
export function parseAnswer(questionId: unknown, answer: unknown): { questionId: string; text: string } {
  if (typeof questionId !== "string" || !QUESTION_ID.test(questionId)) {
    throw new AppError("Question not found", { status: 404 });
  }
  if (typeof answer !== "string") throw new InputError("Check your answer.");
  const text = storable(answer.replace(/\r\n?/g, "\n"));
  if (text.length > MAX_ANSWER_LENGTH) {
    throw new InputError(`Keep your answer under ${MAX_ANSWER_LENGTH.toLocaleString("en")} characters.`);
  }
  return { questionId, text: text.trim() ? text : "" };
}
