/**
 * Share links: /r/<slug>. The slug is the only thing that guards a shared
 * resume, so it's random and long enough that links can't be guessed.
 */

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
/** 12 characters of 62: about 71 bits. */
export const SHARE_SLUG_LENGTH = 12;
/** Bytes at or above this are skipped: 248 is the largest multiple of 62 under 256. */
const UNBIASED_LIMIT = 256 - (256 % ALPHABET.length);

/**
 * A new random slug. Bytes that would favour some characters (248 to 255)
 * are thrown away rather than folded in with a modulo.
 */
export function newShareSlug(random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
  let slug = "";
  while (slug.length < SHARE_SLUG_LENGTH) {
    for (const byte of random(new Uint8Array(SHARE_SLUG_LENGTH * 2))) {
      if (byte >= UNBIASED_LIMIT) continue;
      slug += ALPHABET[byte % ALPHABET.length];
      if (slug.length === SHARE_SLUG_LENGTH) break;
    }
  }
  return slug;
}

/** Whether a path segment could be a slug, checked before touching the database. */
export function isShareSlug(value: string): boolean {
  return value.length === SHARE_SLUG_LENGTH && /^[0-9A-Za-z]+$/.test(value);
}
