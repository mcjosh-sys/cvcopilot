"use client";

import { Button } from "@/components/ui/button";
import { PASS } from "@/lib/plans";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

/** Opens Paystack's checkout for a 30-day job hunt pass. */
export function PassButton({
  className,
  variant = "outline",
  label = `30-day pass, ${PASS.price} once`,
}: {
  className?: string;
  variant?: "outline" | "tape" | "default";
  label?: string;
}) {
  const [opening, setOpening] = useState(false);

  const buy = async () => {
    if (opening) return;
    setOpening(true);
    try {
      const res = await fetch("/api/paystack/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "pass" }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.authorizationUrl) {
        window.location.href = data.authorizationUrl;
        return;
      }
      toast.error(data.error ?? "Couldn't open checkout. Try again.");
    } catch {
      toast.error("Couldn't open checkout. Check your connection and try again.");
    }
    setOpening(false);
  };

  return (
    <Button variant={variant} className={className} onClick={buy} disabled={opening}>
      {opening && <Loader2 className="animate-spin" aria-hidden="true" />}
      {opening ? "Opening checkout…" : label}
    </Button>
  );
}
