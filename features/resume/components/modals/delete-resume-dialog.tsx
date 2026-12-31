"use client";

import {
  AlertDialog,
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
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import {
  deleteResume,
  getResumeDeleteInfo,
  type ResumeDeleteInfo,
} from "../../actions/resume.actions";

type Loaded =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "ready"; info: ResumeDeleteInfo };

const jobsPhrase = (count: number) => (count === 1 ? "1 job" : `${count} jobs`);

/**
 * Confirms deleting a resume. Every job needs a resume, so the jobs that use
 * this one move to another first; with no other resume, it can't go yet.
 */
export function DeleteResumeDialog({
  resumeId,
  title,
  open,
  onOpenChange,
  onDeleted,
}: {
  resumeId: string;
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
}) {
  const selectId = useId();
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [moveTo, setMoveTo] = useState("");
  const [notice, setNotice] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getResumeDeleteInfo(resumeId)
      .then((info) => {
        if (cancelled) return;
        setLoaded({ kind: "ready", info });
        // The one edited most recently is the likeliest home for its jobs.
        setMoveTo((current) =>
          info.otherResumes.some((r) => r.id === current)
            ? current
            : (info.otherResumes[0]?.id ?? ""),
        );
      })
      .catch(() => !cancelled && setLoaded({ kind: "failed" }));
    return () => {
      cancelled = true;
    };
  }, [open, resumeId, attempt]);

  const reload = () => {
    setLoaded({ kind: "loading" });
    setAttempt((n) => n + 1);
  };

  const handleOpenChange = (next: boolean) => {
    if (isDeleting) return;
    if (!next) {
      setLoaded({ kind: "loading" });
      setNotice("");
    }
    onOpenChange(next);
  };

  const info = loaded.kind === "ready" ? loaded.info : null;
  const hasJobs = (info?.jobCount ?? 0) > 0;
  const blocked = hasJobs && info?.otherResumes.length === 0;
  const moveToTitle = info?.otherResumes.find((r) => r.id === moveTo)?.title;

  const handleDelete = async () => {
    if (!info || blocked || isDeleting) return;
    setIsDeleting(true);
    setNotice("");
    try {
      const result = await deleteResume(resumeId, hasJobs ? { moveJobsTo: moveTo } : undefined);
      if (result.ok) {
        const moved =
          info.jobCount === 1
            ? `Its job now uses ${moveToTitle}.`
            : `Its ${info.jobCount} jobs now use ${moveToTitle}.`;
        toast.success(hasJobs && moveToTitle ? `Resume deleted. ${moved}` : "Resume deleted");
        setLoaded({ kind: "loading" });
        onOpenChange(false);
        onDeleted();
        return;
      }
      if (result.code === "NOT_FOUND") {
        // Deleted in another tab: the list just needs to catch up.
        toast.success("That resume was already deleted.");
        setLoaded({ kind: "loading" });
        onOpenChange(false);
        onDeleted();
        return;
      }
      // Something changed since the dialog opened: show what it's like now.
      setNotice(
        result.code === "RESUME_IN_USE"
          ? `${jobsPhrase(result.jobCount)} on your board started using this resume since you opened this. Check where ${result.jobCount === 1 ? "it goes" : "they go"}, then delete again.`
          : result.error,
      );
      reload();
    } catch {
      setNotice("Couldn't delete the resume. Check your connection and try again.");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {blocked ? `${title} can't be deleted yet` : `Delete ${title}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {loaded.kind === "loading" && "Checking which jobs use this resume…"}
            {loaded.kind === "failed" &&
              "Couldn't check which jobs use this resume. Check your connection and try again."}
            {info && !hasJobs && "It comes off your resumes, with its photo. You can't undo this."}
            {info && blocked &&
              `${jobsPhrase(info.jobCount)} on your board ${info.jobCount === 1 ? "uses" : "use"} it, and every job needs a resume. Make another resume first, or delete ${info.jobCount === 1 ? "that job" : "those jobs"} from Applications.`}
            {info && hasJobs && !blocked &&
              `${jobsPhrase(info.jobCount)} on your board ${info.jobCount === 1 ? "uses" : "use"} it. Every job needs a resume, so choose the one ${info.jobCount === 1 ? "it moves" : "they move"} to.`}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {info && hasJobs && !blocked && (
          <div className="space-y-2">
            <Label htmlFor={selectId}>Move {info.jobCount === 1 ? "it" : "them"} to</Label>
            <Select value={moveTo || undefined} onValueChange={setMoveTo} disabled={isDeleting}>
              <SelectTrigger id={selectId} className="w-full">
                <SelectValue placeholder="Choose a resume" />
              </SelectTrigger>
              <SelectContent>
                {info.otherResumes.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground">
              Their cover letters will use that resume&apos;s design and header, and their match
              scores will be measured against it.
            </p>
          </div>
        )}

        {notice && (
          <p role="alert" className="text-sm text-destructive">
            {notice}
          </p>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeleting}>Keep it</AlertDialogCancel>
          {loaded.kind === "failed" && (
            <Button variant="outline" onClick={reload}>
              Try again
            </Button>
          )}
          {blocked ? (
            <Button asChild>
              <Link href="/applications">Go to Applications</Link>
            </Button>
          ) : (
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={!info || isDeleting || (hasJobs && !moveTo)}
            >
              {isDeleting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {isDeleting ? "Deleting…" : hasJobs ? "Move and delete" : "Delete resume"}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
