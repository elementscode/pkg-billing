import { isEmailAddress as isOneMailbox } from "@elements/app";

/** The longest email address billing stores, in characters. */
export const EMAIL_MAX_LENGTH = 254;

/* The characters that end one address and begin another, or that hide a
   second address: a list's separators, a group's colon, the brackets of a
   name with an address, a comment's parentheses, a quote and a backslash. */
const NOT_IN_AN_ADDRESS = ",;:<>()\"\\";

/* Whether a character code is a space or a control character, a line break
   included, in ASCII or beyond it. */
function isSpaceOrControl(code: number): boolean {
  if (code <= 32 || (code >= 127 && code <= 160)) {
    return true;
  }

  return code === 0x1680
    || (code >= 0x2000 && code <= 0x200f)
    || (code >= 0x2028 && code <= 0x202f)
    || code === 0x205f
    || code === 0x3000
    || code === 0xfeff;
}

/**
 * Whether a value is one email address: text of at most 254 characters
 * with one "@", something before it, and after it a domain with a dot
 * inside. It has no space, no line break or other control character, and
 * no comma, semicolon, colon, bracket, parenthesis, quote or backslash, so
 * it cannot be read as two addresses or as a header.
 *
 * The length is checked first, and the text is then read once from left to
 * right, so the time it takes grows with the length and no faster.
 *
 * It is billing's one check of an address. `isEmailAddress` of
 * `@elements/app` decides that the text is one mailbox. It allows a name
 * with the address, as in "Ada <ada@example.com>", and a domain with no
 * dot, and billing stores the address alone and gives it to a payment
 * vendor, so the characters and the domain are checked here as well.
 */
export function isEmailAddress(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > EMAIL_MAX_LENGTH || !isOneMailbox(value)) {
    return false;
  }

  let at = -1;
  let lastDot = -1;

  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);

    if (isSpaceOrControl(code) || NOT_IN_AN_ADDRESS.includes(value[index])) {
      return false;
    }

    if (value[index] === "@") {
      if (at !== -1) {
        return false;
      }

      at = index;
    } else if (value[index] === "." && at !== -1) {
      lastDot = index;
    }
  }

  // Something before the "@", and a dot after it that is neither directly
  // after it nor the last character.
  return at > 0 && lastDot > at + 1 && lastDot < value.length - 1;
}
