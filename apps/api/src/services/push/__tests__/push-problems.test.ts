import { describe, expect, it } from 'vitest';

import { classifyExpoPushError, createPushProblemReporter, PUSH_PROBLEM_REPORT_INTERVAL_MS, type PushProblem } from '../push-problems';

describe('push problems', () => {
  it('disables a device only for DeviceNotRegistered, and treats a code it does not know as a setup problem', () => {
    expect(classifyExpoPushError('DeviceNotRegistered')).toBe('device_gone');
    expect(classifyExpoPushError('MessageRateExceeded')).toBe('transient');
    for (const code of ['InvalidCredentials', 'MismatchSenderId', 'MessageTooBig', 'SomethingNew', undefined]) {
      expect(classifyExpoPushError(code)).toBe('setup');
    }
  });

  it('reports each code once a day, not once per send', () => {
    let now = 0;
    const captured: PushProblem[] = [];
    const report = createPushProblemReporter({ capture: (problem) => captured.push(problem), now: () => now });

    report({ code: 'InvalidCredentials', stage: 'ticket' });
    report({ code: 'InvalidCredentials', stage: 'receipt' });
    report({ code: 'MismatchSenderId', stage: 'receipt' });
    now = PUSH_PROBLEM_REPORT_INTERVAL_MS - 1;
    report({ code: 'InvalidCredentials', stage: 'ticket' });
    expect(captured.map((problem) => problem.code)).toEqual(['InvalidCredentials', 'MismatchSenderId']);

    // Still broken a day later: one more report, so a fix that didn't hold is noticed.
    now = PUSH_PROBLEM_REPORT_INTERVAL_MS;
    report({ code: 'InvalidCredentials', stage: 'ticket' });
    expect(captured.map((problem) => problem.code)).toEqual(['InvalidCredentials', 'MismatchSenderId', 'InvalidCredentials']);
  });
});
