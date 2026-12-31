"use client";

import { TapeMeasure } from "@/components/tape-measure";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { coverLetterHref } from "@/features/cover-letter/letter-links";
import { useFromNow } from "@/hooks/use-from-now";
import { cn } from "@/lib/utils";
import {
  CalendarClock,
  ExternalLink,
  FilePlus2,
  FileText,
  Mail,
  MessagesSquare,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import type { ApplicationCard as ApplicationCardData } from "../actions/applications.actions";
import { OPEN_STATUSES, type ApplicationStatus } from "../application-fields";
import { deadlineLabel, type DeadlineTone } from "../deadline";
import { StatusSelect } from "./status-select";

const TONE_CLASS: Record<DeadlineTone, string> = {
  passed: "text-muted-foreground",
  today: "font-semibold text-mark",
  soon: "font-semibold text-mark",
  later: "text-foreground",
};

function Deadline({ deadline, today }: { deadline: string; today: string | null }) {
  // The label needs the viewer's date, which the server doesn't know.
  if (!today) return <p className="h-5" aria-hidden="true" />;
  const { text, tone } = deadlineLabel(deadline, today);
  return (
    <p className={cn("flex items-center gap-1.5 text-sm", TONE_CLASS[tone])}>
      <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
      {text}
    </p>
  );
}

export function ApplicationCard({
  card,
  today,
  onEdit,
  onStatusChange,
  onMakeResume,
  onDelete,
}: {
  card: ApplicationCardData;
  today: string | null;
  onEdit: (id: string) => void;
  onStatusChange: (id: string, status: ApplicationStatus) => void;
  onMakeResume: (card: ApplicationCardData) => void;
  onDelete: (card: ApplicationCardData) => void;
}) {
  const appliedAgo = useFromNow(card.appliedAt);
  const open = OPEN_STATUSES.includes(card.status);
  const showDeadline = !!card.deadline && open;
  // Moved back to Saved, it keeps the date but isn't shown as applied.
  const showApplied = !!appliedAgo && card.status !== "SAVED";
  const name = `${card.role} at ${card.company}`;

  return (
    <Card className="w-full gap-3 p-4 transition-colors hover:border-mark/40">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <h3 className="text-base font-semibold leading-snug">
            <button
              type="button"
              onClick={() => onEdit(card.id)}
              className="line-clamp-2 rounded-sm text-left hover:underline"
            >
              {card.role}
            </button>
          </h3>
          <p className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
            <span className="truncate">{card.company}</span>
            {card.url && (
              <a
                href={card.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm hover:text-foreground"
              >
                <ExternalLink className="size-3.5" aria-hidden="true" />
                <span className="sr-only">Open the job posting for {name} (new tab)</span>
              </a>
            )}
          </p>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
            aria-label={`Actions for ${name}`}
          >
            <MoreHorizontal className="size-4" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onEdit(card.id)}>
              <Pencil aria-hidden="true" />
              Edit
            </DropdownMenuItem>
            {open && (
              <DropdownMenuItem onSelect={() => onMakeResume(card)}>
                <FilePlus2 aria-hidden="true" />
                Make a resume for this job
              </DropdownMenuItem>
            )}
            {card.url && (
              <DropdownMenuItem asChild>
                <a href={card.url} target="_blank" rel="noopener noreferrer">
                  <ExternalLink aria-hidden="true" />
                  Open job posting
                </a>
              </DropdownMenuItem>
            )}
            {card.resume && (
              <DropdownMenuItem asChild>
                <Link href={`/editor?id=${card.resume.id}`}>
                  <FileText aria-hidden="true" />
                  Open resume
                </Link>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem asChild>
              <Link href={coverLetterHref(card.id)}>
                <Mail aria-hidden="true" />
                {card.hasLetter ? "Cover letter" : "Write cover letter"}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href={`/applications/${card.id}/interview`}>
                <MessagesSquare aria-hidden="true" />
                Interview prep
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => onDelete(card)}>
              <Trash2 aria-hidden="true" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {(showDeadline || showApplied) && (
        <div className="space-y-1">
          {showDeadline && <Deadline deadline={card.deadline as string} today={today} />}
          {showApplied && <p className="text-xs text-muted-foreground">Applied {appliedAgo}</p>}
        </div>
      )}

      {open && card.resume && (
        <div className="space-y-1.5">
          {card.match ? (
            <>
              <p className="text-xs font-medium text-muted-foreground" aria-hidden="true">
                Keyword match
              </p>
              <TapeMeasure size="sm" label="Keyword match" value={card.match.percent} />
            </>
          ) : !card.hasJobDescription ? (
            <p className="text-xs text-muted-foreground">
              Add the job description to see how well the resume matches.
            </p>
          ) : null}
        </div>
      )}

      {card.status === "INTERVIEW" && (
        <Link
          href={`/applications/${card.id}/interview`}
          className="flex w-fit items-center gap-1.5 rounded-sm text-sm font-medium text-mark underline-offset-4 hover:underline"
        >
          <MessagesSquare className="size-4 shrink-0" aria-hidden="true" />
          Prepare for the interview
          <span className="sr-only"> for {name}</span>
        </Link>
      )}

      <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3">
        {card.resume ? (
          <Link
            href={`/editor?id=${card.resume.id}`}
            className="flex min-w-0 items-center gap-1.5 rounded-sm text-xs text-muted-foreground hover:text-foreground hover:underline"
          >
            <FileText className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{card.resume.title}</span>
          </Link>
        ) : open ? (
          <button
            type="button"
            onClick={() => onMakeResume(card)}
            className="flex min-w-0 items-center gap-1.5 rounded-sm text-xs font-medium text-mark underline-offset-4 hover:underline"
          >
            <FilePlus2 className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">Make a resume</span>
            <span className="sr-only"> for {name}</span>
          </button>
        ) : (
          <span className="text-xs text-muted-foreground">No resume linked</span>
        )}
        <StatusSelect
          value={card.status}
          onChange={(status) => onStatusChange(card.id, status)}
          label={`Status of ${name}`}
          className="shrink-0 text-xs"
        />
      </div>
    </Card>
  );
}
