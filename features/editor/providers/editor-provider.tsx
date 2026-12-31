"use client";

import { pickJob } from "@/features/cover-letter/picked-job";
import { useAppSearchParams } from "@/hooks/use-app-search-params";
import { useSearchParams } from "next/navigation";
import { useResume } from "@/hooks/use-resume";
import { Plan } from "@/lib/generated/prisma";
import { UsageSummaryItem } from "@/lib/subscription";
import { getUserPlanDetails } from "@/server/action";
import { BaseProps } from "@/types/component.types";
import { useEffect, useState } from "react";
import { ImSpinner2 } from "react-icons/im";
import { toast } from "sonner";
import { MobileEditorMode } from "../components/editor-bottom-nav";
import { EditorContext, type DesktopWorkspaceTab } from "../contexts/editor-context";
import { useStepper } from "../hooks/use-stepper";
import { DEFAULT_STEPS, FIXED_STEP_IDS } from "../resource/steps";
import { AddStepInput } from "../types/editor-resume.type";

/** Apple devices use Cmd for shortcuts; everything else uses Ctrl. */
function isApplePlatform() {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return /mac|iphone|ipad|ipod/i.test(nav.userAgentData?.platform || nav.userAgent);
}

export default function EditorProvider({ children }: BaseProps) {
  // `?tailor=1` comes from "Make a resume for this job": the copy opens with
  // the Tailor dialog ready, and on phones in the copilot that holds it.
  // `?view=letter&job=` comes from the board's "Cover letter": it opens that
  // view on that job's letter. Both are read here, on the first render: the
  // letter view mounts only once the resume loads, after the effect below has
  // dropped them from the address.
  const searchParams = useSearchParams();
  const [tailorOpen, setTailorOpen] = useState(() => searchParams.get("tailor") === "1");
  const [opensLetter] = useState(() => {
    const opens = !tailorOpen && searchParams.get("view") === "letter";
    const resumeId = searchParams.get("id");
    const job = searchParams.get("job");
    if (opens && resumeId && job) pickJob(resumeId, job);
    return opens;
  });
  const [activeMobileMode, setActiveMobileMode] = useState<MobileEditorMode>(() =>
    tailorOpen ? "copilot" : opensLetter ? "letter" : "edit",
  );
  const [activeDesktopWorkspaceTab, setActiveDesktopWorkspaceTab] =
    useState<DesktopWorkspaceTab>(() => (opensLetter ? "letter" : "edit"));
  const {
    watchValues: { id: resumeId },
    setValues,
  } = useAppSearchParams({ watchKeys: ["id"] });
  const [mobileSectionsOpen, setMobileSectionsOpen] = useState(false);
  const resume = useResume({ resumeId, defaultSteps: DEFAULT_STEPS });
  const stepper = useStepper(resume.steps);
  const [usageDetails, setUsageDetails] = useState<{
    currentPlan: Plan;
    usageSummary: UsageSummaryItem[];
    isLoaded: boolean;
  }>({
    currentPlan: "FREE",
    usageSummary: [],
    isLoaded: false,
  });

  useEffect(() => {
    setValues({ id: resume.currentResumeId });
  }, [resume.currentResumeId]);

  useEffect(() => {
    getUserPlanDetails().then((res) => setUsageDetails({ ...res, isLoaded: true }));
  }, []);

  // Read once: drop them from the address, so a reload doesn't open Tailor
  // again, or the board's letter after the user has picked another.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!["tailor", "view", "job"].some((key) => url.searchParams.has(key))) return;
    url.searchParams.delete("tailor");
    url.searchParams.delete("view");
    url.searchParams.delete("job");
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
  }, []);

  useEffect(() => {
    const status = resume.error?.data?.status;
    if ([404, 500].includes(status)) {
      toast.error(
        status === 404 ? "Resume not found" : "Could not load resume",
      );
    }
  }, [resume.error]);

  // Global keyboard shortcut: Cmd/Ctrl+Z → undo, Cmd/Ctrl+Shift+Z → redo
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isMac = isApplePlatform();
      const modifier = isMac ? e.metaKey : e.ctrlKey;
      if (!modifier) return;

      // Skip if focus is inside a rich-text area (let Lexical handle its own undo)
      const target = e.target as HTMLElement;
      const isEditable =
        target.isContentEditable ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "INPUT";
      if (isEditable) return;

      if (e.key === "z" || e.key === "Z") {
        if (e.shiftKey) {
          e.preventDefault();
          resume.redo();
        } else {
          e.preventDefault();
          resume.undo();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [resume.undo, resume.redo]);

  if (resume.isLoading) {
    return (
      <div className="h-full w-full flex items-center justify-center text-primary">
        <ImSpinner2 className="animate-spin" size={32} />
      </div>
    );
  }

  const addStep = (input: AddStepInput) => {
    const newSection = resume.addSection(input);
    stepper.setCurrent(newSection.id);
  };

  const toggleStepEnabled = (stepId: string) => {
    if (FIXED_STEP_IDS.includes(stepId as any)) return;

    const step = resume.steps.find((s) => s.id === stepId);
    if (!step) return;

    const enabledSteps = stepper.enabledSteps;

    if (step.enabled && stepper.current?.id === stepId) {
      if (enabledSteps.length > 1) {
        const index = enabledSteps.findIndex((s) => s.id === stepId);

        if (index < enabledSteps.length - 1) {
          stepper.next();
        } else {
          stepper.prev();
        }
      }
    }

    resume.setSteps((prev) =>
      prev.map((s) => (s.id === stepId ? { ...s, enabled: !s.enabled } : s)),
    );
  };

  const removeStep = (stepId: string) => {
    if (!stepId.startsWith("other-field-")) return;

    const enabledSteps = stepper.enabledSteps;

    if (stepper.current?.id === stepId) {
      if (enabledSteps.length > 1) {
        const index = enabledSteps.findIndex((s) => s.id === stepId);
        if (index < enabledSteps.length - 1) {
          stepper.next();
        } else {
          stepper.prev();
        }
      }
    }

    resume.removeSection(stepId);
  };

  const reorderStep = (activeStepId: string, overStepId: string) => {
    if (activeStepId === overStepId) {
      return;
    }
    if (
      FIXED_STEP_IDS.includes(activeStepId as any) ||
      FIXED_STEP_IDS.includes(overStepId as any)
    ) {
      return;
    }

    resume.setSteps((prev) => {
      const fromIndex = prev.findIndex((step) => step.id === activeStepId);
      const toIndex = prev.findIndex((step) => step.id === overStepId);

      if (fromIndex === -1 || toIndex === -1) {
        return prev;
      }

      const reordered = [...prev];
      const [moved] = reordered.splice(fromIndex, 1);
      reordered.splice(toIndex, 0, moved);

      return reordered;
    });
  };

  const setCurrentStep = (stepId: string) => {
    stepper.setCurrent(stepId);
    // Picking a section goes back to editing it, from the preview or the letter.
    if (activeMobileMode === "preview" || activeMobileMode === "letter") {
      setActiveMobileMode("edit");
    }
    if (activeDesktopWorkspaceTab !== "edit") {
      setActiveDesktopWorkspaceTab("edit");
    }
  };

  const refreshUsageDetails = async () => {
    getUserPlanDetails().then((res) => setUsageDetails({ ...res, isLoaded: true }));
  };

  return (
    <EditorContext.Provider
      value={{
        currentResumeId: resume.currentResumeId,
        resumeState: {
          isLoading: resume.isLoading,
          isSaving: resume.isSaving,
          error: resume.error,
          lastSaved: resume.lastSaved,
          hasUnsavedChanges: resume.hasUnsavedChanges,
          currentResumeId: resume.currentResumeId,
          save: resume.save,
          flush: resume.flush,
        },
        history: {
          canUndo: resume.canUndo,
          canRedo: resume.canRedo,
          undo: resume.undo,
          redo: resume.redo,
        },
        updateSection: resume.updateSection,
        setSteps: resume.setSteps,
        stepper: {
          steps: resume.steps,
          ...stepper,
          setCurrent: setCurrentStep,
          addStep,
          toggleStepEnabled,
          reorderStep,
          removeStep,
        },
        editorState: {
          activeMobileMode,
          activeDesktopWorkspaceTab,
          selectedTemplate: resume.metadata.template,
          colorHex: resume.metadata.colorHex,
          mobileSectionsOpen,
          tailorOpen,
          setActiveMobileMode,
          setActiveDesktopWorkspaceTab,
          setSelectedTemplate: resume.setTemplate,
          setColorHex: resume.setColorHex,
          setMobileSectionsOpen,
          setTailorOpen,
          updateResumeMetadata: resume.updateResumeMetadata,
        },
        resumeMetadata: resume.metadata,
        usage: {
          ...usageDetails,
          refresh: refreshUsageDetails,
        },
      }}
    >
      {children}
    </EditorContext.Provider>
  );
}
