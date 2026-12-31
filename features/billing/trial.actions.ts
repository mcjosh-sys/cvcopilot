"use server";

import { canStartTrial, startTrialFor, type TrialResult } from "@/lib/subscription";
import { getUserId } from "@/server/action";

/** Whether to offer the free trial: on Free, and never had one. */
export async function getTrialOffer(): Promise<{ available: boolean }> {
  return { available: await canStartTrial(await getUserId()) };
}

/** Starts the account's one free week of Pro. */
export async function startTrial(): Promise<TrialResult> {
  return startTrialFor(await getUserId());
}
