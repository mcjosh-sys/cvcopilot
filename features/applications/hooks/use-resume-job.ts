"use client";

import { useEffect, useState } from "react";
import { getResumeJob, type ResumeJob } from "../actions/applications.actions";

/** The job this resume is linked to, or null until it's known or when there is none. */
export function useResumeJob(resumeId: string | null | undefined): ResumeJob | null {
  const [loaded, setLoaded] = useState<{ resumeId: string; job: ResumeJob | null } | null>(null);

  useEffect(() => {
    if (!resumeId) return;
    let current = true;
    getResumeJob(resumeId)
      .then((job) => {
        if (current) setLoaded({ resumeId, job });
      })
      .catch(() => {
        // Only the header's "For" line needs it; the editor works without.
      });
    return () => {
      current = false;
    };
  }, [resumeId]);

  return loaded && loaded.resumeId === resumeId ? loaded.job : null;
}
