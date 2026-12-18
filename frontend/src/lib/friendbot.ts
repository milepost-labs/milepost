/** Friendbot's HTTP status and raw response body: never shown to the user as is. */
export interface FriendbotFailure {
  status: number;
  body: string;
}

/**
 * A plain one-line message for a Friendbot failure.
 *
 * Friendbot answers a failure with a JSON problem document, not prose, so it
 * is never shown or announced directly. `status` is `0` for a failure before
 * any response came back (offline, DNS, CORS).
 */
export function friendbotFailureMessage({ status, body }: FriendbotFailure): string {
  if (status === 0) return 'Friendbot is unavailable right now. Try again later.';
  if (status === 429) return 'Too many requests. Wait a moment, then try again.';
  if (status >= 500) return 'Friendbot is unavailable right now. Try again later.';
  if (status === 400 && /createAccountAlreadyExist/i.test(body)) {
    return 'This account is already funded.';
  }
  return 'Could not fund this account from Friendbot.';
}
