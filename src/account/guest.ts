// SPDX-License-Identifier: Apache-2.0
/**
 * The account one button opens. The gateway wants a username and a password,
 * so the browser makes both. The password exists for the length of the
 * register call: it is not kept, shown or logged, and the session token is
 * the only way into the account afterwards.
 */
import type { AuthResult } from '../auth/AuthContext';

const LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const PASSWORD_LETTERS = `${LETTERS}ABCDEFGHIJKLMNOPQRSTUVWXYZ-_`;
const PASSWORD_LENGTH = 40;
/** New names tried after one that was taken. */
const NAME_RETRIES = 3;

/** `length` characters, each equally likely: a byte that would favour the
 *  first letters of the alphabet is thrown away. */
function randomText(alphabet: string, length: number): string {
  const limit = 256 - (256 % alphabet.length);
  let out = '';
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
      if (byte < limit && out.length < length) out += alphabet[byte % alphabet.length];
    }
  }
  return out;
}

export const guestName = (): string => `guest_${randomText(LETTERS, 6)}`;
export const guestPassword = (): string => randomText(PASSWORD_LETTERS, PASSWORD_LENGTH);

/** No answer, or one from between the page and the gateway: the account may
 *  exist, and nobody can get into it. */
export function isOutcomeUnknown(r: AuthResult): boolean {
  return !r.ok && (r.status === undefined || r.status === 504 || (r.status >= 500 && !r.code));
}

export async function openGuestAccount(
  register: (username: string, password: string, guest: boolean) => Promise<AuthResult>,
): Promise<AuthResult> {
  let taken = 0;
  let unknown = 0;
  for (;;) {
    const result = await register(guestName(), guestPassword(), true);
    if (result.ok) return result;
    if (result.status === 409 && taken < NAME_RETRIES) taken++;
    // An account nobody uses is harmless, so a lost answer costs one more try.
    else if (isOutcomeUnknown(result) && unknown < 1) unknown++;
    else return result;
  }
}
