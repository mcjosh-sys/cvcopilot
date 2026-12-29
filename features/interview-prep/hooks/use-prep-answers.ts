"use client";

import useUnloadWarning from "@/hooks/use-unload-warning";
import { useEffect, useRef, useState } from "react";
import { saveInterviewAnswer } from "../actions/interview-prep.actions";

/** Answers are saved this long after the last keystroke. */
const SAVE_DELAY_MS = 1_000;

export type AnswerStatus = "unsaved" | "saving" | "saved" | "error";

const CONNECTION_ERROR = "Couldn't save your answer. Check your connection; it will try again as you type.";

/**
 * The user's answers to one set of questions, each saved on its own a second
 * after typing stops. One save runs per question at a time; edits made while
 * it runs go in the next. Leaving the page saves what's left, and closing the
 * tab with an unsaved answer warns first.
 */
export function usePrepAnswers(jobId: string, initial: Record<string, string>) {
  const [answers, setAnswers] = useState(initial);
  // No entry until the user edits that answer.
  const [status, setStatus] = useState<Record<string, AnswerStatus>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Read by timers and save callbacks after renders, so kept in refs.
  const saved = useRef(new Map(Object.entries(initial)));
  const latest = useRef(new Map(Object.entries(initial)));
  const saving = useRef(new Set<string>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const setOne = (id: string, value: AnswerStatus) => setStatus((prev) => ({ ...prev, [id]: value }));
  const setError = (id: string, message: string | null) =>
    setErrors((prev) => {
      const next = { ...prev };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });

  const save = async (id: string) => {
    if (saving.current.has(id)) return;
    const text = latest.current.get(id) ?? "";
    if (text === (saved.current.get(id) ?? "")) {
      setOne(id, "saved");
      return;
    }
    saving.current.add(id);
    setOne(id, "saving");
    let ok = false;
    try {
      const result = await saveInterviewAnswer(jobId, id, text);
      if (result.ok) {
        saved.current.set(id, text);
        ok = true;
        setError(id, null);
      } else {
        setError(id, result.error);
      }
    } catch {
      setError(id, CONNECTION_ERROR);
    } finally {
      saving.current.delete(id);
    }
    if (!ok) {
      setOne(id, "error");
      return;
    }
    if ((latest.current.get(id) ?? "") !== saved.current.get(id)) void save(id);
    else setOne(id, "saved");
  };

  const update = (id: string, text: string) => {
    latest.current.set(id, text);
    setAnswers((prev) => ({ ...prev, [id]: text }));
    setOne(id, "unsaved");
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.set(
      id,
      setTimeout(() => void save(id), SAVE_DELAY_MS),
    );
  };

  // Leaving the page (or a new set replacing this one) saves what's left. A
  // save meant for a replaced set is refused by the server, which is fine:
  // the confirm said those answers go.
  useEffect(() => {
    const pending = timers.current;
    const last = latest.current;
    const stored = saved.current;
    const running = saving.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
      for (const [id, text] of last) {
        if (text !== (stored.get(id) ?? "") && !running.has(id)) {
          void saveInterviewAnswer(jobId, id, text).catch(() => {});
        }
      }
    };
  }, [jobId]);

  useUnloadWarning(Object.values(status).some((s) => s !== "saved"));

  return { answers, status, errors, update };
}
