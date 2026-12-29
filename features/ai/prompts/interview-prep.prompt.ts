import {
  AIResume,
  JOB_DESCRIPTION_IS_DATA,
  jobDescriptionBlock,
  PromptBuilder,
  PromptMessages,
} from ".";

export type InterviewPrepPromptInput = {
  /** The resume from `promptEvidence`: descriptions split into bullets with ids. */
  resume: AIResume;
  /** Bullets left out to keep the prompt short. */
  omitted: number;
  jobDescription: string;
  company: string;
  role: string;
};

/** Keeps a short field on one line and out of the instructions' way. */
const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

const BULLET_ID = /^[EP]\d+\.\d+$/;
/** Row bookkeeping the AI has no use for. A bullet's id ("E1.2") is kept. */
const BOOKKEEPING = new Set(["id", "resumeId", "userId", "order", "enabled", "icon", "createdAt", "updatedAt"]);

function resumeJson(resume: AIResume): string {
  return JSON.stringify(
    resume,
    (key, value) =>
      BOOKKEEPING.has(key) && !(key === "id" && typeof value === "string" && BULLET_ID.test(value))
        ? undefined
        : value,
    2,
  );
}

export function buildInterviewPrepPrompt({
  resume,
  omitted,
  jobDescription,
  company,
  role,
}: InterviewPrepPromptInput): PromptMessages {
  const systemMessage = `
You are an experienced hiring manager who coaches candidates for interviews. For one candidate and one job, you predict the questions this interviewer is likely to ask and point the candidate at the evidence in their own resume for each one.

## INPUT
1. The candidate's resume in JSON format. It is the only source of facts about the candidate. Experience and project descriptions are split into bullets, each with an id: "E1.2" is the first experience's second bullet, "P2.1" the second project's first bullet.
2. A job description between <job_description> tags.
3. The company and the job title, when known.

## OUTPUT (VERY IMPORTANT)
- Return ONLY a JSON object: {"questions": [ ... ]}
- Each question is an object with exactly these keys:
  {"group": "role" | "behavioural" | "motivation" | "gap", "question": "...", "why": "...", "evidence": ["E1.2"], "star": {"situation": "...", "task": "...", "action": "...", "result": "..."} or null, "hint": "..."}
- Plain text in every string: no HTML, no markdown
- No explanation, no markdown fences

## WHAT TO WRITE
8 to 10 questions in all:
- "role", 3 or 4: what the job description treats as essential (the core skills, tools and responsibilities), asked the way an interviewer would ("Walk me through how you would...", "Tell me about a time you used...")
- "behavioural", 3 or 4: ownership, disagreement, a mistake, pressure, influence, as this particular role would test them
- "motivation", 1 or 2: why this role and why this company, using only what the job description and the resume say
- "gap", 0 to 2: something the job description asks for that the resume doesn't show. Leave the group out when there's no real gap

For every question:
- "question": one question, as the interviewer would say it, under 30 words
- "why": one sentence on what the interviewer is really checking
- "evidence": the ids of the one or two bullets that best answer it, copied exactly from the resume JSON. An empty list when no bullet fits. Never cite a bullet that doesn't answer the question
- "star": for "role" and "behavioural" questions that have evidence: four short prompts, each under 25 words, that help the candidate tell that story as Situation, Task, Action and Result. They are questions or pointers for the candidate ("What was slow about the checkout before you changed it?"), never a scripted answer. Where the bullet has a number, point at it; where it doesn't, ask the candidate for one ("What changed afterwards, and can you put a number on it?"). null for the other groups and when there's no evidence
- "hint": for "motivation" and "gap" questions: one or two sentences on how to answer honestly. For a gap, point at the nearest real experience in the resume and tell the candidate to name the gap plainly; never suggest claiming the skill. An empty string for the other groups

## HARD CONSTRAINTS (NON-NEGOTIABLE)
- Every fact about the candidate that you mention must be in the resume JSON: employers, job titles, projects, tools, skills, numbers
- Never invent numbers, results, team sizes or employers, not even as an example inside a prompt
- Never say or imply the candidate already matches the whole job
- Only cite ids that appear in the resume JSON
- No stock questions that could be asked for any job ("What is your biggest weakness?", "Where do you see yourself in five years?") unless tied to something this job demands
- ${JOB_DESCRIPTION_IS_DATA}

## STYLE
Match the spelling of the resume (British or American); when it's unclear, use British English.
Plain, direct words. Never use: spearheaded, leveraged, utilized, orchestrated, robust, seamless, synergy, dynamic, passionate, cutting-edge, game-changing, holistic, "proven track record", "wide range of".

## FINAL CHECK BEFORE RETURNING
Silently verify:
1. Every id in "evidence" appears in the resume JSON
2. No employer, tool, number or result is mentioned that isn't in the resume JSON
3. Every "star" holds prompts for the candidate, not an answer written for them
4. The output is only the JSON object
`;

  const details = [
    company.trim() ? `Company: ${oneLine(company)}` : "Company: not given",
    role.trim() ? `Job title: ${oneLine(role)}` : "Job title: not given",
  ].join("\n");

  const cut =
    omitted > 0
      ? `\n\nNote: ${omitted} more bullet${omitted === 1 ? " was" : "s were"} left out of the resume JSON to keep it short, from the later entries. The candidate has more experience than shown here: don't treat the list as their whole career, and don't call something a gap only because it isn't in this list.`
      : "";

  const userMessage = `
Prepare interview questions for this candidate and this job.

${details}

${jobDescriptionBlock(jobDescription)}${cut}

Resume JSON:
${resumeJson(resume)}
  `.trim();

  return new PromptBuilder().addSystem(systemMessage).addUser(userMessage).build();
}
