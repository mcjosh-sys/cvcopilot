"use client";

import { DownloadFileButton } from "@/components/download-file-button";
import { UpgradePrompt } from "@/components/upgrade-prompt";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { MAX_JOB_DESCRIPTION_LENGTH } from "@/features/ai/input-limits";
import { useEditorContext } from "@/features/editor/contexts/editor-context";
import { stepsToTemplateResume } from "@/features/editor/helpers/resume-helpers";
import { getTemplateById } from "@/features/editor/resource/templates";
import useUnloadWarning from "@/hooks/use-unload-warning";
import { Download, Loader2, Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import {
  getCoverLetter,
  saveCoverLetter,
  writeCoverLetterDraft,
  type CoverLetterDetails,
} from "../actions/cover-letter.actions";
import {
  COVER_LETTER_TONES,
  MAX_LETTER_FIELD_LENGTH,
  MAX_LETTER_LENGTH,
  TONE_LABELS,
  wordCount,
  type CoverLetterTone,
} from "../letter-fields";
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
 * What the user typed in the AI box, per resume, while the page is open. The
 * view unmounts on every tab switch, and someone sent off to fill in their
 * resume shouldn't come back to an empty job description.
 */
const aiBoxEdits = new Map<string, { jobDescription?: string; tone?: CoverLetterTone }>();

/** The editor's Cover letter view: loads the resume's letter, then edits it. */
export function CoverLetterView() {
  const { currentResumeId } = useEditorContext();
  const [loaded, setLoaded] = useState<{ resumeId: string; details: CoverLetterDetails } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!currentResumeId) return;
    let current = true;
    getCoverLetter(currentResumeId)
      .then((details) => {
        if (current) setLoaded({ resumeId: currentResumeId, details });
      })
      .catch(() => {
        if (current) setFailed(currentResumeId);
      });
    return () => {
      current = false;
    };
  }, [currentResumeId, attempt]);

  if (!currentResumeId) {
    return (
      <Card className="px-6 py-8">
        <p className="text-sm text-muted-foreground">
          Add a few details to the resume first. Once it&apos;s saved, its cover letter lives here.
        </p>
      </Card>
    );
  }

  if (failed === currentResumeId && loaded?.resumeId !== currentResumeId) {
    return (
      <Card className="items-start gap-3 px-6 py-8">
        <p className="text-sm">Couldn&apos;t load the cover letter. Check your connection and try again.</p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setFailed(null);
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </Card>
    );
  }

  if (loaded?.resumeId !== currentResumeId) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading the cover letter">
        <Skeleton className="h-96 w-full" />
        <Skeleton className="aspect-210/297 w-full" />
      </div>
    );
  }

  // Keyed, so another resume starts from its own letter.
  return <LetterEditor key={loaded.resumeId} resumeId={loaded.resumeId} initial={loaded.details} />;
}

function LetterEditor({ resumeId, initial }: { resumeId: string; initial: CoverLetterDetails }) {
  const {
    stepper: { steps },
    editorState: { selectedTemplate, colorHex },
    resumeState: { flush },
    usage: { usageSummary, refresh: refreshUsage },
  } = useEditorContext();
  const ids = { company: useId(), role: useId(), recipient: useId(), job: useId(), body: useId() };

  const [letter, setLetter] = useState<LetterContent>({
    company: initial.company,
    role: initial.role,
    recipient: initial.recipient,
    body: initial.body,
  });
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [jobDescription, setJobDescription] = useState(
    () => aiBoxEdits.get(resumeId)?.jobDescription ?? initial.jobDescription,
  );
  const [tone, setTone] = useState<CoverLetterTone>(() => aiBoxEdits.get(resumeId)?.tone ?? "formal");
  const editAIBox = (edit: { jobDescription?: string; tone?: CoverLetterTone }) => {
    aiBoxEdits.set(resumeId, { ...aiBoxEdits.get(resumeId), ...edit });
    if (edit.jobDescription !== undefined) setJobDescription(edit.jobDescription);
    if (edit.tone) setTone(edit.tone);
  };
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
      const result = await saveCoverLetter(resumeId, snapshot);
      if (result.ok) {
        saved.current = key;
        ok = true;
        setSaveError(null);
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

  // The "Letter replaced" toast. Its Undo belongs to this editor, so it goes
  // when the editor does: an undo from a closed view would be overwritten by
  // the next edit in the reopened one.
  const undoToast = useRef<string | number | null>(null);

  // Leaving the view saves what's left.
  useEffect(() => {
    return () => {
      if (undoToast.current !== null) toast.dismiss(undoToast.current);
      if (timer.current) clearTimeout(timer.current);
      const key = JSON.stringify(latest.current);
      if (key !== saved.current && !saving.current) {
        void saveCoverLetter(resumeId, latest.current).catch(() => {});
      }
    };
  }, [resumeId]);

  const usage = usageSummary.find((u) => u.feature === "COVER_LETTER");
  const left = usage ? Math.max(usage.limit - usage.used, 0) : null;
  const jobTooLong = jobDescription.length > MAX_JOB_DESCRIPTION_LENGTH;
  const hasBody = letter.body.trim() !== "";

  const writeWithAI = async () => {
    if (writing || !jobDescription.trim() || jobTooLong) return;
    if (usage && (usage.hardBlocked || usage.used >= usage.limit)) {
      setUpgradeOpen(true);
      return;
    }
    setWriting(true);
    try {
      // The AI reads the saved resume, so unsaved resume edits go first.
      await flush();
      const result = await writeCoverLetterDraft(resumeId, {
        company: letter.company,
        role: letter.role,
        recipient: letter.recipient,
        jobDescription,
        tone,
      });
      if (result.ok) setDraft(result.data.body);
      else if (result.upgrade) setUpgradeOpen(true);
      else toast.error(result.error);
    } catch {
      toast.error("Couldn't write the letter. Your credit wasn't used; try again.");
    } finally {
      setWriting(false);
      void refreshUsage();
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

  const template = getTemplateById(selectedTemplate);
  const header = stepsToTemplateResume(steps);
  const words = wordCount(letter.body);

  return (
    <div className="space-y-5">
      <Card className="gap-0 py-0">
        <CardHeader className="gap-1 border-b px-4 py-4 sm:px-6 [.border-b]:pb-4">
          <CardTitle className="text-lg leading-tight">Cover letter</CardTitle>
          <CardDescription>
            One letter for this resume, in the same look. Changes save as you type.
          </CardDescription>
          <CardAction className="flex flex-col items-end gap-2">
            <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
              {STATUS_TEXT[status]}
            </p>
            <DownloadFileButton
              file="coverLetter"
              variant="outline"
              size="sm"
              // The PDF prints what's saved: the letter, and the resume's name and contact.
              prepare={async () => {
                await flushLetter();
                return flush();
              }}
              disabled={!hasBody}
            >
              <Download aria-hidden="true" />
              Download letter
            </DownloadFileButton>
          </CardAction>
        </CardHeader>

        <CardContent className="space-y-6 px-4 py-6 sm:px-6">
          {saveError && status === "error" && (
            <p role="alert" className="text-sm text-destructive">
              {saveError}
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor={ids.company}>Company</Label>
              <Input
                id={ids.company}
                value={letter.company}
                maxLength={MAX_LETTER_FIELD_LENGTH}
                onChange={(e) => update({ company: e.target.value })}
                autoComplete="organization"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={ids.role}>Job title</Label>
              <Input
                id={ids.role}
                value={letter.role}
                maxLength={MAX_LETTER_FIELD_LENGTH}
                onChange={(e) => update({ role: e.target.value })}
              />
            </div>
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
              A name, like &ldquo;Ms Adeyemi&rdquo;. Left empty, the letter opens &ldquo;Dear Hiring
              Manager&rdquo;.
            </p>
          </div>

          <section aria-labelledby={`${ids.job}-heading`} className="space-y-3 border-t pt-6">
            <div className="space-y-1">
              <h3 id={`${ids.job}-heading`} className="text-sm font-semibold">
                Write it with AI
              </h3>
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
                {left !== null && (
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {left} of {usage?.limit} AI letters left this month
                  </p>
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

      <section aria-label="Letter preview" className="space-y-2">
        <h3 className="text-sm font-semibold">Preview</h3>
        <LetterPreview template={template} colorHex={colorHex} header={header} letter={letter} />
      </section>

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
