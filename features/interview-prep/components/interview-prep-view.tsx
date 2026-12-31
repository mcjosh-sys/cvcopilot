"use client";

import { usePlanChanged } from "@/hooks/use-plan-changed";
import { UpgradePrompt } from "@/components/upgrade-prompt";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getAIUsageSummary } from "@/features/ai/actions/usage.action";
import { useFromNow } from "@/hooks/use-from-now";
import type { UsageSummaryItem } from "@/lib/subscription";
import { cn } from "@/lib/utils";
import { ArrowLeft, Loader2, RefreshCw, Sparkles } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { toast } from "sonner";
import {
  writeInterviewPrep,
  type InterviewPrepDetails,
  type PrepDetails,
} from "../actions/interview-prep.actions";
import { usePrepAnswers } from "../hooks/use-prep-answers";
import { PREP_GROUPS, PREP_GROUP_LABELS, type PrepGroup } from "../prep-fields";
import { QuestionCard } from "./question-card";

const GROUP_HINTS: Record<PrepGroup, string> = {
  role: "What the job description treats as essential.",
  behavioural: "How you've handled real situations. Answer from the bullets quoted.",
  motivation: "Why this role, and why this company.",
  gap: "What the job asks for that your resume doesn't show. Be straight about these.",
};

type ResumeOption = InterviewPrepDetails["resumes"][number];

/** The resume to write from at first: the one used last, else the job's, else the newest. */
function firstResume({ prep, job, resumes }: InterviewPrepDetails): string {
  const live = (id: string | null | undefined) => (id && resumes.some((r) => r.id === id) ? id : null);
  return live(prep?.resume?.id) ?? live(job.resumeId) ?? resumes[0]?.id ?? "";
}

function ResumePicker({
  resumes,
  value,
  onChange,
  disabled,
  className,
}: {
  resumes: ResumeOption[];
  value: string;
  onChange: (id: string) => void;
  disabled: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("min-w-0 space-y-2", className)}>
      <Label htmlFor={id}>Answer from</Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Choose a resume" />
        </SelectTrigger>
        <SelectContent>
          {resumes.map((resume) => (
            <SelectItem key={resume.id} value={resume.id}>
              {resume.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function CreditsLine({ usage }: { usage: UsageSummaryItem | null }) {
  if (!usage) return null;
  if (usage.hardBlocked) return <p className="text-xs text-muted-foreground">Interview prep is part of Pro.</p>;
  const left = Math.max(usage.limit - usage.used, 0);
  return (
    <p className="text-xs tabular-nums text-muted-foreground">
      {left} of {usage.limit} left this month
    </p>
  );
}

const WRITING_NOTE = "Reading the job and your resume. This can take up to a minute.";

/** The interview prep page for one job: start a set of questions, or work through one. */
export function InterviewPrepView({
  details,
  usage: initialUsage,
}: {
  details: InterviewPrepDetails;
  usage: UsageSummaryItem | null;
}) {
  const { job, resumes } = details;
  const [prep, setPrep] = useState(details.prep);
  const [usage, setUsage] = useState(initialUsage);
  // A trial started from the upgrade prompt brings Pro's credits without a reload.
  usePlanChanged(() => {
    getAIUsageSummary()
      .then((items) => setUsage(items.find((item) => item.feature === "INTERVIEW_PREP") ?? null))
      .catch(() => {});
  });
  const [resumeId, setResumeId] = useState(() => firstResume(details));
  const [writing, setWriting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const outOfCredits = !!usage && (usage.hardBlocked || usage.used >= usage.limit);
  const left = usage && !usage.hardBlocked ? Math.max(usage.limit - usage.used, 0) : null;

  const write = async () => {
    if (writing || !resumeId) return;
    if (outOfCredits) {
      setUpgradeOpen(true);
      return;
    }
    setWriting(true);
    try {
      const result = await writeInterviewPrep(job.id, { resumeId });
      if (result.ok) {
        const replacing = prep !== null;
        setPrep(result.data);
        // Count the credit straight away; the refresh below confirms it.
        setUsage((current) => (current ? { ...current, used: current.used + 1 } : current));
        if (replacing) toast.success("New questions written");
      } else if (result.upgrade) {
        setUpgradeOpen(true);
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Couldn't write the questions. Your credit wasn't used; try again.");
    } finally {
      setWriting(false);
      getAIUsageSummary()
        .then((items) => setUsage(items.find((item) => item.feature === "INTERVIEW_PREP") ?? null))
        .catch(() => {});
    }
  };

  // Before anything is written, a job without a description or a user
  // without a resume gets the step that unblocks them instead.
  const canWrite = job.hasJobDescription && resumes.length > 0;

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <Link
          href="/applications"
          className="inline-flex items-center gap-1.5 rounded-sm text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Applications
        </Link>
        <header className="space-y-2">
          <h1 className="font-display text-3xl font-bold leading-tight sm:text-4xl [font-variation-settings:'opsz'_48]">
            Interview prep
          </h1>
          <p className="text-muted-foreground">
            <span className="font-medium text-foreground">{job.role}</span> at {job.company}
          </p>
        </header>
      </div>

      {prep ? (
        <PrepBoard
          // A new set starts with its own answers.
          key={new Date(prep.writtenAt).getTime()}
          jobId={job.id}
          prep={prep}
          writing={writing}
          controls={
            <div className="space-y-3">
              {resumes.length > 0 && (
                <ResumePicker resumes={resumes} value={resumeId} onChange={setResumeId} disabled={writing} />
              )}
              <Button
                variant="outline"
                className="w-full"
                onClick={() => (outOfCredits ? setUpgradeOpen(true) : setConfirmOpen(true))}
                disabled={writing || !resumeId || !job.hasJobDescription}
              >
                {writing ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
                {writing ? "Writing…" : "Write new questions"}
              </Button>
              {!job.hasJobDescription && (
                <p className="text-xs text-muted-foreground">
                  The job no longer has a description.{" "}
                  <Link href={`/applications?job=${job.id}`} className="font-medium text-mark underline-offset-4 hover:underline">
                    Add it
                  </Link>{" "}
                  to write new questions.
                </p>
              )}
              <CreditsLine usage={usage} />
              {writing && (
                <p role="status" className="text-sm text-muted-foreground">
                  {WRITING_NOTE}
                </p>
              )}
            </div>
          }
        />
      ) : (
        <section
          aria-labelledby="prep-start-heading"
          className="max-w-3xl space-y-6 rounded-lg border border-dashed border-mark/35 px-5 py-8 sm:px-10 sm:py-10"
        >
          <div className="space-y-2">
            <h2 id="prep-start-heading" className="text-lg font-semibold">
              Practise for this interview with what you&apos;ve actually done
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              The copilot reads the job description and one of your resumes, then writes 8 to 10
              questions this interviewer is likely to ask. Each one shows the bullets from your
              resume that answer it, word for word, with prompts to tell that story. Where the job
              asks for something your resume doesn&apos;t show, you get a question to prepare for
              that honestly.
            </p>
          </div>

          {!job.hasJobDescription ? (
            <div className="space-y-3">
              <p className="text-sm">This job has no description yet, and the questions are written from it.</p>
              <Button variant="tape" asChild>
                <Link href={`/applications?job=${job.id}`}>Add the job description</Link>
              </Button>
            </div>
          ) : resumes.length === 0 ? (
            <div className="space-y-3">
              <p className="text-sm">You need a resume to answer from.</p>
              <Button variant="tape" asChild>
                <Link href="/dashboard">Go to your resumes</Link>
              </Button>
            </div>
          ) : null}

          {canWrite && (
            <div className="space-y-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <ResumePicker
                  resumes={resumes}
                  value={resumeId}
                  onChange={setResumeId}
                  disabled={writing}
                  className="sm:w-80"
                />
                <Button variant="tape" onClick={write} disabled={writing || !resumeId} className="sm:shrink-0">
                  {writing ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
                  {writing ? "Writing questions…" : "Write my questions"}
                </Button>
              </div>
              {writing ? (
                <p role="status" className="text-sm text-muted-foreground">
                  {WRITING_NOTE}
                </p>
              ) : (
                <CreditsLine usage={usage} />
              )}
            </div>
          )}
        </section>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Write new questions?</AlertDialogTitle>
            <AlertDialogDescription>
              This uses one AI credit{left !== null ? ` (${left} left this month)` : ""} and replaces
              these questions. Your answers to them are deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep these</AlertDialogCancel>
            <AlertDialogAction onClick={() => void write()}>Write new questions</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <UpgradePrompt
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        feature="Interview prep"
        usage={usage && !usage.hardBlocked ? { used: usage.used, limit: usage.limit } : undefined}
      />
    </div>
  );
}

/** A written set: progress and controls beside the questions, grouped. */
function PrepBoard({
  jobId,
  prep,
  writing,
  controls,
}: {
  jobId: string;
  prep: PrepDetails;
  writing: boolean;
  controls: React.ReactNode;
}) {
  const { answers, status, errors, update } = usePrepAnswers(jobId, prep.answers);
  const writtenAgo = useFromNow(prep.writtenAt);
  const groups = PREP_GROUPS.map((group) => ({
    group,
    questions: prep.questions.filter((q) => q.group === group),
  })).filter((g) => g.questions.length > 0);
  const answered = prep.questions.filter((q) => answers[q.id]?.trim()).length;

  return (
    <div className="grid gap-8 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-12">
      <aside className="space-y-6 lg:sticky lg:top-24 lg:self-start">
        <div className="space-y-1">
          <p className="text-sm font-semibold tabular-nums">
            {answered} of {prep.questions.length} answered
          </p>
          <p className="text-sm text-muted-foreground">
            Written{writtenAgo ? ` ${writtenAgo}` : ""} from{" "}
            {prep.resume ? (
              <Link href={`/editor?id=${prep.resume.id}`} className="text-mark underline-offset-4 hover:underline">
                {prep.resume.title}
              </Link>
            ) : (
              "a resume you've since deleted"
            )}
            .
          </p>
        </div>
        <nav aria-label="Question groups" className="hidden lg:block">
          <ul className="space-y-0.5">
            {groups.map(({ group, questions }) => (
              <li key={group}>
                <a
                  href={`#prep-${group}`}
                  className="flex items-baseline justify-between gap-3 rounded-sm py-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                >
                  {PREP_GROUP_LABELS[group]}
                  <span className="tabular-nums">{questions.length}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="border-t pt-6">{controls}</div>
      </aside>

      <div
        className={cn("max-w-3xl space-y-12 transition-opacity", writing && "opacity-60")}
        // Answers typed now would be wiped by the new set.
        inert={writing}
        aria-busy={writing}
      >
        {groups.map(({ group, questions }) => (
          <section key={group} id={`prep-${group}`} aria-labelledby={`prep-${group}-heading`} className="scroll-mt-24 space-y-4">
            <div className="space-y-1 border-b pb-3">
              <h2 id={`prep-${group}-heading`} className="flex items-baseline gap-2 text-lg font-semibold">
                {PREP_GROUP_LABELS[group]}
                <span className="text-sm font-normal tabular-nums text-muted-foreground">{questions.length}</span>
              </h2>
              <p className="text-sm text-muted-foreground">{GROUP_HINTS[group]}</p>
            </div>
            {questions.map((question) => (
              <QuestionCard
                key={question.id}
                question={question}
                value={answers[question.id] ?? ""}
                status={status[question.id]}
                error={errors[question.id]}
                onChange={(text) => update(question.id, text)}
              />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
