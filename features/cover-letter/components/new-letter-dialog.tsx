"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { MAX_COMPANY_LENGTH, MAX_ROLE_LENGTH } from "@/features/applications/application-fields";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import {
  startCoverLetter,
  type LetterlessJob,
  type ResumeChoice,
} from "../actions/cover-letter.actions";
import { coverLetterHref } from "../letter-links";

/** What the new letter is for: a job already on the board, or one added now. */
type For = "board" | "new";

/**
 * Starts a cover letter. Letters belong to jobs, so it's for a job on the
 * board that has no letter yet, or for a new job, which is added to the board
 * as Saved with the resume chosen here. Either way it opens the letter's page.
 */
export function NewLetterDialog({
  open,
  onOpenChange,
  jobs,
  resumes,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobs: LetterlessJob[];
  resumes: ResumeChoice[];
}) {
  const router = useRouter();
  const ids = { job: useId(), company: useId(), role: useId(), resume: useId(), error: useId() };
  const [letterFor, setLetterFor] = useState<For>(jobs.length > 0 ? "board" : "new");
  const [jobId, setJobId] = useState(jobs[0]?.id ?? "");
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("");
  const [resumeId, setResumeId] = useState(resumes[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = (next: boolean) => {
    if (busy) return;
    if (!next) setError(null);
    onOpenChange(next);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (letterFor === "board") {
      if (!jobId) return;
      setBusy(true);
      router.push(coverLetterHref(jobId));
      return;
    }
    if (!resumeId) return;
    setBusy(true);
    try {
      const result = await startCoverLetter(resumeId, { company, role });
      if (result.ok) {
        router.push(coverLetterHref(result.data.jobId));
        return;
      }
      setError(result.error);
    } catch {
      setError("Couldn't add the job. Check your connection and try again.");
    }
    setBusy(false);
  };

  const canSubmit = letterFor === "board" ? !!jobId : !!resumeId;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent showCloseButton={!busy} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-xl">New cover letter</DialogTitle>
          <DialogDescription>
            Each letter belongs to a job on your board, and takes its look from the job&apos;s resume.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-5" aria-describedby={error ? ids.error : undefined}>
          {jobs.length > 0 && (
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={letterFor}
              onValueChange={(value) => value && setLetterFor(value as For)}
              aria-label="What the letter is for"
              className="w-full"
            >
              <ToggleGroupItem value="board" className="flex-1 px-3">
                A job on your board
              </ToggleGroupItem>
              <ToggleGroupItem value="new" className="flex-1 px-3">
                A new job
              </ToggleGroupItem>
            </ToggleGroup>
          )}

          {letterFor === "board" ? (
            <div className="space-y-2">
              <Label htmlFor={ids.job}>Job</Label>
              <Select value={jobId} onValueChange={setJobId} disabled={busy}>
                <SelectTrigger id={ids.job} className="w-full">
                  <SelectValue placeholder="Choose a job" />
                </SelectTrigger>
                <SelectContent>
                  {jobs.map((job) => (
                    <SelectItem key={job.id} value={job.id}>
                      {job.role} at {job.company}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Jobs that don&apos;t have a letter yet.</p>
            </div>
          ) : resumes.length === 0 ? (
            <p className="text-sm">
              A letter takes its look from a resume, and you don&apos;t have one yet.{" "}
              <Link href="/resumes" className="font-medium text-mark underline-offset-4 hover:underline">
                Make a resume first
              </Link>
              .
            </p>
          ) : (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor={ids.company}>Company</Label>
                  <Input
                    id={ids.company}
                    value={company}
                    maxLength={MAX_COMPANY_LENGTH}
                    onChange={(e) => setCompany(e.target.value)}
                    autoComplete="organization"
                    required
                    disabled={busy}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor={ids.role}>Job title</Label>
                  <Input
                    id={ids.role}
                    value={role}
                    maxLength={MAX_ROLE_LENGTH}
                    onChange={(e) => setRole(e.target.value)}
                    required
                    disabled={busy}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor={ids.resume}>Resume</Label>
                <Select value={resumeId} onValueChange={setResumeId} disabled={busy}>
                  <SelectTrigger id={ids.resume} className="w-full">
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
                <p className="text-xs text-muted-foreground">
                  The job goes on your applications board as Saved, with this resume.
                </p>
              </div>
            </div>
          )}

          {error && (
            <p id={ids.error} role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" disabled={busy} onClick={() => close(false)}>
              Cancel
            </Button>
            {(letterFor === "board" || resumes.length > 0) && (
              <Button type="submit" variant="tape" disabled={busy || !canSubmit}>
                {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
                {letterFor === "board" ? "Open its letter" : "Add the job and start"}
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
