"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getAIUsageSummary } from "@/features/ai/actions/usage.action";
import { cvTextProblem, MAX_CV_FILE_BYTES } from "@/features/ai/input-limits";
import { ResumePreview } from "@/features/editor/components/resume-preview";
import { compileResume, stepsToTemplateResume } from "@/features/editor/helpers/resume-helpers";
import { RESUME_TEMPLATES } from "@/features/editor/resource/templates";
import type { Step } from "@/features/editor/types/editor-resume.type";
import {
  createResume,
  deleteResume,
  saveResume,
  type RawResume,
} from "@/features/resume/actions/resume.actions";
import { useNavigate } from "@/hooks/use-navigate";
import { cn } from "@/lib/utils";
import { Check, FileUp, Loader2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { readImportedCv } from "../actions/import.action";
import { CvFileError, extractCvText } from "../extract-cv-text";
import {
  type ImportedCv,
  importedCvToSteps,
  importedTitle,
  importSummary,
} from "../imported-cv";

type Stage =
  | { kind: "choose"; error?: string }
  | { kind: "reading"; step: "file" | "ai"; fileName: string }
  | { kind: "review"; cv: ImportedCv; steps: Step[]; fileName: string; error?: string }
  | { kind: "saving"; cv: ImportedCv; steps: Step[]; fileName: string };

const PREVIEW_TEMPLATE = RESUME_TEMPLATES.find((t) => t.id === "aurora") ?? RESUME_TEMPLATES[0];
const ACCEPT =
  ".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

type ImportCvDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function ImportCvDialog({ open, onOpenChange }: ImportCvDialogProps) {
  const navigate = useNavigate();
  const inputId = useId();
  const [stage, setStage] = useState<Stage>({ kind: "choose" });
  const [dragging, setDragging] = useState(false);
  const [usage, setUsage] = useState<{ used: number; limit: number } | null>(null);
  const busy = stage.kind === "reading" || stage.kind === "saving";

  // Fresh each time it opens: the count changes with every import.
  useEffect(() => {
    if (!open) return;
    let current = true;
    getAIUsageSummary()
      .then((items) => {
        const item = items.find((i) => i.feature === "IMPORT");
        if (current && item) setUsage({ used: item.used, limit: item.limit });
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [open]);

  const outOfImports = usage !== null && usage.limit !== Infinity && usage.used >= usage.limit;

  const close = (next: boolean) => {
    if (busy) return;
    onOpenChange(next);
    if (!next) setStage({ kind: "choose" });
  };

  const handleFile = async (file: File | undefined) => {
    if (!file || busy) return;
    setStage({ kind: "reading", step: "file", fileName: file.name });
    let text: string;
    try {
      text = await extractCvText(file);
    } catch (error) {
      setStage({
        kind: "choose",
        error: error instanceof CvFileError ? error.message : "We couldn't read this file. Try a PDF export of your CV.",
      });
      return;
    }
    const problem = cvTextProblem(text);
    if (problem) {
      setStage({ kind: "choose", error: problem });
      return;
    }

    setStage({ kind: "reading", step: "ai", fileName: file.name });
    try {
      const result = await readImportedCv(text);
      if (!result.ok) {
        setStage({ kind: "choose", error: result.error });
        return;
      }
      setUsage((u) => (u ? { ...u, used: u.used + 1 } : u));
      setStage({ kind: "review", cv: result.data, steps: importedCvToSteps(result.data), fileName: file.name });
    } catch {
      setStage({
        kind: "choose",
        error: "The AI couldn't read this CV just now. No import was used up; try again in a minute.",
      });
    }
  };

  const handleCreate = async () => {
    if (stage.kind !== "review") return;
    const { cv, steps, fileName } = stage;
    setStage({ kind: "saving", cv, steps, fileName });
    let createdId: string | null = null;
    try {
      const created = await createResume({ title: importedTitle(cv, fileName) });
      if (!created.ok) {
        setStage({ kind: "review", cv, steps, fileName, error: created.error });
        return;
      }
      createdId = created.id;
      // Saved the way the editor saves, so custom sections and their content land together.
      const data = compileResume({
        id: created.id,
        steps,
        metadata: { template: PREVIEW_TEMPLATE.id, colorHex: "default", jobDescription: "", atsScore: null },
      });
      await saveResume({ ...data, id: created.id } as RawResume);
      navigate(`/editor?id=${created.id}`);
      onOpenChange(false);
    } catch {
      // Don't leave an empty resume behind.
      if (createdId) await deleteResume(createdId).catch(() => {});
      setStage({
        kind: "review",
        cv,
        steps,
        fileName,
        error: "Couldn't create the resume. Check your connection and try again.",
      });
    }
  };

  const onDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void handleFile(event.dataTransfer.files?.[0]);
  };

  const reviewing = stage.kind === "review" || stage.kind === "saving";

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        showCloseButton={!busy}
        onInteractOutside={(e) => e.preventDefault()}
        className={cn("flex max-h-[92dvh] flex-col gap-0 p-0", reviewing ? "sm:max-w-3xl" : "sm:max-w-lg")}
      >
        <DialogHeader className="shrink-0 border-b px-6 py-4">
          <DialogTitle className="text-xl">{reviewing ? "Check what we found" : "Import a CV"}</DialogTitle>
          <DialogDescription>
            {reviewing
              ? "Copied from your file without rewriting. Nothing is saved until you create the resume."
              : "Start from the CV you already have. A LinkedIn profile saved as PDF works too."}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {stage.kind === "choose" && (
            <div className="space-y-4">
              <label
                htmlFor={inputId}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                className={cn(
                  "flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors",
                  dragging ? "border-mark bg-mark/5" : "border-border hover:border-mark/60 hover:bg-accent/40",
                  outOfImports && "pointer-events-none opacity-50",
                )}
              >
                <FileUp aria-hidden="true" className="size-6 text-muted-foreground" />
                <span className="font-semibold">Choose a PDF or Word file</span>
                <span className="text-sm text-muted-foreground">
                  or drop it here. Up to {Math.round(MAX_CV_FILE_BYTES / 1024 / 1024)} MB.
                </span>
                <input
                  id={inputId}
                  type="file"
                  accept={ACCEPT}
                  disabled={outOfImports}
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    void handleFile(file);
                  }}
                />
              </label>
              {stage.error && (
                <p role="alert" className="text-sm text-destructive">
                  {stage.error}
                </p>
              )}
              <ul className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
                <li>Your file stays on this device. Only its text is sent to the AI to sort into sections.</li>
                <li>
                  {usage && usage.limit !== Infinity
                    ? outOfImports
                      ? `You've used all ${usage.limit} imports for this month.`
                      : `Uses one of your ${usage.limit} imports this month (${usage.used} used).`
                    : "Uses one CV import."}{" "}
                  If nothing usable comes back, it isn&apos;t counted.
                </li>
              </ul>
            </div>
          )}

          {stage.kind === "reading" && (
            <div role="status" className="flex flex-col items-center gap-3 py-16 text-center">
              <Loader2 aria-hidden="true" className="size-6 animate-spin text-muted-foreground" />
              <div>
                <p className="font-medium">
                  {stage.step === "file" ? "Reading your file" : "Sorting it into sections"}
                </p>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {stage.step === "file" ? stage.fileName : "This can take up to half a minute."}
                </p>
              </div>
            </div>
          )}

          {reviewing && (
            <div className="space-y-4">
              <div className="space-y-2">
                <ul className="flex flex-wrap gap-1.5">
                  {importSummary(stage.cv).map((part) => (
                    <li
                      key={part}
                      className="inline-flex items-center gap-1 rounded-sm bg-muted px-2 py-1 text-xs text-muted-foreground"
                    >
                      <Check aria-hidden="true" className="size-3 text-success" />
                      {part}
                    </li>
                  ))}
                </ul>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  The AI can misread columns, dates or headings. Check the preview, then fix anything in the
                  editor. Levels for skills and languages start at a default; set your own there.
                </p>
              </div>
              <div className="overflow-hidden rounded-md border bg-muted/40 p-3">
                <div className="mx-auto max-w-xl shadow-sm">
                  <ResumePreview template={PREVIEW_TEMPLATE} overrideData={stepsToTemplateResume(stage.steps)} />
                </div>
              </div>
              {stage.kind === "review" && stage.error && (
                <p role="alert" className="text-sm text-destructive">
                  {stage.error}
                </p>
              )}
            </div>
          )}
        </div>

        {reviewing && (
          <DialogFooter className="shrink-0 border-t px-6 py-4">
            <div className="flex w-full flex-col-reverse gap-3 sm:flex-row">
              <Button
                variant="outline"
                className="sm:flex-1"
                disabled={stage.kind === "saving"}
                onClick={() => setStage({ kind: "choose" })}
              >
                Choose another file
              </Button>
              <Button className="sm:flex-1" disabled={stage.kind === "saving"} onClick={handleCreate}>
                {stage.kind === "saving" ? (
                  <>
                    <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                    Creating…
                  </>
                ) : (
                  <>
                    <Check aria-hidden="true" className="size-4" />
                    Create resume
                  </>
                )}
              </Button>
            </div>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
