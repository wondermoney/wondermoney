import { describe, expect, it } from 'vitest';

import { providerTokenFreeAccountHooks } from '../provider-tokens';

const googleAccount = {
  accessToken: 'ya29.provider-access-token',
  accountId: 'google-subject-123',
  idToken: 'eyJ.provider-id-token',
  providerId: 'google',
  refreshToken: '1//provider-refresh-token',
  userId: 'user-1',
};

describe('provider token-free account hooks', () => {
  it.each(['create', 'update'] as const)('stores a %sd sign-in account without any provider token, keeping who it is', async (event) => {
    const { data } = await providerTokenFreeAccountHooks[event].before(googleAccount);

    expect(data).toEqual({
      accessToken: null,
      accountId: 'google-subject-123',
      idToken: null,
      providerId: 'google',
      refreshToken: null,
      userId: 'user-1',
    });
  });

  it('leaves a password account\'s own fields alone', async () => {
    const { data } = await providerTokenFreeAccountHooks.update.before({ password: 'scrypt-hash', providerId: 'credential' });

    expect(data).toMatchObject({ password: 'scrypt-hash', providerId: 'credential' });
  });
});
