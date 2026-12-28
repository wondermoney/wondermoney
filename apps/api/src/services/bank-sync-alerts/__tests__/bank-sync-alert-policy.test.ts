import { describe, expect, it } from 'vitest';

import { EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';

import { bankSyncAlertAction, type ConnectionHealth, decideBankSyncAlert, endedAccessEmailTiming } from '../bank-sync-alert-policy';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-11-09T09:00:00.000Z');

const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);

function linked(overrides: Partial<ConnectionHealth> = {}): ConnectionHealth {
  return { accessValidUntil: at(90 * DAY), failureStreak: null, lastSyncAttemptAt: null, renewed: false, status: EnableBankingConnectionStatus.LINKED, ...overrides };
}

describe('decideBankSyncAlert', () => {
  it('says nothing about a healthy connection', () => {
    expect(decideBankSyncAlert(linked(), NOW)).toBeNull();
  });

  describe('a consent that is about to end', () => {
    it('warns once at about seven days and once within the last day, with a different event for each', () => {
      const validUntil = at(10 * DAY);
      const decisions = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((day) => decideBankSyncAlert(linked({ accessValidUntil: validUntil }), at(day * DAY)));
      const distinct = new Map(decisions.filter((d) => d !== null).map((d) => [`${d.event}:${d.episodeKey}`, d]));

      expect([...distinct.values()].map((d) => d.event)).toEqual(['consent_expiring_7d', 'consent_expiring_1d']);
      expect(decisions.slice(0, 3)).toEqual([null, null, null]);
    });

    it('starts the seven-day warning when seven days are left', () => {
      expect(decideBankSyncAlert(linked({ accessValidUntil: at(7 * DAY + HOUR) }), NOW)).toBeNull();
      expect(decideBankSyncAlert(linked({ accessValidUntil: at(7 * DAY) }), NOW)?.event).toBe('consent_expiring_7d');
      expect(decideBankSyncAlert(linked({ accessValidUntil: at(DAY + HOUR) }), NOW)?.event).toBe('consent_expiring_7d');
      expect(decideBankSyncAlert(linked({ accessValidUntil: at(DAY) }), NOW)?.event).toBe('consent_expiring_1d');
      expect(decideBankSyncAlert(linked({ accessValidUntil: at(HOUR) }), NOW)?.event).toBe('consent_expiring_1d');
    });

    it('treats a renewed consent as a new episode, so its warnings send again', () => {
      const first = decideBankSyncAlert(linked({ accessValidUntil: at(5 * DAY) }), NOW);
      const renewed = decideBankSyncAlert(linked({ accessValidUntil: at(185 * DAY) }), at(180 * DAY));

      expect(first?.event).toBe(renewed?.event);
      expect(first?.episodeKey).not.toBe(renewed?.episodeKey);
    });

    it('wins over a failing sync on the same connection', () => {
      const failing = { latestErrorCode: 'account_phase_failed', since: at(-5 * DAY) };
      expect(decideBankSyncAlert(linked({ accessValidUntil: at(3 * DAY), failureStreak: failing }), NOW)?.event).toBe('consent_expiring_7d');
    });
  });

  describe('an access that reached its end date', () => {
    it('turns from ending within a day into ended at the end date, and stays so', () => {
      const health = linked({ accessValidUntil: NOW });

      expect(decideBankSyncAlert(health, at(-1))?.event).toBe('consent_expiring_1d');
      expect(decideBankSyncAlert(health, NOW)).toEqual({ episodeKey: NOW.toISOString(), event: 'access_ended' });
      expect(decideBankSyncAlert(health, at(1))).toEqual(decideBankSyncAlert(health, NOW));
      expect(decideBankSyncAlert(health, at(400 * DAY))).toEqual(decideBankSyncAlert(health, NOW));
    });

    it('wins over the failures that led up to it', () => {
      const failureStreak = { latestErrorCode: 'authentication', since: at(-5 * DAY) };
      expect(decideBankSyncAlert(linked({ accessValidUntil: at(-DAY), failureStreak }), NOW)?.event).toBe('access_ended');
    });

    it('says nothing once a reconnect took its place, or for a link never finished', () => {
      expect(decideBankSyncAlert(linked({ accessValidUntil: at(-DAY), renewed: true }), NOW)).toBeNull();
      expect(decideBankSyncAlert(linked({ accessValidUntil: at(-DAY), renewed: true, status: EnableBankingConnectionStatus.EXPIRED }), NOW)).toBeNull();
      expect(decideBankSyncAlert(linked({ accessValidUntil: at(-DAY), status: EnableBankingConnectionStatus.AUTHORIZED }), NOW)).toBeNull();
    });

    it('is not taken for an early end when a sync finds it ended after the date', () => {
      const health = linked({ accessValidUntil: at(-DAY), lastSyncAttemptAt: at(-DAY + HOUR), status: EnableBankingConnectionStatus.EXPIRED });
      expect(decideBankSyncAlert(health, NOW)?.event).toBe('access_ended');
    });

    it('has its email due from three to six days after the end, and never again', () => {
      const timing = (offset: number) => endedAccessEmailTiming(linked({ accessValidUntil: NOW }), at(offset));

      expect(timing(-1)).toBeNull();
      expect([timing(0), timing(3 * DAY - 1)]).toEqual(['waiting', 'waiting']);
      expect([timing(3 * DAY), timing(6 * DAY)]).toEqual(['due', 'due']);
      expect([timing(6 * DAY + 1), timing(400 * DAY)]).toEqual(['never', 'never']);
      expect(endedAccessEmailTiming(linked({ accessValidUntil: null }), NOW)).toBeNull();
    });
  });

  describe('a consent the bank ended early', () => {
    it('stays the same alert past its end date, which is not when it ended', () => {
      const health = linked({ accessValidUntil: at(10 * DAY), lastSyncAttemptAt: at(-DAY), status: EnableBankingConnectionStatus.EXPIRED });
      expect(decideBankSyncAlert(health, at(14 * DAY))).toEqual(decideBankSyncAlert(health, NOW));
    });

    it('says nothing while a reconnect stands in its place, before its end date as after it', () => {
      const health = linked({ accessValidUntil: at(10 * DAY), lastSyncAttemptAt: at(-DAY), renewed: true, status: EnableBankingConnectionStatus.EXPIRED });
      expect(decideBankSyncAlert(health, NOW)).toBeNull();
      expect(decideBankSyncAlert(health, at(14 * DAY))).toBeNull();
      // A connection that still works warns before its own end: it is what syncs the account left on it.
      expect(decideBankSyncAlert(linked({ accessValidUntil: at(HOUR), renewed: true }), NOW)?.event).toBe('consent_expiring_1d');
    });

    // The delivery of the first email lasts 30 days, and the email after the end goes up to day 6.
    it('is emailed after its end date only if it was found less than 24 days before it', () => {
      const timing = (found: Date | null, offset = 3 * DAY) => endedAccessEmailTiming(linked({ accessValidUntil: NOW, lastSyncAttemptAt: found, status: EnableBankingConnectionStatus.EXPIRED }), at(offset));

      expect([timing(at(-24 * DAY + 1)), timing(at(-HOUR)), timing(at(HOUR))]).toEqual(['due', 'due', 'due']);
      expect([timing(at(-24 * DAY)), timing(at(-46 * DAY)), timing(null)]).toEqual(['never', 'never', 'never']);
      expect(timing(at(-46 * DAY), -1)).toBeNull();
      // A connection that was never found ended reached its date: how long ago it last synced says nothing.
      expect(endedAccessEmailTiming(linked({ accessValidUntil: NOW, lastSyncAttemptAt: at(-46 * DAY) }), at(3 * DAY))).toBe('due');
    });

    it('alerts straight away, keyed on the consent it ended', () => {
      const decision = decideBankSyncAlert(linked({ accessValidUntil: at(60 * DAY), status: EnableBankingConnectionStatus.EXPIRED }), NOW);
      expect(decision?.event).toBe('consent_revoked');
      expect(decideBankSyncAlert(linked({ accessValidUntil: at(60 * DAY), status: EnableBankingConnectionStatus.EXPIRED }), at(DAY))).toEqual(decision);
    });
  });

  describe('a scheduled sync that keeps failing', () => {
    it('alerts once the failures have lasted 48 hours, not before', () => {
      const streak = (sinceHoursAgo: number) => ({ latestErrorCode: 'account_phase_failed', since: at(-sinceHoursAgo * HOUR) });

      expect(decideBankSyncAlert(linked({ failureStreak: streak(47) }), NOW)).toBeNull();
      expect(decideBankSyncAlert(linked({ failureStreak: streak(48) }), NOW)?.event).toBe('sync_failing');
    });

    it('reports an actionable sync failure even when the bank provides no consent expiry', () => {
      const since = at(-3 * DAY);

      expect(decideBankSyncAlert(linked({ accessValidUntil: null, failureStreak: { latestErrorCode: 'authentication', since } }), NOW))
        .toEqual({ episodeKey: since.toISOString(), event: 'sync_failing' });
    });

    it('keeps one episode for the whole streak, so later runs do not alert again', () => {
      const failureStreak = { latestErrorCode: 'transaction_phase_failed', since: at(-3 * DAY) };
      const today = decideBankSyncAlert(linked({ failureStreak }), NOW);
      const tomorrow = decideBankSyncAlert(linked({ failureStreak: { ...failureStreak, latestErrorCode: 'invalid_requisition' } }), at(DAY));

      expect(tomorrow).toEqual(today);
    });

    it('starts a new episode after a success ends the streak', () => {
      const first = decideBankSyncAlert(linked({ failureStreak: { latestErrorCode: 'authentication', since: at(-3 * DAY) } }), NOW);
      const later = decideBankSyncAlert(linked({ failureStreak: { latestErrorCode: 'authentication', since: at(7 * DAY) } }), at(10 * DAY));

      expect(later?.event).toBe('sync_failing');
      expect(later?.episodeKey).not.toBe(first?.episodeKey);
    });

    it.each(['rate_limited', 'provider_unavailable', 'queue_unavailable', 'cancelled', 'internal', 'unknown', null])(
      'does not alert while the latest failure is transient or unexplained (%s)',
      (latestErrorCode) => {
        expect(decideBankSyncAlert(linked({ failureStreak: { latestErrorCode, since: at(-10 * DAY) } }), NOW)).toBeNull();
      },
    );

    // Runs whose every account timed out, or that the bank failed (`ASPSP_ERROR`), used to be
    // recorded as `transaction_phase_failed`, which alerts; a bank that has been too slow or failing
    // for two days still has to reach the person.
    it.each([
      ['keeps timing out', 'timeout'],
      ['keeps failing', 'institution_unavailable'],
    ])('alerts after 48 hours of a bank that %s, as it did before those runs had their own code', (_case, latestErrorCode) => {
      expect(decideBankSyncAlert(linked({ failureStreak: { latestErrorCode, since: at(-47 * HOUR) } }), NOW)).toBeNull();
      expect(decideBankSyncAlert(linked({ failureStreak: { latestErrorCode, since: at(-48 * HOUR) } }), NOW)?.event).toBe('sync_failing');
      expect(bankSyncAlertAction(latestErrorCode)).toBe('reconnect');
    });

    it('does not alert about accounts that stay with a household the person left: nothing they do here changes it', () => {
      expect(decideBankSyncAlert(linked({ failureStreak: { latestErrorCode: 'account_in_other_household', since: at(-10 * DAY) } }), NOW)).toBeNull();
    });

    it('does not alert about an account the bank no longer gives access to: the rest of the connection syncs', () => {
      expect(decideBankSyncAlert(linked({ failureStreak: { latestErrorCode: 'account_unavailable', since: at(-10 * DAY) } }), NOW)).toBeNull();
    });

    it.each(['authentication', 'invalid_requisition', 'account_phase_failed', 'transaction_phase_failed', 'data_validation', 'provider_application_inactive'])(
      'alerts when the latest failure needs the user (%s)',
      (latestErrorCode) => {
        expect(decideBankSyncAlert(linked({ failureStreak: { latestErrorCode, since: at(-10 * DAY) } }), NOW)?.event).toBe('sync_failing');
      },
    );

    it('says nothing about a connection that is not linked', () => {
      const failureStreak = { latestErrorCode: 'authentication', since: at(-10 * DAY) };
      for (const status of [EnableBankingConnectionStatus.CREATED, EnableBankingConnectionStatus.AUTHORIZED, EnableBankingConnectionStatus.ERROR]) {
        expect(decideBankSyncAlert(linked({ failureStreak, status }), NOW)).toBeNull();
      }
    });
  });
});
