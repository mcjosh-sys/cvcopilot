"use client";

import {
  DOWNLOAD_BUTTON_CLASS,
  DownloadLabel,
  useFileDownload,
  type DownloadFile,
} from "@/components/download-file-button";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { ChevronDown, Download, FileDown, FileText, type LucideIcon } from "lucide-react";

const FORMATS: { file: DownloadFile; label: string; hint: string; icon: LucideIcon }[] = [
  {
    file: "resume",
    label: "PDF",
    hint: "Your resume in the template you picked.",
    icon: FileDown,
  },
  {
    file: "resumeWord",
    label: "Word (.docx)",
    hint: "A plain one-column layout, for job portals that ask for Word.",
    icon: FileText,
  },
];

function FormatMenu({ onPick }: { onPick: (file: DownloadFile) => void }) {
  return (
    <DropdownMenuContent align="end" className="w-72">
      {FORMATS.map(({ file, label, hint, icon: Icon }) => (
        <DropdownMenuItem key={file} onSelect={() => onPick(file)} className="items-start gap-3 py-2">
          <Icon className="mt-0.5" aria-hidden="true" />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium">{label}</span>
            <span className="text-xs text-muted-foreground">{hint}</span>
          </span>
        </DropdownMenuItem>
      ))}
    </DropdownMenuContent>
  );
}

/**
 * The editor's download control, which saves first (`prepare`, the editor's
 * `flush`). On desktop, "Download PDF" stays the view's one tape action, with
 * a chevron joined to it for the other formats. On phones, one icon opens the
 * formats, so nobody gets a Word file by surprise.
 */
export function EditorDownloadMenu({
  prepare,
  compact = false,
}: {
  prepare: () => Promise<string | null>;
  /** The phone header's icon button. */
  compact?: boolean;
}) {
  const { download, downloading } = useFileDownload({ prepare });
  const loading = downloading !== null;

  if (compact) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="tape"
            size="icon-sm"
            aria-label="Download"
            title="Download"
            disabled={loading}
            aria-busy={loading || undefined}
            className={cn(DOWNLOAD_BUTTON_CLASS, "ml-1")}
          >
            <DownloadLabel loading={loading}>
              <Download aria-hidden="true" />
            </DownloadLabel>
          </Button>
        </DropdownMenuTrigger>
        <FormatMenu onPick={download} />
      </DropdownMenu>
    );
  }

  return (
    <div className="flex">
      <Button
        type="button"
        variant="tape"
        onClick={() => download("resume")}
        disabled={loading}
        aria-busy={loading || undefined}
        className={cn(DOWNLOAD_BUTTON_CLASS, "rounded-r-none")}
      >
        <DownloadLabel loading={loading}>
          <Download className="size-4" aria-hidden="true" />
          <span>Download PDF</span>
        </DownloadLabel>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="tape"
            size="icon"
            aria-label="More download formats"
            title="More download formats"
            disabled={loading}
            className="w-8 rounded-l-none border-l border-tape-foreground/20"
          >
            <ChevronDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <FormatMenu onPick={download} />
      </DropdownMenu>
    </div>
  );
}
