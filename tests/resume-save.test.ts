import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { RawResume } from "@/features/resume/actions/resume.actions";
import type { OtherFieldStep, Step } from "@/features/editor/types/editor-resume.type";
import { COLUMNS, fakeResumeDb, type FakeResumeDb } from "./fake-resume-db";

let db: FakeResumeDb = fakeResumeDb();
const deletedPhotos: string[] = [];

mock.module("@/lib/db", () => ({
  prisma: new Proxy({}, { get: (_, key) => (db.prisma as Record<PropertyKey, unknown>)[key] }),
}));
mock.module("@/server/action", () => ({ getUserId: async () => "user_1" }));
mock.module("@/lib/subscription", () => ({
  getUserPlan: async () => "PRO",
  checkResumeLimit: async () => {},
}));
mock.module("@/server/images", () => ({
  uploadPhoto: async () => "https://utfs.io/f/new-photo",
  deletePhoto: async (url: string) => {
    deletedPhotos.push(url);
  },
}));

const { saveResume, getResume, cloneResume } = await import("@/features/resume/actions/resume.actions");
const { parseResume, compileResume } = await import("@/features/editor/helpers/resume-helpers");
const { CHILD_LISTS, COLUMN_DEFAULTS, changedLists, copyRows, listsOf, rowsToStore } = await import(
  "@/features/resume/helpers/child-rows"
);
const { getIconById } = await import("@/features/editor/resource/icons");

type Row = Record<string, unknown>;

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** A resume as the editor first saves it: every list filled, one custom section. */
const seed: RawResume = {
  id: "resume_1",
  firstName: "Ada",
  lastName: "Okafor",
  jobTitle: ["Frontend Engineer"],
  summary: "<p>Frontend engineer.</p>",
  links: [{ name: "GitHub", url: "https://github.com/ada" }],
  workExperiences: [
    { position: "Senior Engineer", company: "Paylane", startDate: day("2022-03-01"), isCurrent: true, description: "<ul><li>Led it.</li></ul>", order: 0 },
    { position: "Engineer", company: "Kudi", startDate: day("2019-01-01"), endDate: day("2022-02-01"), order: 1 },
  ],
  educations: [{ degree: "BSc Computer Science", school: "UNILAG", startDate: day("2014-09-01"), endDate: day("2018-07-01") }],
  skills: [{ name: "React", level: "EXPERT" }, { name: "Mentoring", category: "SOFT", order: 1 }],
  languages: [{ name: "English", level: "NATIVE" }],
  projects: [{ title: "Design system", url: "https://ds.example.com", startDate: day("2023-01-01") }],
  certifications: [{ name: "AWS Developer", issuer: "AWS", issueDate: day("2024-05-01") }],
  awards: [{ title: "Hackathon winner", date: day("2021-11-01") }],
  otherFields: [{ id: "field_1", title: "Volunteering", subtitle: "Code club", startDate: day("2020-01-01") }],
  sections: [
    { sectionType: "HEADER", title: "Header", order: 0 },
    { sectionType: "SUMMARY", title: "Summary", order: 1 },
    { sectionType: "WORK_EXPERIENCE", title: "Experience", order: 2 },
    { sectionType: "EDUCATION", title: "Education", order: 3 },
    { sectionType: "SKILLS", title: "Skills", order: 4 },
    { sectionType: "LANGUAGE", title: "Languages", order: 5 },
    { sectionType: "PROJECT", title: "Projects", order: 6 },
    { sectionType: "CERTIFICATION", title: "Certifications", order: 7 },
    { sectionType: "AWARD", title: "Awards", order: 8 },
    { sectionType: "OTHER_FIELD", title: "Volunteering", otherFieldId: "field_1", order: 9 },
  ],
};

/** What the editor sends after loading the stored resume and applying `edit`. */
async function editorPayload(edit?: (steps: Step[]) => void): Promise<RawResume> {
  const stored = await getResume("resume_1");
  const editor = parseResume(stored as unknown as RawResume);
  edit?.(editor.steps);
  return compileResume(editor) as RawResume;
}

function step<T extends Step["id"]>(steps: Step[], id: T) {
  return steps.find((s) => s.id === id) as Extract<Step, { id: T }>;
}

const ids = (list: Row[]) => list.map((row) => row.id);

describe("changedLists", () => {
  const empty = listsOf({});

  test("the defaults it fills in are the schema's", () => {
    const modelOf: Record<string, string> = {
      links: "Link", workExperiences: "WorkExperience", educations: "Education",
      otherFields: "OtherField", sections: "Section", skills: "Skill", projects: "Project",
      certifications: "Certification", awards: "Award", languages: "Language",
    };
    for (const list of CHILD_LISTS) {
      const fromSchema = Object.fromEntries(
        COLUMNS[modelOf[list]].filter((c) => c.default !== undefined).map((c) => [c.name, c.default]),
      );
      expect({ list, defaults: COLUMN_DEFAULTS[list] }).toEqual({ list, defaults: fromSchema });
    }
  });

  test("a missing value matches null or the column default, and dates match by time", () => {
    const stored = {
      ...empty,
      workExperiences: [{ id: "a", resumeId: "r", position: null, isCurrent: false, order: 0, startDate: day("2022-03-01"), endDate: null }],
    };
    const same = (sent: Row) => changedLists(stored, { ...empty, workExperiences: [sent] }).size === 0;

    expect(same({ startDate: "2022-03-01" })).toBe(true);
    expect(same({ startDate: day("2022-03-01"), position: null, endDate: undefined })).toBe(true);
    expect(same({ startDate: day("2022-03-02") })).toBe(false);
    expect(same({ startDate: "not a date" })).toBe(false);
    expect(same({ startDate: day("2022-03-01"), position: "" })).toBe(false);
    expect(same({ startDate: day("2022-03-01"), isCurrent: true })).toBe(false);
    expect(same({ startDate: day("2022-03-01"), order: 1 })).toBe(false);
  });

  test("a key the table doesn't have counts as a change, so Prisma still rejects it", () => {
    const stored = { ...empty, skills: [{ id: "a", resumeId: "r", name: "React", level: "BEGINNER", category: "TECHNICAL", order: 0 }] };
    expect(changedLists(stored, { ...empty, skills: [{ name: "React" }] }).size).toBe(0);
    expect(changedLists(stored, { ...empty, skills: [{ name: "React", rating: 5 }] })).toEqual(new Set(["skills"]));
  });

  test("order counts", () => {
    const row = (name: string) => ({ id: name, resumeId: "r", name, level: "BEGINNER", order: 0 });
    const stored = { ...empty, languages: [row("English"), row("Yoruba")] };
    const sent = { ...empty, languages: [{ name: "Yoruba" }, { name: "English" }] };
    expect(changedLists(stored, sent)).toEqual(new Set(["languages"]));
  });

  test("a list that isn't sent is cleared, and links need a name and a URL", () => {
    const stored = { ...empty, links: [{ id: "a", resumeId: "r", name: "Site", url: "https://a.example" }] };
    expect(changedLists(stored, rowsToStore({}))).toEqual(new Set(["links"]));
    expect(
      changedLists(stored, rowsToStore({ links: [{ name: "Site", url: "https://a.example" }, { name: "", url: "" }] })).size,
    ).toBe(0);
    expect(changedLists(empty, rowsToStore({})).size).toBe(0);
  });

  test("other field ids count, and changing other fields rewrites sections too", () => {
    const stored = { ...empty, otherFields: [{ id: "f1", resumeId: "r", title: "Talks", order: 0 }] };
    expect(changedLists(stored, { ...empty, otherFields: [{ id: "f1", title: "Talks" }] }).size).toBe(0);
    expect(changedLists(stored, { ...empty, otherFields: [{ id: "f2", title: "Talks" }] })).toEqual(
      new Set(["otherFields", "sections"]),
    );
  });
});

describe("saveResume", () => {
  beforeEach(async () => {
    db = fakeResumeDb();
    deletedPhotos.length = 0;
    await saveResume(compileResume(parseResume(seed)) as RawResume);
    db.log.length = 0;
  });

  test("the first save stored every list", () => {
    for (const list of CHILD_LISTS) expect({ list, empty: db.lists[list].length === 0 }).toEqual({ list, empty: false });
  });

  test("saving the loaded resume unchanged writes no lists", async () => {
    await saveResume(await editorPayload());
    expect(db.log).toEqual(["resume.updateMany"]);
  });

  test("a summary edit writes only the resume row", async () => {
    const before = ids(db.lists.workExperiences);
    await saveResume(
      await editorPayload((steps) => {
        step(steps, "summary").data = { summary: "<p>Frontend engineer and mentor.</p>" };
      }),
    );
    expect(db.log).toEqual(["resume.updateMany"]);
    expect(db.resume.summary).toBe("<p>Frontend engineer and mentor.</p>");
    expect(ids(db.lists.workExperiences)).toEqual(before);
  });

  test("editing one job rewrites only the work experience list", async () => {
    const skills = ids(db.lists.skills);
    await saveResume(
      await editorPayload((steps) => {
        const jobs = step(steps, "experience").data!.workExperiences;
        jobs[1] = { ...jobs[1], description: "<ul><li>Shipped payments.</li></ul>" };
      }),
    );
    expect(db.log).toEqual(["resume.updateMany", "workExperiences.deleteMany", "workExperiences.createMany"]);
    expect(db.lists.workExperiences.map((row) => row.description)).toEqual([
      "<ul><li>Led it.</li></ul>",
      "<ul><li>Shipped payments.</li></ul>",
    ]);
    expect(ids(db.lists.skills)).toEqual(skills);

    // Saved once, it compares equal again.
    db.log.length = 0;
    await saveResume(await editorPayload());
    expect(db.log).toEqual(["resume.updateMany"]);
  });

  test("a new custom section rewrites other fields and sections, sections deleted first and created last", async () => {
    await saveResume(
      await editorPayload((steps) => {
        steps.push({
          id: "other-field-field_2",
          title: "Talks",
          icon: getIconById("star"),
          sidebarDesc: "custom field",
          desc: "custom field",
          enabled: true,
          data: { title: "React Lagos 2025" },
        } as Step);
      }),
    );
    expect(db.log).toEqual([
      "resume.updateMany",
      "sections.deleteMany",
      "otherFields.deleteMany",
      "otherFields.createMany",
      "sections.createMany",
    ]);
    expect(ids(db.lists.otherFields)).toEqual(["field_1", "field_2"]);
    expect(db.lists.sections.map((s) => s.otherFieldId).filter(Boolean)).toEqual(["field_1", "field_2"]);
  });

  test("editing a custom section's content keeps its section", async () => {
    await saveResume(
      await editorPayload((steps) => {
        const field = steps.find((s) => s.id === "other-field-field_1") as OtherFieldStep;
        field.data = { ...field.data, subtitle: "Code club, Yaba" };
      }),
    );
    // Rewriting other fields deletes their sections, so those are rewritten too.
    expect(db.log).toEqual([
      "resume.updateMany",
      "sections.deleteMany",
      "otherFields.deleteMany",
      "otherFields.createMany",
      "sections.createMany",
    ]);
    expect(db.lists.otherFields.map((f) => f.subtitle)).toEqual(["Code club, Yaba"]);
    expect(db.lists.sections.map((s) => s.otherFieldId).filter(Boolean)).toEqual(["field_1"]);
  });

  test("changing only a skill's category rewrites the skills list", async () => {
    await saveResume(
      await editorPayload((steps) => {
        const skills = step(steps, "skills").data!.skills;
        skills[1] = { ...skills[1], category: "OTHER" };
      }),
    );
    expect(db.log).toEqual(["resume.updateMany", "skills.deleteMany", "skills.createMany"]);
    expect(db.lists.skills.map((s) => [s.name, s.category])).toEqual([
      ["React", "TECHNICAL"],
      ["Mentoring", "OTHER"],
    ]);
  });

  test("a link sent with another resume's id is stored under this resume", async () => {
    const payload = await editorPayload();
    payload.links = [{ name: "Site", url: "https://a.example", resumeId: "resume_2" } as never];
    await saveResume(payload);
    expect(db.lists.links.map((l) => [l.name, l.resumeId])).toEqual([["Site", "resume_1"]]);
  });

  test("saved in another tab in between: it compares again, and this save wins as before", async () => {
    const payload = await editorPayload((steps) => {
      step(steps, "summary").data = { summary: "<p>From this tab.</p>" };
    });
    db.hooks.beforeTransaction.push(() => {
      db.store("skills", [{ name: "Vue" }]);
      db.touch();
    });
    await saveResume(payload);
    expect(db.log).toEqual([
      "resume.updateMany", // the resume changed: nothing written
      "resume.updateMany",
      "skills.deleteMany",
      "skills.createMany",
    ]);
    expect(db.resume.summary).toBe("<p>From this tab.</p>");
    expect(db.lists.skills.map((s) => s.name)).toEqual(["React", "Mentoring"]);
  });

  test("still changing after the second try: it gives up with a 409", async () => {
    const payload = await editorPayload();
    db.hooks.beforeTransaction.push(db.touch, db.touch);
    const error = await saveResume(payload).catch((e) => e);
    expect(error.message).toBe("This resume was saved somewhere else at the same time. Try again.");
    expect(error.data).toEqual({ status: 409 });
    expect(db.log).toEqual(["resume.updateMany", "resume.updateMany"]);
  });

  test("deleted in between: nothing is written and the new photo is deleted again", async () => {
    const payload = await editorPayload((steps) => {
      step(steps, "summary").data = { summary: "<p>Late.</p>" };
    });
    payload.photo = new File(["png"], "me.png", { type: "image/png" });
    db.hooks.beforeTransaction.push(() => {
      db.resume.isDeleted = true;
    });
    const error = await saveResume(payload).catch((e) => e);
    expect(error.message).toBe("Resume not found");
    expect(error.data).toEqual({ status: 404 });
    expect(db.log).toEqual(["resume.updateMany"]);
    expect(db.resume.summary).toBe("<p>Frontend engineer.</p>");
    expect(deletedPhotos).toEqual(["https://utfs.io/f/new-photo"]);
  });
});

describe("copyRows", () => {
  test("gives other fields new ids and points their sections at the new ones", () => {
    let n = 0;
    const rows = copyRows(
      {
        ...listsOf({}),
        otherFields: [
          { id: "f1", resumeId: "r", title: "Volunteering" },
          { id: "f2", resumeId: "r", title: "Publications" },
        ],
        sections: [
          { id: "s1", resumeId: "r", sectionType: "SUMMARY", otherFieldId: null },
          { id: "s2", resumeId: "r", sectionType: "OTHER_FIELD", otherFieldId: "f2" },
          { id: "s3", resumeId: "r", sectionType: "OTHER_FIELD", otherFieldId: "f1" },
          { id: "s4", resumeId: "r", sectionType: "OTHER_FIELD", otherFieldId: "not_in_this_resume" },
        ],
        skills: [{ id: "k1", resumeId: "r", name: "React" }],
      },
      () => `new_${++n}`,
    );
    expect(rows.otherFields).toEqual([
      { id: "new_1", title: "Volunteering" },
      { id: "new_2", title: "Publications" },
    ]);
    expect(rows.sections).toEqual([
      { sectionType: "SUMMARY", otherFieldId: null },
      { sectionType: "OTHER_FIELD", otherFieldId: "new_2" },
      { sectionType: "OTHER_FIELD", otherFieldId: "new_1" },
      { sectionType: "OTHER_FIELD", otherFieldId: null },
    ]);
    expect(rows.skills).toEqual([{ name: "React" }]);
  });
});

describe("cloneResume", () => {
  beforeEach(async () => {
    db = fakeResumeDb();
    await saveResume(compileResume(parseResume(seed)) as RawResume);
    db.resume.title = "Frontend CV";
    db.log.length = 0;
  });

  /** A list's rows without the columns a copy changes. */
  const content = (rows: Row[]) =>
    rows.map((row) => {
      const rest = { ...row };
      for (const key of ["id", "resumeId", "otherFieldId"]) delete rest[key];
      return rest;
    });

  test("the copy has every row, and its custom section points at its own copy of the field", async () => {
    const result = await cloneResume("resume_1");
    expect(result.ok).toBe(true);
    const copyId = (result as { id: string }).id;
    expect(copyId).not.toBe("resume_1");

    const source = db.rowsOf("resume_1");
    const copy = db.rowsOf(copyId);
    for (const list of CHILD_LISTS) {
      expect({ list, rows: content(copy[list]) }).toEqual({ list, rows: content(source[list]) });
    }

    expect(copy.otherFields).toHaveLength(1);
    const field = copy.otherFields[0];
    expect(field.id).not.toBe("field_1");
    expect(copy.sections.filter((s) => s.otherFieldId).map((s) => [s.title, s.otherFieldId])).toEqual([
      ["Volunteering", field.id],
    ]);
    // The original keeps its own field.
    expect(source.sections.filter((s) => s.otherFieldId).map((s) => s.otherFieldId)).toEqual(["field_1"]);
  });

  test("the copy belongs to the same user and is titled as a copy", async () => {
    const result = await cloneResume("resume_1");
    expect(db.created).toEqual([
      expect.objectContaining({ id: (result as { id: string }).id, userId: "user_1", title: "Copy of Frontend CV" }),
    ]);
  });
});
