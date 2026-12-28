"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { env } from "@/env";
import { useFromNow } from "@/hooks/use-from-now";
import { downloadObject } from "@/lib/utils";
import { Copy, Download, Send } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import {
  getShare,
  newShareLink,
  setShareEnabled,
  setShareHideContact,
  type ShareDetails,
} from "../actions/share.actions";

const FAILED = "Couldn't change the link. Check your connection and try again.";

/** The QR code's dark squares: the cloth navy, which scans like black. */
const QR_INK = "#1b2540";

/** Loaded once a link is on, so the editor and resume cards don't carry it. */
const loadQr = () => import("qrcode");

/** The address anyone can open. Always the app's own, never a preview's. */
export const shareUrl = (slug: string) =>
  `${env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "")}/r/${slug}`;

type ActionResult =
  { ok: true; data: ShareDetails | null } | { ok: false; error: string };

/**
 * Turns a resume's share link on and off and hands it out: copy, WhatsApp
 * and a QR code for paper. `prepare` runs first and resolves to the resume
 * id; the editor passes its `flush`, so a new resume is saved before it's
 * shared.
 */
export function ShareDialog({
  open,
  onOpenChange,
  resumeId,
  prepare,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  resumeId?: string;
  /** Must be stable (the editor's `flush` is): it runs again when it changes. */
  prepare?: () => Promise<string | null>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] gap-0 overflow-y-auto p-0 sm:max-w-lg">
        <DialogHeader className="border-b px-6 pt-6 pb-4">
          <DialogTitle className="text-xl">Share this resume</DialogTitle>
          <DialogDescription>
            Anyone with the link can read it and download the PDF. Search
            engines don&apos;t list it.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted each time the dialog opens, so the link and its views are current. */}
        <ShareDialogBody resumeId={resumeId} prepare={prepare} />
      </DialogContent>
    </Dialog>
  );
}

function ShareDialogBody({
  resumeId,
  prepare,
}: {
  resumeId?: string;
  prepare?: () => Promise<string | null>;
}) {
  const ids = { enabled: useId(), hide: useId(), link: useId() };
  // undefined while loading; null when the resume has never been shared.
  const [share, setShare] = useState<ShareDetails | null | undefined>(
    undefined,
  );
  const [id, setId] = useState<string | null>(null);
  // Why the link couldn't load: the resume isn't saved yet, or a request failed.
  const [failed, setFailed] = useState<"unsaved" | "error" | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const [qrSvg, setQrSvg] = useState("");
  const viewedAgo = useFromNow(share?.lastViewedAt ?? null);

  useEffect(() => {
    let current = true;
    (async () => {
      try {
        const target = prepare ? await prepare() : (resumeId ?? null);
        if (!target) {
          // A brand-new editor with nothing typed yet has no resume to share.
          if (current) setFailed("unsaved");
          return;
        }
        const loaded = await getShare(target);
        if (!current) return;
        setId(target);
        setShare(loaded);
      } catch {
        if (current) setFailed("error");
      }
    })();
    return () => {
      current = false;
    };
  }, [prepare, resumeId]);

  const live = share?.enabled ? share : null;
  const url = live ? shareUrl(live.slug) : "";

  useEffect(() => {
    if (!url) return;
    let current = true;
    loadQr()
      .then((qr) =>
        qr.toString(url, {
          type: "svg",
          margin: 1,
          errorCorrectionLevel: "M",
          color: { dark: QR_INK, light: "#ffffff" },
        }),
      )
      .then((svg) => current && setQrSvg(svg))
      .catch(() => current && setQrSvg(""));
    return () => {
      current = false;
    };
  }, [url]);

  const run = async (
    action: () => Promise<ActionResult>,
    done?: (share: ShareDetails | null) => void,
  ) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await action();
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setShare(result.data);
      done?.(result.data);
    } catch {
      toast.error(FAILED);
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied");
    } catch {
      // No clipboard access (an old browser or an insecure page): select it to copy by hand.
      const input = document.getElementById(
        ids.link,
      ) as HTMLInputElement | null;
      input?.select();
      toast.message(
        "Couldn't copy it for you. The link is selected, so copy it from the box.",
      );
    }
  };

  const downloadQr = async () => {
    try {
      const qr = await loadQr();
      const dataUrl = await qr.toDataURL(url, {
        width: 1024,
        margin: 2,
        errorCorrectionLevel: "M",
        color: { dark: QR_INK, light: "#ffffff" },
      });
      downloadObject("resume-qr-code.png", await (await fetch(dataUrl)).blob());
    } catch {
      toast.error("Couldn't make the QR code image. Try again.");
    }
  };

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(`My resume: ${url}`)}`;

  return (
    <>
      <div className="space-y-6 px-6 py-5">
        {failed === "unsaved" ? (
          <p role="status" className="text-sm text-muted-foreground">
            Add a few details first. Once the resume is saved, you can share
            it.
          </p>
        ) : failed ? (
          <p role="alert" className="text-sm text-destructive">
            Couldn&apos;t load the link. Close this and try again.
          </p>
        ) : share === undefined ? (
          <div
            className="space-y-3"
            aria-busy="true"
            aria-label="Loading the link"
          >
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-9 w-full" />
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <Label htmlFor={ids.enabled}>Share link</Label>
                <p className="text-sm text-muted-foreground">
                  {share?.enabled
                    ? "Turn it off and the link shows a page that isn't found."
                    : share
                      ? "Turn it on again and the same link works again."
                      : "Turn it on to make a link to this resume."}
                </p>
              </div>
              <Switch
                id={ids.enabled}
                checked={!!share?.enabled}
                disabled={busy || !id}
                onCheckedChange={(on) =>
                  id && run(() => setShareEnabled(id, on))
                }
              />
            </div>

            {live && (
              <>
                <div className="space-y-2">
                  <Label htmlFor={ids.link}>Link</Label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      id={ids.link}
                      value={url}
                      readOnly
                      className="font-mono text-xs sm:text-sm"
                      onFocus={(e) => e.target.select()}
                    />
                    <Button
                      type="button"
                      variant="tape"
                      onClick={copyLink}
                      className="shrink-0"
                    >
                      <Copy aria-hidden="true" />
                      Copy link
                    </Button>
                  </div>
                  <Button
                    asChild
                    variant="outline"
                    className="w-full sm:w-auto"
                  >
                    <a
                      href={whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Send aria-hidden="true" />
                      Send on WhatsApp
                    </a>
                  </Button>
                </div>

                <div className="flex items-center gap-4">
                  <div
                    role="img"
                    aria-label="QR code for the link"
                    className="size-28 shrink-0 rounded-sm border bg-white p-1 [&>svg]:size-full"
                    dangerouslySetInnerHTML={{ __html: qrSvg }}
                  />
                  <div className="space-y-2">
                    <p className="text-sm text-muted-foreground">
                      For a printed CV or a business card: scanning it opens the
                      link.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={downloadQr}
                      disabled={!qrSvg}
                    >
                      <Download aria-hidden="true" />
                      Download QR code
                    </Button>
                  </div>
                </div>

                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <Label htmlFor={ids.hide}>Hide my phone and email</Label>
                    <p className="text-sm text-muted-foreground">
                      They&apos;re left off the shared page and its PDF. Your
                      name, photo and the rest of the resume still show.
                    </p>
                  </div>
                  <Switch
                    id={ids.hide}
                    checked={live.hideContact}
                    disabled={busy || !id}
                    onCheckedChange={(hide) =>
                      id && run(() => setShareHideContact(id, hide))
                    }
                  />
                </div>

                <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <p
                    className="text-sm tabular-nums text-muted-foreground"
                    aria-live="polite"
                  >
                    {live.viewCount === 0
                      ? "No views yet."
                      : `Viewed ${live.viewCount} ${live.viewCount === 1 ? "time" : "times"}${viewedAgo ? `, last ${viewedAgo}` : ""}.`}
                  </p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => setConfirmNew(true)}
                  >
                    Make a new link
                  </Button>
                </div>
              </>
            )}
          </>
        )}
      </div>

      <AlertDialog open={confirmNew} onOpenChange={setConfirmNew}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Make a new link?</AlertDialogTitle>
            <AlertDialogDescription>
              The current link stops working straight away, for everyone
              you&apos;ve sent it to, and printed QR codes stop working too. The
              view count starts again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep this link</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                id &&
                run(
                  () => newShareLink(id),
                  () =>
                    toast.success(
                      "New link made. The old one no longer works.",
                    ),
                )
              }
            >
              Make a new link
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
