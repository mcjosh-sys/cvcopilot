/**
 * Share links: /r/<slug>. The slug is the only thing that guards a shared
 * resume, so it's random and long enough that links can't be guessed.
 */
import { randomBase62 } from "@/lib/random-id";

/** 12 characters of 62: about 71 bits. */
export const SHARE_SLUG_LENGTH = 12;

/** A new random slug. */
export function newShareSlug(random?: (bytes: Uint8Array) => Uint8Array): string {
  return randomBase62(SHARE_SLUG_LENGTH, random);
}

/** Whether a path segment could be a slug, checked before touching the database. */
export function isShareSlug(value: string): boolean {
  return value.length === SHARE_SLUG_LENGTH && /^[0-9A-Za-z]+$/.test(value);
}
