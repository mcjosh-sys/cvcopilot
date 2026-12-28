"use client";

import { Button } from "@/components/ui/button";
import { useToday } from "@/hooks/use-today";
import { cn } from "@/lib/utils";
import { ArrowRight, ChevronRight, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  deleteApplication,
  setApplicationStatus,
  type ApplicationCard as ApplicationCardData,
  type ApplicationDetails,
} from "../actions/applications.actions";
import {
  BOARD_LIMIT,
  OPEN_STATUSES,
  STATUS_LABELS,
  type ApplicationStatus,
} from "../application-fields";
import { BOARD_COLUMNS, CLOSED_STATUSES, STATUS_HINTS, groupByStatus, toCard } from "../board";
import { ApplicationCard } from "./application-card";
import { ApplicationDialog, type ResumeOption } from "./application-dialog";
import { DeleteApplicationDialog } from "./delete-application-dialog";
import { MakeResumeDialog } from "./make-resume-dialog";

function replaceCard(cards: ApplicationCardData[], card: ApplicationCardData) {
  return cards.some((c) => c.id === card.id)
    ? cards.map((c) => (c.id === card.id ? card : c))
    : [card, ...cards];
}

function EmptyBoard() {
  return (
    <div className="rounded-lg border border-dashed border-mark/35 px-6 py-10 sm:px-10 sm:py-14">
      <h2 className="text-lg font-semibold">Keep every job you&apos;re applying for in one place</h2>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        Save a job with its link and deadline, move it along as you hear back, and link the resume
        you sent to see how well it matches the job description.
      </p>
      <ol className="mt-6 flex flex-col gap-3 text-sm sm:flex-row sm:flex-wrap sm:items-center">
        {BOARD_COLUMNS.map((status, i) => (
          <li key={status} className="flex items-center gap-3">
            <span>
              <span className="font-semibold">{STATUS_LABELS[status]}</span>
              <span className="text-muted-foreground">: {STATUS_HINTS[status].toLowerCase()}</span>
            </span>
            {i < BOARD_COLUMNS.length - 1 && (
              <ArrowRight className="hidden size-4 text-mark sm:block" aria-hidden="true" />
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function ApplicationsBoard({
  applications,
  resumes,
  openJobId,
}: {
  applications: ApplicationCardData[];
  resumes: ResumeOption[];
  /** Opens this job's edit form, as a dashboard deadline link does. */
  openJobId: string | null;
}) {
  const router = useRouter();
  const today = useToday();

  // The board as the server last sent it, with this tab's changes on top
  // until the next refresh brings them back.
  const [cards, setCards] = useState(applications);
  const [received, setReceived] = useState(applications);
  if (applications !== received) {
    setReceived(applications);
    setCards(applications);
  }

  const [dialog, setDialog] = useState<{ open: boolean; editId: string | null }>({
    open: openJobId !== null,
    editId: openJobId,
  });
  const [toDelete, setToDelete] = useState<ApplicationCardData | null>(null);
  const [resumeFor, setResumeFor] = useState<ApplicationCardData | null>(null);
  const [showClosed, setShowClosed] = useState(false);

  const groups = useMemo(() => groupByStatus(cards), [cards]);
  const openCount = OPEN_STATUSES.reduce((n, status) => n + groups[status].length, 0);
  const closed = CLOSED_STATUSES.flatMap((status) => groups[status]);

  const setDialogOpen = useCallback(
    (open: boolean) => {
      setDialog((current) => ({ ...current, open }));
      // Closing a job opened from a link drops the link, so a reload doesn't reopen it.
      if (!open && openJobId) router.replace("/applications", { scroll: false });
    },
    [openJobId, router],
  );

  const onSaved = useCallback(
    (details: ApplicationDetails) => {
      setCards((current) => replaceCard(current, toCard(details, current.find((c) => c.id === details.id))));
      // The server works out the keyword match.
      router.refresh();
    },
    [router],
  );

  const changeStatus = async (id: string, status: ApplicationStatus) => {
    const previous = cards.find((c) => c.id === id);
    if (!previous || previous.status === status) return;
    const restore = () => setCards((current) => replaceCard(current, previous));
    setCards((current) => replaceCard(current, { ...previous, status }));
    try {
      const result = await setApplicationStatus(id, status);
      if (!result.ok) {
        restore();
        toast.error(result.error);
        return;
      }
      setCards((current) => replaceCard(current, toCard(result.data, previous)));
      router.refresh();
    } catch {
      restore();
      toast.error("Couldn't change the status. Check your connection and try again.");
    }
  };

  const confirmDelete = async (card: ApplicationCardData) => {
    setToDelete(null);
    setCards((current) => current.filter((c) => c.id !== card.id));
    try {
      await deleteApplication(card.id);
      toast.success("Job deleted");
      router.refresh();
    } catch {
      setCards((current) => replaceCard(current, card));
      toast.error("Couldn't delete the job. Check your connection and try again.");
    }
  };

  const cardProps = {
    today,
    onEdit: (id: string) => setDialog({ open: true, editId: id }),
    onStatusChange: changeStatus,
    onMakeResume: setResumeFor,
    onDelete: setToDelete,
  };

  const summary =
    cards.length === 0
      ? "Nothing tracked yet."
      : [
          `${openCount} in progress`,
          closed.length > 0 && `${closed.length} closed`,
        ]
          .filter(Boolean)
          .join(", ") +
        (cards.length >= BOARD_LIMIT ? `. Showing the ${BOARD_LIMIT} most recently changed.` : "");

  return (
    <>
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <h1 className="font-display text-3xl font-bold leading-tight sm:text-4xl [font-variation-settings:'opsz'_48]">
            Applications
          </h1>
          <p className="text-sm text-muted-foreground tabular-nums">{summary}</p>
        </div>
        <Button variant="tape" className="shrink-0" onClick={() => setDialog({ open: true, editId: null })}>
          <Plus aria-hidden="true" />
          Add a job
        </Button>
      </header>

      {cards.length === 0 ? (
        <EmptyBoard />
      ) : (
        <>
          <div className="grid gap-8 lg:grid-cols-4 lg:gap-5">
            {BOARD_COLUMNS.map((status) => {
              const column = groups[status];
              const headingId = `column-${status.toLowerCase()}`;
              return (
                <section
                  key={status}
                  aria-labelledby={headingId}
                  className={cn("min-w-0 space-y-3", column.length === 0 && "hidden lg:block")}
                >
                  <div className="border-b pb-2">
                    <h2 id={headingId} className="flex items-baseline gap-2 text-sm font-semibold">
                      {STATUS_LABELS[status]}
                      <span className="font-medium tabular-nums text-muted-foreground">
                        {column.length}
                      </span>
                    </h2>
                    <p className="text-xs text-muted-foreground">{STATUS_HINTS[status]}</p>
                  </div>
                  {column.length === 0 ? (
                    <p className="rounded-lg border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">
                      None yet
                    </p>
                  ) : (
                    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
                      {column.map((card) => (
                        <li key={card.id} className="flex">
                          <ApplicationCard card={card} {...cardProps} />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>

          {closed.length > 0 && (
            <section aria-labelledby="closed-heading" className="space-y-3">
              <h2 id="closed-heading" className="border-b pb-2 text-sm font-semibold">
                <button
                  type="button"
                  aria-expanded={showClosed}
                  aria-controls="closed-list"
                  onClick={() => setShowClosed((shown) => !shown)}
                  className="flex items-baseline gap-2 rounded-sm hover:underline"
                >
                  <ChevronRight
                    className={cn("size-4 self-center transition-transform", showClosed && "rotate-90")}
                    aria-hidden="true"
                  />
                  Closed
                  <span className="font-medium tabular-nums text-muted-foreground">{closed.length}</span>
                  <span className="text-xs font-normal text-muted-foreground">Rejected or withdrawn</span>
                </button>
              </h2>
              {showClosed && (
                <ul id="closed-list" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {closed.map((card) => (
                    <li key={card.id} className="flex">
                      <ApplicationCard card={card} {...cardProps} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}

      <ApplicationDialog
        open={dialog.open}
        onOpenChange={setDialogOpen}
        editId={dialog.editId}
        resumes={resumes}
        onSaved={onSaved}
      />
      <MakeResumeDialog card={resumeFor} resumes={resumes} onClose={() => setResumeFor(null)} />
      <DeleteApplicationDialog
        card={toDelete}
        onCancel={() => setToDelete(null)}
        onConfirm={confirmDelete}
      />
    </>
  );
}
