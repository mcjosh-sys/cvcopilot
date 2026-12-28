"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import {
  makeResumeForApplication,
  type ApplicationCard,
} from "../actions/applications.actions";
import { resumeTitleFor } from "../application-fields";
import type { ResumeOption } from "./application-dialog";

type Failure = { message: string; upgrade?: boolean };

/**
 * "Make a resume for this job": picks one of the user's resumes to copy for
 * the job, then opens the copy in the editor with the Tailor dialog ready.
 */
export function MakeResumeDialog({
  card,
  resumes,
  onClose,
}: {
  card: ApplicationCard | null;
  resumes: ResumeOption[];
  onClose: () => void;
}) {
  // Kept while the dialog animates closed, so its text doesn't vanish first.
  const [shown, setShown] = useState(card);
  if (card && card !== shown) setShown(card);

  return (
    <Dialog open={card !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {shown && (
          // Keyed, so each job starts with its own choice and no old error.
          <MakeResumeForm key={shown.id} card={shown} resumes={resumes} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function MakeResumeForm({
  card,
  resumes,
  onClose,
}: {
  card: ApplicationCard;
  resumes: ResumeOption[];
  onClose: () => void;
}) {
  const router = useRouter();
  const selectId = useId();
  const linked = card.resume && resumes.some((r) => r.id === card.resume?.id) ? card.resume : null;
  const [sourceId, setSourceId] = useState(linked?.id ?? resumes[0]?.id ?? "");
  const [making, setMaking] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const title = resumeTitleFor(card);

  const make = async () => {
    if (!sourceId || making) return;
    setMaking(true);
    setFailure(null);
    try {
      const result = await makeResumeForApplication(card.id, sourceId);
      if (!result.ok) {
        setFailure({ message: result.error, upgrade: result.upgrade });
        setMaking(false);
        return;
      }
      // Stays busy until the editor takes over.
      router.push(`/editor?id=${result.data.id}&tailor=1`);
    } catch {
      setFailure({ message: "Couldn't make the resume. Check your connection and try again." });
      setMaking(false);
    }
  };

  if (resumes.length === 0) {
    return (
      <>
        <DialogHeader>
          <DialogTitle className="text-xl">Make a resume for this job</DialogTitle>
          <DialogDescription>
            This copies one of your resumes for {card.role} at {card.company}, and you don&apos;t
            have one yet. Make a resume first, then come back to this job.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button asChild>
            <Link href="/dashboard">Go to your resumes</Link>
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-xl">Make a resume for this job</DialogTitle>
        <DialogDescription>
          Copies a resume as &ldquo;{title}&rdquo;
          {card.hasJobDescription ? " with this job's description" : ""} and links it to the job.
          The resume you start from stays as it is.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-2">
        <Label htmlFor={selectId}>Start from</Label>
        <Select value={sourceId} onValueChange={setSourceId} disabled={making}>
          <SelectTrigger id={selectId} className="w-full">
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

      <ul className="space-y-1.5 text-sm text-muted-foreground">
        {linked && (
          <li>
            The copy replaces &ldquo;{linked.title}&rdquo; as this job&apos;s resume. That one stays
            in your resumes.
          </li>
        )}
        {!card.hasJobDescription && (
          <li>
            This job has no description yet, so the copy keeps the one from the resume you start
            from. You can paste the job&apos;s into Tailor.
          </li>
        )}
        <li>
          The editor opens with Tailor ready. Nothing changes until you run it and accept the
          edits.
        </li>
      </ul>

      <div className="flex flex-col gap-3">
        {failure && (
          <p role="alert" className="text-sm text-destructive">
            {failure.message}{" "}
            {failure.upgrade && (
              <Link href="/billing" className="font-medium text-mark underline underline-offset-4">
                See plans
              </Link>
            )}
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" disabled={making} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={making || !sourceId} onClick={make}>
            {making && <Loader2 className="animate-spin" aria-hidden="true" />}
            {making ? "Making the resume…" : "Make resume"}
          </Button>
        </div>
      </div>
    </>
  );
}
