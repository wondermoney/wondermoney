import { NextRequest, type NextFetchEvent } from 'next/server';
import { describe, expect, it } from 'vitest';
import proxy from '../proxy';

const visit = async (path: string) => {
  const response = await proxy(new NextRequest(`https://docs.example.com${path}`), {} as NextFetchEvent);
  const location = response?.headers.get('location');
  return { status: response?.status, to: location && location.replace('https://docs.example.com', '') };
};

describe('?lang= on a link', () => {
  it('goes to the same page in that language', async () => {
    expect(await visit('/en/docs/start-here/create-account?lang=it')).toEqual({ status: 307, to: '/it/docs/start-here/create-account' });
    expect(await visit('/en/docs?lang=it&x=1')).toEqual({ status: 307, to: '/it/docs?x=1' });
    expect(await visit('/?lang=it')).toEqual({ status: 307, to: '/it' });
    expect(await visit('/en/docs/glossary?lang=de')).toEqual({ status: 307, to: '/de/docs/glossary' });
    expect(await visit('/en/docs/glossary?lang=fr')).toEqual({ status: 307, to: '/fr/docs/glossary' });
    expect(await visit('/en?lang=pt')).toEqual({ status: 307, to: '/pt' });
  });

  it('is ignored for the same or an unknown language, and outside the docs', async () => {
    for (const path of ['/it/docs/budgets?lang=it', '/it?lang=it', '/pt/about/privacy-policy?lang=it', '/en/docs/budgets?lang=xx', '/en/docs/budgets?lang=//example.org']) {
      expect((await visit(path)).to ?? null).toBeNull();
    }
  });
});

describe('the legal pages', () => {
  it('sends Italian, German and French readers to the English ones, for now', async () => {
    for (const locale of ['it', 'de', 'fr']) {
      expect(await visit(`/${locale}/about/privacy-policy`)).toEqual({ status: 307, to: '/about/privacy-policy' });
    }
  });

  it('serves the translated ones in place', async () => {
    expect((await visit('/pt/about/privacy-policy')).to ?? null).toBeNull();
  });
});
