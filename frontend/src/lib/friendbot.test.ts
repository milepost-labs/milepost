import { describe, expect, it } from 'vitest';
import { friendbotFailureMessage } from './friendbot';

// Bodies as Friendbot's horizon-backed service actually returns them: a JSON
// problem document, never prose fit to show the user.
const ALREADY_FUNDED_BODY = JSON.stringify({
  type: 'https://stellar.org/horizon-errors/transaction_failed',
  title: 'Transaction Failed',
  status: 400,
  detail: 'createAccountAlreadyExist',
});

const RATE_LIMITED_BODY = JSON.stringify({
  type: 'https://stellar.org/horizon-errors/rate_limit_exceeded',
  title: 'Rate Limit Exceeded',
  status: 429,
  detail: 'The rate limit for the requesting IP address is over its allowed limit.',
});

const UNAVAILABLE_BODY = JSON.stringify({
  type: 'https://stellar.org/horizon-errors/server_error',
  title: 'Internal Server Error',
  status: 503,
  detail: 'Friendbot is temporarily unavailable.',
});

describe('friendbotFailureMessage', () => {
  it('maps an already-funded account to a plain message, never the JSON body', () => {
    const message = friendbotFailureMessage({ status: 400, body: ALREADY_FUNDED_BODY });
    expect(message).toBe('This account is already funded.');
    expect(message).not.toContain('{');
    expect(message).not.toContain('createAccountAlreadyExist');
  });

  it('maps a 429 to a rate-limit message', () => {
    const message = friendbotFailureMessage({ status: 429, body: RATE_LIMITED_BODY });
    expect(message).toBe('Too many requests. Wait a moment, then try again.');
    expect(message).not.toContain('{');
  });

  it('maps a 5xx to an unavailable message', () => {
    const message = friendbotFailureMessage({ status: 503, body: UNAVAILABLE_BODY });
    expect(message).toBe('Friendbot is unavailable right now. Try again later.');
    expect(message).not.toContain('{');
  });

  it('maps a response before anything came back (offline, DNS, CORS) to the unavailable message', () => {
    expect(friendbotFailureMessage({ status: 0, body: '' })).toBe(
      'Friendbot is unavailable right now. Try again later.',
    );
  });

  it('falls back to a generic message for an unrecognized failure, never the raw body', () => {
    const body = JSON.stringify({ type: 'https://stellar.org/horizon-errors/not_found', status: 404, detail: 'op_no_destination' });
    const message = friendbotFailureMessage({ status: 404, body });
    expect(message).toBe('Could not fund this account from Friendbot.');
    expect(message).not.toContain('{');
    expect(message).not.toContain('op_no_destination');
  });
});
