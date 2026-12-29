/**
 * An in-memory stand-in for the resume tables, for testing saves.
 *
 * Rows are stored the way Postgres would: every column present, defaults and
 * nulls filled in from prisma/schema.prisma, dates as Date. Every write is
 * logged, so tests can check which tables a save touched.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHILD_LISTS, type ChildList } from "@/features/resume/helpers/child-rows";

type Row = Record<string, unknown>;

type Column = { name: string; type: string; optional: boolean; default?: unknown };

const readSchema = () => readFileSync(join(import.meta.dir, "..", "prisma", "schema.prisma"), "utf8");

/** The values of each enum in prisma/schema.prisma. */
export function schemaEnums(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [, name, body] of readSchema().matchAll(/^enum (\w+) \{([\s\S]*?)^\}/gm)) {
    out[name] = body.split("\n").map((l) => l.trim()).filter((l) => /^\w+$/.test(l));
  }
  return out;
}

/** The scalar columns of each model in prisma/schema.prisma. */
export function schemaColumns(): Record<string, Column[]> {
  const schema = readSchema();
  const enums = new Set([...schema.matchAll(/^enum (\w+) \{/gm)].map((m) => m[1]));
  const scalars = new Set(["String", "Int", "Boolean", "DateTime", "Float", "Json", ...enums]);
  const models: Record<string, Column[]> = {};
  for (const [, model, body] of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    models[model] = [];
    for (const line of body.split("\n")) {
      const field = line.trim().match(/^(\w+)\s+(\w+)(\?|\[\])?(.*)$/);
      if (!field || field[1].startsWith("@@")) continue;
      const [, name, type, modifier, rest] = field;
      if (!scalars.has(type) || modifier === "[]") continue;
      const column: Column = { name, type, optional: modifier === "?" };
      const value = rest.match(/@default\(([^)]*\)?)\)/)?.[1];
      if (value !== undefined && !value.endsWith(")")) {
        column.default =
          value === "true" ? true
          : value === "false" ? false
          : /^-?\d+$/.test(value) ? Number(value)
          : value.startsWith('"') ? JSON.parse(value)
          : value; // an enum value
      }
      // A Json default is JSON inside the string: @default("{}") is an empty object.
      if (type === "Json" && typeof column.default === "string") column.default = JSON.parse(column.default);
      models[model].push(column);
    }
  }
  return models;
}

const MODEL_OF: Record<ChildList, string> = {
  links: "Link",
  workExperiences: "WorkExperience",
  educations: "Education",
  otherFields: "OtherField",
  sections: "Section",
  skills: "Skill",
  projects: "Project",
  certifications: "Certification",
  awards: "Award",
  languages: "Language",
};

const DELEGATE_OF: Record<string, ChildList> = Object.fromEntries(
  CHILD_LISTS.map((list) => [MODEL_OF[list][0].toLowerCase() + MODEL_OF[list].slice(1), list]),
);

export const COLUMNS = schemaColumns();

let nextId = 1;

/** A row as Postgres would store it, or an error for what it would reject. */
export function storeRow(list: ChildList, input: Row): Row {
  const columns = COLUMNS[MODEL_OF[list]];
  const known = new Set(columns.map((c) => c.name));
  for (const key of Object.keys(input)) {
    if (!known.has(key)) throw new Error(`Unknown argument \`${key}\` for ${MODEL_OF[list]}`);
  }
  const row: Row = {};
  for (const column of columns) {
    let value = input[column.name];
    if (value === undefined) value = column.name === "id" ? `row_${nextId++}` : column.default;
    if (value === undefined && column.optional) value = null;
    if (value === undefined) throw new Error(`${MODEL_OF[list]}.${column.name} is required`);
    if (column.type === "DateTime" && value !== null) value = new Date(value as string | Date);
    row[column.name] = value;
  }
  return row;
}

export type WriteLog = string[];

export type FakeResumeDb = ReturnType<typeof fakeResumeDb>;

/**
 * One stored resume, `resume_1` owned by `user_1`, and a Prisma-shaped client
 * over it. `beforeTransaction` runs before each transaction starts, so a test
 * can change the stored resume between the read and the write. Resumes the
 * code creates go in `created`; their rows share `lists` with resume_1's.
 */
export function fakeResumeDb() {
  let updatedAt = new Date("2026-12-01T10:00:00.000Z");
  const resume: Row = {
    id: "resume_1",
    userId: "user_1",
    isDeleted: false,
    photoUrl: null,
    updatedAt,
  };
  const lists = Object.fromEntries(CHILD_LISTS.map((list) => [list, [] as Row[]])) as Record<
    ChildList,
    Row[]
  >;
  const created: Row[] = [];
  /** Cover letters, one per resume at most. */
  let letters: Row[] = [];
  const log: WriteLog = [];
  const hooks = { beforeTransaction: [] as (() => void)[] };

  const touch = () => {
    updatedAt = new Date(updatedAt.getTime() + 1000);
    resume.updatedAt = updatedAt;
  };

  /** A resume's rows in every list. */
  const rowsOf = (resumeId: string) =>
    Object.fromEntries(
      CHILD_LISTS.map((list) => [
        list,
        lists[list].filter((row) => row.resumeId === resumeId).map((row) => ({ ...row })),
      ]),
    ) as Record<ChildList, Row[]>;

  const letterOf = (resumeId: string) => {
    const letter = letters.find((row) => row.resumeId === resumeId);
    return letter ? { ...letter } : null;
  };

  const snapshot = () => ({ ...resume, ...rowsOf("resume_1"), coverLetter: letterOf("resume_1") });

  const letterColumns = new Set(COLUMNS.CoverLetter.map((c) => c.name));
  /** coverLetter.create, with the unique index on resumeId. */
  const createLetter = async ({ data }: { data: Row }) => {
    log.push("coverLetter.create");
    for (const key of Object.keys(data)) {
      if (!letterColumns.has(key)) throw new Error(`Unknown argument \`${key}\` for CoverLetter`);
    }
    if (letters.some((row) => row.resumeId === data.resumeId)) {
      throw new Error("Unique constraint failed on the fields: (`resumeId`)");
    }
    const row = { id: `letter_${nextId++}`, company: "", role: "", recipient: "", body: "", ...data };
    letters.push(row);
    return { ...row };
  };

  /** Stores rows the way Postgres would, with the constraints on sections. */
  const insert = (list: ChildList, inputs: Row[]) => {
    for (const input of inputs) {
      const row = storeRow(list, input);
      if (list === "sections" && row.otherFieldId) {
        if (!lists.otherFields.some((f) => f.id === row.otherFieldId)) {
          throw new Error("Foreign key constraint violated: sections_otherFieldId_fkey");
        }
        if (lists.sections.some((s) => s.otherFieldId === row.otherFieldId)) {
          throw new Error("Unique constraint failed on the fields: (`otherFieldId`)");
        }
      }
      lists[list].push(row);
    }
  };

  // Every field the Resume model declares, including jobTitle, a String[].
  const resumeFields = new Set(
    (readSchema().match(/^model Resume \{([\s\S]*?)^\}/m)?.[1] ?? "")
      .split("\n")
      .map((line) => line.trim().match(/^(\w+)\s/)?.[1])
      .filter(Boolean),
  );

  /** resume.create, with nested creates for the lists. */
  const createResume = async ({ data }: { data: Row; select?: Row }) => {
    log.push("resume.create");
    // Never resume_1, the stored resume.
    const row: Row = { id: `resume_new_${nextId++}`, isDeleted: false, updatedAt };
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined || (CHILD_LISTS as readonly string[]).includes(key)) continue;
      if (!resumeFields.has(key)) throw new Error(`Unknown argument \`${key}\` for Resume`);
      row[key] = value;
    }
    // Other fields first, as the CHILD_LISTS order has them.
    for (const list of CHILD_LISTS) {
      const nested = data[list] as { create?: Row[] } | undefined;
      if (nested?.create) insert(list, nested.create.map((input) => ({ ...input, resumeId: row.id })));
    }
    created.push(row);
    return { id: row.id };
  };

  const listDelegate = (list: ChildList) => ({
    deleteMany: async ({ where }: { where: { resumeId: string } }) => {
      log.push(`${list}.deleteMany`);
      const before = lists[list].length;
      lists[list] = lists[list].filter((row) => row.resumeId !== where.resumeId);
      // Deleting other fields cascades to their sections.
      if (list === "otherFields") {
        const ids = new Set(lists.otherFields.map((row) => row.id));
        lists.sections = lists.sections.filter((s) => !s.otherFieldId || ids.has(s.otherFieldId));
      }
      return { count: before - lists[list].length };
    },
    createMany: async ({ data }: { data: Row[] }) => {
      log.push(`${list}.createMany`);
      insert(list, data);
      return { count: data.length };
    },
  });

  const matches = (where: Row) =>
    Object.entries(where).every(([key, value]) =>
      value instanceof Date
        ? (resume[key] as Date).getTime() === value.getTime()
        : resume[key] === value,
    );

  const tx = {
    resume: {
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        log.push("resume.updateMany");
        if (!matches(where)) return { count: 0 };
        for (const [key, value] of Object.entries(data)) if (value !== undefined) resume[key] = value;
        touch();
        return { count: 1 };
      },
      findUniqueOrThrow: async () => ({ ...resume }),
      create: createResume,
    },
    coverLetter: { create: createLetter },
    ...Object.fromEntries(Object.entries(DELEGATE_OF).map(([name, list]) => [name, listDelegate(list)])),
  };

  const prisma = {
    resume: {
      findUnique: async ({ where }: { where: Row }) => (matches(where) ? snapshot() : null),
      count: async ({ where }: { where: Row }) => (matches(where) ? 1 : 0),
      create: createResume,
    },
    $transaction: async <T>(run: (client: typeof tx) => Promise<T>) => {
      hooks.beforeTransaction.shift()?.();
      // Writes are applied as they go, and a failure undoes them, as Postgres
      // rolls the transaction back.
      const before = {
        resume: { ...resume },
        updatedAt,
        lists: Object.fromEntries(CHILD_LISTS.map((list) => [list, [...lists[list]]])),
        created: created.length,
        letters: [...letters],
      };
      try {
        return await run(tx);
      } catch (error) {
        for (const key of Object.keys(resume)) delete resume[key];
        Object.assign(resume, before.resume);
        updatedAt = before.updatedAt;
        for (const list of CHILD_LISTS) lists[list] = before.lists[list];
        created.length = before.created;
        letters = before.letters;
        throw error;
      }
    },
  };

  return {
    prisma,
    resume,
    lists,
    created,
    rowsOf,
    letterOf,
    /** Every stored cover letter. */
    get letters() {
      return letters.map((row) => ({ ...row }));
    },
    /** Stores a cover letter, as the letter's own save would. */
    storeLetter(row: Row) {
      letters.push({ id: `letter_${nextId++}`, company: "", role: "", recipient: "", body: "", ...row });
    },
    log,
    hooks,
    /** Replaces the stored rows of a list, as another tab's save would. */
    store(list: ChildList, rows: Row[]) {
      lists[list] = rows.map((row) => storeRow(list, { ...row, resumeId: "resume_1" }));
    },
    /** Marks the resume as saved somewhere else. */
    touch,
  };
}
