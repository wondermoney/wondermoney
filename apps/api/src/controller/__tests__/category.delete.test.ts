import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addCategory, addMerchant, addPartner, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { AppuserMerchantCategory } from '@entity/AppuserMerchantCategory';
import { Category } from '@entity/Category';
import categoryRoutes from '@route/category';
import { learnAppuserMerchantCategory, retireCategoryMerchantMappings } from '@service/transaction/merchant-category-stats.service';

/*
 * Deleting a category retires every learned merchant mapping to it, whichever member of the
 * household learned it, so learned categorization goes back to the merchant's votes. Mappings to
 * other categories stay.
 */
describe('deleting a category', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/category', categoryRoutes);

  async function activeMappings(): Promise<{ category: string; person: number }[]> {
    const mappings = await db.em().find(AppuserMerchantCategory, { deletedAt: null }, { filters: false, orderBy: { appuserMerchantCategoryKey: 'asc' }, populate: ['categoryKey'] });
    return mappings.map((mapping) => ({ category: mapping.categoryKey.name, person: mapping.appuserKey.appuserKey }));
  }

  it('retires the mappings of every member to it and keeps the others', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const groceries = await addCategory(em, household, 'Groceries', undefined, household.appuser);
    const dining = await addCategory(em, household, 'Dining', undefined, partner);
    const grocer = await addMerchant(em, household, 'Corner Grocer');
    const cafe = await addMerchant(em, household, 'Corner Cafe');
    await learnAppuserMerchantCategory(em, household.appuser, grocer, groceries);
    await learnAppuserMerchantCategory(em, partner, grocer, groceries);
    await learnAppuserMerchantCategory(em, household.appuser, cafe, dining);
    const other = await seedHousehold(em);
    const theirs = await addCategory(em, other, 'Their groceries', undefined, other.appuser);
    await learnAppuserMerchantCategory(em, other.appuser, await addMerchant(em, other, 'Corner Grocer'), theirs);

    const response = await http.as(household.appuser).delete(`/v1/category/${groceries.categoryKey}`);

    expect(response.status).toBe(200);
    expect(await db.em().findOne(Category, { categoryKey: groceries.categoryKey, deletedAt: null }, { filters: false })).toBeNull();
    expect(await activeMappings()).toEqual([{ category: 'Dining', person: household.appuser.appuserKey }, { category: 'Their groceries', person: other.appuser.appuserKey }]);
  });

  it('keeps a category with live subcategories available until its children are removed', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const root = await addCategory(em, household, 'Food');
    const child = await addCategory(em, household, 'Groceries', root);
    const api = http.as(household.appuser);

    await api.delete(`/v1/category/${root.categoryKey}`).expect(409);
    const response = await api.get('/v1/category').expect(200);
    expect(response.body.categories).toContainEqual(expect.objectContaining({
      categoryKey: root.categoryKey,
      childCategory: [expect.objectContaining({ categoryKey: child.categoryKey })],
    }));

    await api.delete(`/v1/category/${child.categoryKey}`).expect(200);
    await api.delete(`/v1/category/${root.categoryKey}`).expect(200);
  });

  it('refuses to create a subcategory under another subcategory', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const root = await addCategory(em, household, 'Food');
    const child = await addCategory(em, household, 'Groceries', root);
    const api = http.as(household.appuser);

    await api.post('/v1/category').send({ name: 'Supermarket', parentCategoryKey: String(child.categoryKey) }).expect(400);
    expect(await em.count(Category, { name: 'Supermarket', tenantKey: household.tenant })).toBe(0);
  });

  it('removes a deleted subcategory from the category picker while keeping its siblings', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const root = await addCategory(em, household, 'Food');
    const child = await addCategory(em, household, 'Groceries', root);
    const sibling = await addCategory(em, household, 'Dining', root);
    const api = http.as(household.appuser);

    await api.delete(`/v1/category/${child.categoryKey}`).expect(200);
    const response = await api.get('/v1/category').expect(200);
    expect(response.body.categories).toContainEqual(expect.objectContaining({
      categoryKey: root.categoryKey,
      childCategory: [expect.objectContaining({ categoryKey: sibling.categoryKey })],
    }));
  });

  it('rejects blank category names on create and rename', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const root = await addCategory(em, household, 'Food');
    const api = http.as(household.appuser);

    const create = await api.post('/v1/category').send({ name: '  ' });
    const rename = await api.patch(`/v1/category/${root.categoryKey}`).send({ name: '  ' });

    expect([create.status, rename.status]).toEqual([400, 400]);
    expect(await db.em().findOneOrFail(Category, { categoryKey: root.categoryKey })).toMatchObject({ name: 'Food' });
  });

  it('retires nothing when the category is not the household\'s', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const other = await seedHousehold(em);
    const theirs = await addCategory(em, other, 'Their groceries', undefined, other.appuser);
    const merchant = await addMerchant(em, other, 'Their grocer');
    await learnAppuserMerchantCategory(em, other.appuser, merchant, theirs);

    const response = await http.as(household.appuser).delete(`/v1/category/${theirs.categoryKey}`);

    expect(response.status).toBe(404);
    expect(await activeMappings()).toEqual([{ category: 'Their groceries', person: other.appuser.appuserKey }]);
  });

  it('never retires the mappings to a system category, which every household shares', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const other = await seedHousehold(em);
    const system = em.create(Category, { bgColor: '#000', isSystemCategory: true, name: 'Supermarket', textColor: '#fff' }, { partial: true });
    await em.flush();
    await learnAppuserMerchantCategory(em, household.appuser, await addMerchant(em, household, 'Corner Grocer'), system);
    await learnAppuserMerchantCategory(em, other.appuser, await addMerchant(em, other, 'Corner Grocer'), system);

    await retireCategoryMerchantMappings(db.em(), household.tenant.tenantKey, system);

    expect(await activeMappings()).toEqual([{ category: 'Supermarket', person: household.appuser.appuserKey }, { category: 'Supermarket', person: other.appuser.appuserKey }]);
  });
});
