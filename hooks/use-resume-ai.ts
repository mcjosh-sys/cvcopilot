"use client";

import {
  rewriteResume,
  tailorResume,
} from "@/features/ai/actions/rewrite.action";
import { getAISuggestions } from "@/features/ai/actions/suggestion.action";
import { AIResume } from "@/features/ai/prompts";
import type { AtsContext } from "@/features/ai/prompts/suggestion.prompt";
import { stepsToAIResume } from "@/features/editor/helpers/resume-helpers";
import { Step } from "@/features/editor/types/editor-resume.type";
import { unwrapLimited } from "@/lib/action-result";
import { AppError } from "@/lib/errors";
import { keepLanguageLevels, keepSkillChoices } from "@/features/ai/keep-user-choices";
import { useAISuggestionStore } from "@/store/ai-suggestions.store";
import { useState } from "react";
import { useAlertErrors } from "./use-alert-error";

type Status = "idle" | "rewriting" | "suggesting";

/**
 * Puts the sections the AI rewrote into the steps. Skills and languages the
 * resume already had keep the category and level the user gave them, and new
 * ones only get values the database stores (see keep-user-choices).
 */
export function mergeAIResult(steps: Step[], data: AIResume) {
  return steps.map((step) => {
    const content = data.find((s) => s.id === step.id)?.content;
    if (step.id === "skills" && content && Array.isArray(content.skills)) {
      return {
        ...step,
        data: { ...content, skills: keepSkillChoices(step.data?.skills ?? [], content.skills) },
      };
    }
    if (step.id === "languages" && content && Array.isArray(content.languages)) {
      return {
        ...step,
        data: {
          ...content,
          languages: keepLanguageLevels(step.data?.languages ?? [], content.languages),
        },
      };
    }
    return { ...step, data: content ?? step.data };
  });
}

export function useResumeAI({ steps }: { steps: Step[] }) {
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<AppError | null>(null);
  const suggestionError = useAISuggestionStore((state) => state.error);
  const setSuggestions = useAISuggestionStore((state) => state.setSuggestions);
  const setIsSuggesting = useAISuggestionStore(
    (state) => state.setIsSuggesting,
  );
  const setSuggestionError = useAISuggestionStore((state) => state.setError);

  useAlertErrors([error, suggestionError]);

  const rewrite = async () => {
    setStatus("rewriting");
    setError(null);
    try {
      const response = unwrapLimited(
        await rewriteResume(
          stepsToAIResume(steps.filter((s) => s.enabled && s.id !== "header")),
        ),
      );
      return mergeAIResult(steps, response);
    } catch (error) {
      const err =
        error instanceof AppError
          ? error
          : new AppError("Failed to rewrite resume");
      setError(err);
    } finally {
      setStatus("idle");
    }
  };

  const tailor = async (jobDescription: string) => {
    setStatus("rewriting");
    setError(null);
    try {
      const response = unwrapLimited(
        await tailorResume(
          jobDescription,
          stepsToAIResume(steps.filter((s) => s.enabled && s.id !== "header")),
        ),
      );
      return mergeAIResult(steps, response);
    } catch (error) {
      const err =
        error instanceof AppError
          ? error
          : new AppError("Failed to tailor resume");
      setError(err);
    } finally {
      setStatus("idle");
    }
  };

  const getSuggestions = async (
    jobDescription: string,
    atsContext?: AtsContext,
  ) => {
    setIsSuggesting(true);
    setSuggestionError(null);
    try {
      const response = unwrapLimited(
        await getAISuggestions(
          stepsToAIResume(
            steps.filter(
              (s) =>
                s.enabled &&
                ["summary", "experience", "projects", "skills"].includes(s.id),
            ),
          ),
          jobDescription,
          atsContext,
        ),
      );
      setSuggestions(response);
      if (!response?.length) {
        setSuggestionError(
          new AppError("No suggestions found", null, { severity: "info" }),
        );
      }
      return response;
    } catch (error) {
      const err =
        error instanceof AppError
          ? error
          : new AppError("Failed to get suggestions");
      setSuggestionError(err);
    } finally {
      setIsSuggesting(false);
    }
  };

  return {
    status,
    error,
    rewrite,
    tailor,
    getSuggestions,
  };
}
