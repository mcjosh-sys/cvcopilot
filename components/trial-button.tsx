"use client";

import { Button } from "@/components/ui/button";
import { startTrial } from "@/features/billing/trial.actions";
import { DATE_TIME_ZONE, PLAN_CHANGED_EVENT, TRIAL_DAYS } from "@/lib/plans";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

const day = (date: Date) =>
  new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: DATE_TIME_ZONE });

/** Starts the account's one free week of Pro. */
export function TrialButton({
  className,
  onStarted,
}: {
  className?: string;
  onStarted?: () => void;
}) {
  const router = useRouter();
  const [starting, setStarting] = useState(false);

  const start = async () => {
    if (starting) return;
    setStarting(true);
    try {
      const result = await startTrial();
      if (!result.ok) {
        toast.error(result.error);
        router.refresh();
        return;
      }
      toast.success("Your free week of Pro has started", {
        description: `You have Pro until ${day(result.endsAt)}. Nothing renews, so there's nothing to cancel.`,
      });
      window.dispatchEvent(new Event(PLAN_CHANGED_EVENT));
      onStarted?.();
      router.refresh();
    } catch {
      toast.error("Couldn't start the trial. Check your connection and try again.");
    } finally {
      setStarting(false);
    }
  };

  return (
    <Button variant="tape" className={className} onClick={start} disabled={starting}>
      {starting && <Loader2 className="animate-spin" aria-hidden="true" />}
      {starting ? "Starting your trial…" : `Try Pro free for ${TRIAL_DAYS} days`}
    </Button>
  );
}
