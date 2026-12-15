import { describe, expect, it, vi } from 'vitest';

import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';

import { BankConnectionSyncState, type BankConnectionSyncStateDeps } from '../bank-connection-sync-state.service';
import type { BankProvider } from '../types';

const NOW = new Date('2026-10-01T12:00:00.000Z');

function createHarness(options: {
  bankConnection: { bankConnectionKey: number; lastSyncAttemptAt?: Date; nextEligibleSyncAt?: Date; provider: string; status: BankConnectionStatus };
  enableBankingConnection?: null | { bankConnectionKey?: number; lastSyncAttemptAt?: Date; nextEligibleSyncAt?: Date; status: EnableBankingConnectionStatus };
  sessionStatus?: 'active' | 'ended' | 'unknown';
}) {
  const flush = vi.fn().mockResolvedValue(undefined);
  const findOne = vi.fn((entity: unknown) => {
    if (entity === BankConnection) return Promise.resolve(options.bankConnection);
    if (entity === EnableBankingConnection) return Promise.resolve(options.enableBankingConnection ?? null);
    return Promise.resolve(null);
  });
  const provider: Pick<BankProvider, 'getSessionStatus'> = {
    getSessionStatus: vi.fn().mockResolvedValue(options.sessionStatus ?? 'active'),
  };
  const em = { findOne, flush, transactional: async <T>(work: (tx: { findOne: typeof findOne; flush: typeof flush }) => Promise<T>) => work({ findOne, flush }) };
  const service = new BankConnectionSyncState({
    em: () => em as unknown as ReturnType<NonNullable<BankConnectionSyncStateDeps['em']>>,
    now: () => NOW,
    providerFor: () => provider as BankProvider,
  });
  return { findOne, flush, provider, service };
}

describe('BankConnectionSyncState', () => {
  it('mirrors EXPIRED onto the paired EnableBankingConnection when consent ends', async () => {
    const bankConnection = { bankConnectionKey: 7, provider: 'enable_banking', status: BankConnectionStatus.LINKED };
    const enableBankingConnection = { status: EnableBankingConnectionStatus.LINKED };
    const { flush, service } = createHarness({ bankConnection, enableBankingConnection, sessionStatus: 'ended' });

    await expect(service.checkConsent(7)).resolves.toBe('ended');

    expect(bankConnection.status).toBe(BankConnectionStatus.EXPIRED);
    expect(enableBankingConnection.status).toBe(EnableBankingConnectionStatus.EXPIRED);
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it('repairs a split-brain EnableBankingConnection even if BankConnection was already EXPIRED', async () => {
    const bankConnection = { bankConnectionKey: 7, provider: 'enable_banking', status: BankConnectionStatus.EXPIRED };
    const enableBankingConnection = { status: EnableBankingConnectionStatus.LINKED };
    const { flush, service } = createHarness({ bankConnection, enableBankingConnection, sessionStatus: 'ended' });

    await expect(service.checkConsent(7)).resolves.toBe('ended');

    expect(enableBankingConnection.status).toBe(EnableBankingConnectionStatus.EXPIRED);
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it('mirrors nextEligibleSyncAt and lastSyncAttemptAt onto the paired EnableBankingConnection', async () => {
    const bankConnection: { bankConnectionKey: number; lastSyncAttemptAt?: Date; nextEligibleSyncAt?: Date; provider: string; status: BankConnectionStatus } = {
      bankConnectionKey: 7,
      provider: 'enable_banking',
      status: BankConnectionStatus.LINKED,
    };
    const enableBankingConnection: { lastSyncAttemptAt?: Date; nextEligibleSyncAt?: Date; status: EnableBankingConnectionStatus } = {
      status: EnableBankingConnectionStatus.LINKED,
    };
    const { service } = createHarness({ bankConnection, enableBankingConnection });

    const deferredUntil = await service.deferNextSync(7, 3600);
    const attemptedAt = await service.markAttempt(7);

    expect(deferredUntil).toEqual(new Date('2026-10-01T13:00:00.000Z'));
    expect(enableBankingConnection.nextEligibleSyncAt).toEqual(deferredUntil);
    expect(attemptedAt).toEqual(NOW);
    expect(enableBankingConnection.lastSyncAttemptAt).toEqual(NOW);
  });

  it('does not query EnableBankingConnection for non-Enable-Banking providers', async () => {
    const bankConnection = { bankConnectionKey: 9, provider: 'simplefin', status: BankConnectionStatus.LINKED };
    const { findOne, service } = createHarness({ bankConnection, sessionStatus: 'ended' });

    await service.checkConsent(9);
    await service.deferNextSync(9, 600);
    await service.markAttempt(9);

    expect(findOne).not.toHaveBeenCalledWith(EnableBankingConnection, expect.anything());
  });

  it('keeps the existing longer hold when a later rate limit asks for a shorter wait', async () => {
    const existing = new Date('2026-10-01T14:00:00.000Z');
    const bankConnection = { bankConnectionKey: 7, nextEligibleSyncAt: existing, provider: 'enable_banking', status: BankConnectionStatus.LINKED };
    const enableBankingConnection = { nextEligibleSyncAt: existing, status: EnableBankingConnectionStatus.LINKED };
    const { service } = createHarness({ bankConnection, enableBankingConnection });

    await expect(service.deferNextSync(7, 300)).resolves.toEqual(existing);
    expect(bankConnection.nextEligibleSyncAt).toEqual(existing);
    expect(enableBankingConnection.nextEligibleSyncAt).toEqual(existing);
  });
});
