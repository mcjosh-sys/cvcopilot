/** Random ids in base62, from the platform's secure random source. */

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
/** Bytes at or above this are skipped: 248 is the largest multiple of 62 under 256. */
const UNBIASED_LIMIT = 256 - (256 % ALPHABET.length);

/**
 * `length` random base62 characters. Bytes that would favour some characters
 * (248 to 255) are thrown away rather than folded in with a modulo.
 */
export function randomBase62(
  length: number,
  random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b),
): string {
  let id = "";
  while (id.length < length) {
    for (const byte of random(new Uint8Array(length * 2))) {
      if (byte >= UNBIASED_LIMIT) continue;
      id += ALPHABET[byte % ALPHABET.length];
      if (id.length === length) break;
    }
  }
  return id;
}
