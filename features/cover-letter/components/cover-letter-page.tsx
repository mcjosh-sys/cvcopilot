"use client";

import { usePlanChanged } from "@/hooks/use-plan-changed";
import { DownloadFileButton } from "@/components/download-file-button";
import { UpgradePrompt } from "@/components/upgrade-prompt";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { getAIUsageSummary } from "@/features/ai/actions/usage.action";
import { MAX_JOB_DESCRIPTION_LENGTH } from "@/features/ai/input-limits";
import { MAX_COMPANY_LENGTH, MAX_ROLE_LENGTH } from "@/features/applications/application-fields";
import { getTemplateById } from "@/features/editor/resource/templates";
import useUnloadWarning from "@/hooks/use-unload-warning";
import type { UsageSummaryItem } from "@/lib/subscription";
import { cn } from "@/lib/utils";
import { ArrowLeft, Download, Loader2, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  saveCoverLetter,
  setLetterResume,
  writeCoverLetterDraft,
  type CoverLetterDetails,
  type ResumeChoice,
} from "../actions/cover-letter.actions";
import {
  COVER_LETTER_TONES,
  MAX_LETTER_FIELD_LENGTH,
  MAX_LETTER_LENGTH,
  TONE_LABELS,
  wordCount,
  type CoverLetterTone,
} from "../letter-fields";
import type { LetterResume } from "../letter-resume";
import type { LetterContent } from "./letter-document";
import { LetterPreview } from "./letter-preview";
import { LetterReviewDialog } from "./letter-review-dialog";

/** Letter edits are saved this long after the last keystroke. */
const SAVE_DELAY_MS = 1_000;

type SaveStatus = "saved" | "unsaved" | "saving" | "error";

const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: "Saved",
  unsaved: "Unsaved changes",
  saving: "Saving…",
  error: "Not saved",
};

/**
 * What the user typed in the AI box, per job, while the app is open. Someone
 * sent off to fill in their resume shouldn't come back to an empty job
 * description.
 */
const aiBoxEdits = new Map<string, { jobDescription?: string; tone?: CoverLetterTone }>();

/** Phones show the form or the preview; desktops show both side by side. */
type Pane = "write" | "preview";

/**
 * A job's cover letter: the form, and the letter on an A4 page in the look
 * of the job's resume. A job whose resume is gone asks for one first.
 */
export function CoverLetterPageView({
  details,
  usage,
}: {
  details: CoverLetterDetails;
  usage: UsageSummaryItem | null;
}) {
  const [look, setLook] = useState(details.resume);
  // The page title follows what's saved, not every keystroke.
  const [title, setTitle] = useState({ company: details.company, role: details.role });

  if (!look) {
    return (
      <div className="space-y-8">
        <PageHeader {...title} />
        <ChooseResume jobId={details.jobId} resumes={details.resumes} onChosen={setLook} />
      </div>
    );
  }

  return (
    <LetterEditor
      details={details}
      look={look}
      onLookChange={setLook}
      title={title}
      onSaved={setTitle}
      initialUsage={usage}
    />
  );
}

function PageHeader({ company, role, actions }: { company: string; role: string; actions?: ReactNode }) {
  return (
    <div className="space-y-4">
      <Link
        href="/applications"
        className="inline-flex items-center gap-1.5 rounded-sm text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Applications
      </Link>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <header className="min-w-0 space-y-2">
          <h1 className="font-display text-3xl font-bold leading-tight sm:text-4xl [font-variation-settings:'opsz'_48]">
            Cover letter
          </h1>
          <p className="break-words text-muted-foreground">
            <span className="font-medium text-foreground">{role}</span> at {company}
          </p>
        </header>
        {actions && <div className="flex shrink-0 items-center gap-3">{actions}</div>}
      </div>
    </div>
  );
}

/** For a job whose resume was deleted, or that never had one. */
function ChooseResume({
  jobId,
  resumes,
  onChosen,
}: {
  jobId: string;
  resumes: ResumeChoice[];
  onChosen: (look: LetterResume) => void;
}) {
  const id = useId();
  const [resumeId, setResumeId] = useState(resumes[0]?.id ?? "");
  const [saving, setSaving] = useState(false);

  const choose = async () => {
    if (!resumeId || saving) return;
    setSaving(true);
    try {
      const result = await setLetterResume(jobId, resumeId);
      if (result.ok) {
        onChosen(result.data);
        return;
      }
      toast.error(result.error);
    } catch {
      toast.error("Couldn't set the resume. Check your connection and try again.");
    }
    setSaving(false);
  };

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="max-w-2xl space-y-5 rounded-lg border border-dashed border-mark/35 px-5 py-8 sm:px-10 sm:py-10"
    >
      <div className="space-y-2">
        <h2 id={`${id}-heading`} className="text-lg font-semibold">
          Choose the resume for this job
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          The letter uses its design, name and contact details, and the copilot writes from it. It
          becomes this job&apos;s resume on your board too.
        </p>
      </div>
      {resumes.length > 0 ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1 space-y-2">
            <Label htmlFor={id}>Resume</Label>
            <Select value={resumeId} onValueChange={setResumeId} disabled={saving}>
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
          <Button variant="tape" onClick={choose} disabled={!resumeId || saving}>
            {saving && <Loader2 className="animate-spin" aria-hidden="true" />}
            Use this resume
          </Button>
        </div>
      ) : (
        <p className="text-sm">
          You don&apos;t have a resume yet.{" "}
          <Link href="/resumes" className="font-medium text-mark underline-offset-4 hover:underline">
            Make one first
          </Link>
          , then come back to write the letter.
        </p>
      )}
    </section>
  );
}

function LetterEditor({
  details,
  look,
  onLookChange,
  title,
  onSaved,
  initialUsage,
}: {
  details: CoverLetterDetails;
  look: LetterResume;
  onLookChange: (look: LetterResume) => void;
  title: { company: string; role: string };
  onSaved: (title: { company: string; role: string }) => void;
  initialUsage: UsageSummaryItem | null;
}) {
  const { jobId } = details;
  const ids = {
    resume: useId(),
    company: useId(),
    role: useId(),
    recipient: useId(),
    job: useId(),
    body: useId(),
  };

  const [pane, setPane] = useState<Pane>("write");
  const [letter, setLetter] = useState<LetterContent>({
    company: details.company,
    role: details.role,
    recipient: details.recipient,
    body: details.body,
  });
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [changingResume, setChangingResume] = useState(false);
  const [jobDescription, setJobDescription] = useState(
    () => aiBoxEdits.get(jobId)?.jobDescription ?? details.jobDescription,
  );
  const [tone, setTone] = useState<CoverLetterTone>(() => aiBoxEdits.get(jobId)?.tone ?? "formal");
  const editAIBox = (edit: { jobDescription?: string; tone?: CoverLetterTone }) => {
    aiBoxEdits.set(jobId, { ...aiBoxEdits.get(jobId), ...edit });
    if (edit.jobDescription !== undefined) setJobDescription(edit.jobDescription);
    if (edit.tone) setTone(edit.tone);
  };
  const [usage, setUsage] = useState(initialUsage);
  // A trial started from the upgrade prompt brings Pro's credits without a reload.
  usePlanChanged(() => {
    getAIUsageSummary()
      .then((items) => setUsage(items.find((item) => item.feature === "COVER_LETTER") ?? null))
      .catch(() => {});
  });
  const [writing, setWriting] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  // What was last saved, the newest edit, and whether a save is running.
  // Kept in refs: the timer and the save's callback read them after renders.
  const saved = useRef(JSON.stringify(letter));
  const latest = useRef(letter);
  const saving = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A failed save leaves the edits only in this tab, so closing it warns too.
  useUnloadWarning(status !== "saved");

  const save = async () => {
    if (saving.current) return;
    const snapshot = latest.current;
    const key = JSON.stringify(snapshot);
    if (key === saved.current) {
      setStatus("saved");
      return;
    }
    saving.current = true;
    setStatus("saving");
    let ok = false;
    try {
      const result = await saveCoverLetter(jobId, snapshot);
      if (result.ok) {
        saved.current = key;
        ok = true;
        setSaveError(null);
        onSaved({ company: snapshot.company.trim(), role: snapshot.role.trim() });
      } else {
        setSaveError(result.error);
      }
    } catch {
      setSaveError("Couldn't save the letter. Check your connection; it will try again as you type.");
    } finally {
      saving.current = false;
    }
    if (!ok) {
      setStatus("error");
      return;
    }
    // Edits made while this save ran go in the next one.
    if (JSON.stringify(latest.current) !== saved.current) void save();
    else setStatus("saved");
  };

  const update = (patch: Partial<LetterContent>) => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setLetter(next);
    setStatus("unsaved");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), SAVE_DELAY_MS);
  };

  // Saves every edit now, for the PDF. Throws if the letter can't be saved.
  const flushLetter = async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    // A save can start another for edits made while it ran, so check again.
    for (let attempt = 0; attempt < 3; attempt++) {
      while (saving.current) await new Promise((resolve) => setTimeout(resolve, 100));
      if (JSON.stringify(latest.current) === saved.current) return;
      await save();
    }
    throw new Error("The letter isn't saved");
  };

  // The "Letter replaced" toast. Its Undo belongs to this page, so it goes
  // when the page does: an undo from a page that's gone would be overwritten
  // by the next edit when it's opened again.
  const undoToast = useRef<string | number | null>(null);

  // Leaving the page saves what's left.
  useEffect(() => {
    return () => {
      if (undoToast.current !== null) toast.dismiss(undoToast.current);
      if (timer.current) clearTimeout(timer.current);
      const key = JSON.stringify(latest.current);
      if (key !== saved.current && !saving.current) {
        void saveCoverLetter(jobId, latest.current).catch(() => {});
      }
    };
  }, [jobId]);

  const changeResume = async (resumeId: string) => {
    if (resumeId === look.id || changingResume) return;
    setChangingResume(true);
    try {
      const result = await setLetterResume(jobId, resumeId);
      if (result.ok) onLookChange(result.data);
      else toast.error(result.error);
    } catch {
      toast.error("Couldn't change the resume. Check your connection and try again.");
    } finally {
      setChangingResume(false);
    }
  };

  const outOfCredits = !!usage && (usage.hardBlocked || usage.used >= usage.limit);
  const left = usage && !usage.hardBlocked ? Math.max(usage.limit - usage.used, 0) : null;
  const jobTooLong = jobDescription.length > MAX_JOB_DESCRIPTION_LENGTH;
  const hasBody = letter.body.trim() !== "";

  const writeWithAI = async () => {
    if (writing || !jobDescription.trim() || jobTooLong) return;
    if (outOfCredits) {
      setUpgradeOpen(true);
      return;
    }
    setWriting(true);
    try {
      const result = await writeCoverLetterDraft(jobId, {
        company: letter.company,
        role: letter.role,
        recipient: letter.recipient,
        jobDescription,
        tone,
      });
      if (result.ok) {
        setDraft(result.data.body);
        // The credit is used once a draft comes back; the refresh below confirms it.
        setUsage((current) => (current ? { ...current, used: current.used + 1 } : current));
      } else if (result.upgrade) setUpgradeOpen(true);
      else toast.error(result.error);
    } catch {
      toast.error("Couldn't write the letter. Your credit wasn't used; try again.");
    } finally {
      setWriting(false);
      getAIUsageSummary()
        .then((items) => setUsage(items.find((item) => item.feature === "COVER_LETTER") ?? null))
        .catch(() => {});
    }
  };

  const keepDraft = (body: string) => {
    const previous = latest.current.body;
    setDraft(null);
    update({ body });
    if (previous.trim()) {
      // Only the newest replacement can be undone.
      if (undoToast.current !== null) toast.dismiss(undoToast.current);
      undoToast.current = toast.success("Letter replaced", {
        action: { label: "Undo", onClick: () => update({ body: previous }) },
      });
    }
  };

  const words = wordCount(letter.body);

  return (
    <div className="space-y-6">
      <PageHeader
        {...title}
        actions={
          <>
            <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
              {STATUS_TEXT[status]}
            </p>
            <DownloadFileButton
              file="coverLetter"
              variant="outline"
              // The PDF prints what's saved, so every edit is saved first.
              prepare={async () => {
                await flushLetter();
                return jobId;
              }}
              disabled={!hasBody}
            >
              <Download aria-hidden="true" />
              Download letter
            </DownloadFileButton>
          </>
        }
      />

      <div
        role="group"
        aria-label="Letter view"
        className="inline-flex gap-0.5 rounded-md border bg-muted p-0.5 lg:hidden"
      >
        {(["write", "preview"] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={pane === value}
            onClick={() => setPane(value)}
            className={cn(
              "rounded-sm px-4 py-1.5 text-sm transition-colors",
              pane === value
                ? "bg-card font-bold text-foreground ring-1 ring-border"
                : "font-medium text-muted-foreground hover:text-foreground",
            )}
          >
            {value === "write" ? "Write" : "Preview"}
          </button>
        ))}
      </div>

      <div className="grid items-start gap-8 lg:grid-cols-2">
        <Card className={cn("gap-0 py-0", pane !== "write" && "max-lg:hidden")}>
          <CardContent className="space-y-6 px-4 py-6 sm:px-6">
            {saveError && status === "error" && (
              <p role="alert" className="text-sm text-destructive">
                {saveError}
              </p>
            )}

            <div className="space-y-2">
              <Label htmlFor={ids.resume}>Resume</Label>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Select value={look.id} onValueChange={changeResume} disabled={changingResume}>
                  <SelectTrigger id={ids.resume} className="w-full sm:min-w-0 sm:flex-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {details.resumes.map((resume) => (
                      <SelectItem key={resume.id} value={resume.id}>
                        {resume.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button asChild variant="ghost" size="sm" className="self-start sm:self-auto">
                  <Link href={`/editor?id=${look.id}`}>Edit resume</Link>
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                The letter uses its design, name and contact details, and the copilot writes from
                it. It&apos;s this job&apos;s resume on your board too.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor={ids.company}>Company</Label>
                <Input
                  id={ids.company}
                  value={letter.company}
                  maxLength={MAX_COMPANY_LENGTH}
                  onChange={(e) => update({ company: e.target.value })}
                  autoComplete="organization"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor={ids.role}>Job title</Label>
                <Input
                  id={ids.role}
                  value={letter.role}
                  maxLength={MAX_ROLE_LENGTH}
                  onChange={(e) => update({ role: e.target.value })}
                />
              </div>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                These are the job&apos;s, so changing them here changes them on your board too.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor={ids.recipient}>
                Addressed to <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id={ids.recipient}
                value={letter.recipient}
                maxLength={MAX_LETTER_FIELD_LENGTH}
                placeholder="Hiring Manager"
                aria-describedby={`${ids.recipient}-hint`}
                onChange={(e) => update({ recipient: e.target.value })}
              />
              <p id={`${ids.recipient}-hint`} className="text-xs text-muted-foreground">
                A name, like &ldquo;Ms Adeyemi&rdquo;. Left empty, the letter opens &ldquo;Dear
                Hiring Manager&rdquo;.
              </p>
            </div>

            <section aria-labelledby={`${ids.job}-heading`} className="space-y-3 border-t pt-6">
              <div className="space-y-1">
                <h2 id={`${ids.job}-heading`} className="text-sm font-semibold">
                  Write it with AI
                </h2>
                <p className="text-sm text-muted-foreground">
                  The copilot writes from your saved resume and this job description, and uses only
                  what the resume says. You read the draft before it replaces anything.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor={ids.job}>Job description</Label>
                <Textarea
                  id={ids.job}
                  value={jobDescription}
                  onChange={(e) => editAIBox({ jobDescription: e.target.value })}
                  placeholder="Paste the job description"
                  className="min-h-28"
                />
                {jobTooLong && (
                  <p className="text-xs text-destructive">
                    This job description is too long. Keep it under{" "}
                    {MAX_JOB_DESCRIPTION_LENGTH.toLocaleString("en")} characters.
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  value={tone}
                  onValueChange={(value) => value && editAIBox({ tone: value as CoverLetterTone })}
                  aria-label="Tone"
                >
                  {COVER_LETTER_TONES.map((t) => (
                    <ToggleGroupItem key={t} value={t} className="px-3">
                      {TONE_LABELS[t]}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                <div className="flex flex-col items-start gap-1.5 sm:items-end">
                  <Button
                    type="button"
                    onClick={writeWithAI}
                    disabled={writing || !jobDescription.trim() || jobTooLong}
                  >
                    {writing ? (
                      <Loader2 className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles aria-hidden="true" />
                    )}
                    {writing ? "Writing…" : hasBody ? "Rewrite with AI" : "Write with AI"}
                  </Button>
                  {usage?.hardBlocked ? (
                    <p className="text-xs text-muted-foreground">AI cover letters are part of Pro.</p>
                  ) : (
                    left !== null && (
                      <p className="text-xs tabular-nums text-muted-foreground">
                        {left} of {usage?.limit} AI letters left this month
                      </p>
                    )
                  )}
                </div>
              </div>
            </section>

            <section className="space-y-2 border-t pt-6">
              <Label htmlFor={ids.body}>Letter</Label>
              <Textarea
                id={ids.body}
                value={letter.body}
                maxLength={MAX_LETTER_LENGTH}
                onChange={(e) => update({ body: e.target.value })}
                placeholder="Write your letter here, or have the copilot draft it. Leave a blank line between paragraphs."
                aria-describedby={`${ids.body}-count`}
                className="min-h-72 leading-relaxed"
              />
              <p id={`${ids.body}-count`} className="text-xs tabular-nums text-muted-foreground">
                {words} {words === 1 ? "word" : "words"}. Most strong letters run 250 to 350.
              </p>
            </section>
          </CardContent>
        </Card>

        <section
          aria-label="Letter preview"
          className={cn("min-w-0 lg:sticky lg:top-24", pane !== "preview" && "max-lg:hidden")}
        >
          <LetterPreview
            template={getTemplateById(look.template)}
            colorHex={look.colorHex}
            header={look.header}
            letter={letter}
          />
        </section>
      </div>

      <LetterReviewDialog
        draft={draft}
        replacing={hasBody}
        onKeep={keepDraft}
        onDiscard={() => setDraft(null)}
      />
      <UpgradePrompt
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        feature="Cover letters"
        usage={usage && !usage.hardBlocked ? { used: usage.used, limit: usage.limit } : undefined}
      />
    </div>
  );
}
