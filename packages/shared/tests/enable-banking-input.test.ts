import { describe, expect, it } from 'vitest';

import { isPrivateKeyPem } from '../lib/enable-banking';

describe('Enable Banking private key input', () => {
  const block = (label: string, body: string, end = label) => `-----BEGIN ${label}-----\r\n${body}\r\n-----END ${end}-----`;

  it.each(['PRIVATE KEY', 'RSA PRIVATE KEY'])('accepts a wrapped %s with surrounding whitespace', (label) => {
    expect(isPrivateKeyPem(`  \n${block(label, 'Zm9v\r\nYmFy')}\n`)).toBe(true);
  });

  it.each([
    ['certificate', block('CERTIFICATE', 'Zm9v')],
    ['public key', block('PUBLIC KEY', 'Zm9v')],
    ['encrypted key', block('ENCRYPTED PRIVATE KEY', 'Zm9v')],
    ['blank body', block('PRIVATE KEY', '  ')],
    ['placeholder', block('PRIVATE KEY', '...')],
    ['mismatched footer', block('RSA PRIVATE KEY', 'Zm9v', 'PRIVATE KEY')],
    ['missing footer', '-----BEGIN PRIVATE KEY-----\nZm9v'],
  ])('rejects a %s before the signed check', (_kind, input) => {
    expect(isPrivateKeyPem(input)).toBe(false);
  });
});
