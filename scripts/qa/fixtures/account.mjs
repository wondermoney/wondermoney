import { randomUUID } from 'node:crypto'
import { RequestContext } from '@mikro-orm/core'
import { CURRENT_ONBOARDING_VERSION } from '../../../apps/api/src/onboarding-version.ts'
import { Account } from '../../../apps/api/src/database/entity/Account.ts'
import { AccountType } from '../../../apps/api/src/database/entity/AccountType.ts'
import { Appuser } from '../../../apps/api/src/database/entity/Appuser.ts'
import { AppuserTenant } from '../../../apps/api/src/database/entity/AppuserTenant.ts'
import { AppuserTransactionCategory } from '../../../apps/api/src/database/entity/AppuserTransactionCategory.ts'
import { Budget } from '../../../apps/api/src/database/entity/Budget.ts'
import { BudgetTemplateCategory } from '../../../apps/api/src/database/entity/BudgetTemplateCategory.ts'
import { BudgetTemplateIncome } from '../../../apps/api/src/database/entity/BudgetTemplateIncome.ts'
import { Category } from '../../../apps/api/src/database/entity/Category.ts'
import {
  EnableBankingConnection,
  EnableBankingConnectionStatus,
} from '../../../apps/api/src/database/entity/EnableBankingConnection.ts'
import { Goal } from '../../../apps/api/src/database/entity/Goal.ts'
import { HouseholdInvite } from '../../../apps/api/src/database/entity/HouseholdInvite.ts'
import { Onboarding } from '../../../apps/api/src/database/entity/Onboarding.ts'
import { RecurringOccurrence } from '../../../apps/api/src/database/entity/RecurringOccurrence.ts'
import { RecurringSeries } from '../../../apps/api/src/database/entity/RecurringSeries.ts'
import { Tenant } from '../../../apps/api/src/database/entity/Tenant.ts'
import { Transaction } from '../../../apps/api/src/database/entity/Transaction.ts'
import { TransactionStatus } from '../../../apps/api/src/database/entity/TransactionStatus.ts'
import { TransactionType } from '../../../apps/api/src/database/entity/TransactionType.ts'
import { provisionHomeTenant } from '../../../apps/api/src/services/auth/auth-callback.service.ts'
import { betterAuthReviewUserPort } from '../../../apps/api/src/services/auth/better-auth.ts'
import { addDividendHoldings } from './dividends.mjs'
import { moneyPlan } from './plan.mjs'

export async function prepareAccount(em, { account, fixture, ownerEmail, inviteToken }, plan) {
  process.send('creating a unique local login')
  const externalUserId = randomUUID()
  const firstName = 'Alex'
  const auth = betterAuthReviewUserPort
  if (await auth.findUserByEmail(account.email)) throw Error('Expected an unused address')
  const { created } = await auth.ensureUser({ ...account, id: externalUserId, name: firstName })
  if (!created) throw Error('Expected a new login')

  const progress = await em.transactional(async (tx) => {
    process.send('setting up the new profile')
    const now = new Date()
    const user = await tx.getRepository(Appuser).createUser({
      email: account.email,
      externalUserId,
      firstName,
      accountType: plan.instanceAdmin ? 'admin' : 'regular',
    })
    user.emailAuthenticated = now
    // The two reminder states need an independently enabled weekly email.
    if (!['offer', 'enrolled'].includes(plan.review)) user.marketingOptOut = now
    if (plan.onboarding === 'untouched') user.onboarding.removeAll()
    if (!plan.onboarding) {
      user.onboardingCompletedAt = now
      user.onboardingCompletedVersion = CURRENT_ONBOARDING_VERSION
      if (!plan.tips) user.onboarding.set(await tx.find(Onboarding, {}))
    }
    if (plan.spendingGoal) user.preferences = { onboardingGoals: ['spending'] }
    if (plan.everyday)
      user.preferences = { onboardingGoals: ['all_in_one', 'spending'], previewFeatures: !!plan.preview }
    if (plan.role) {
      process.send('preparing the household invitation')
      await joinHousehold(tx, user, ownerEmail, plan, now, inviteToken)
      return
    }
    process.send('provisioning a private household')
    const tenant = await provisionHomeTenant(tx, user)
    if (fixture === 'waiting-key') {
      process.send('generating the disposable pending certificate locally')
      const { EnableBankingCredentialService } =
        await import('../../../apps/api/src/services/enable-banking/enable-banking-credential.service.ts')
      // This only generates a local encrypted key. No application ID, bank
      // request, external activation or upload is part of this fixture.
      await new EnableBankingCredentialService(tx).createPendingCredential({ appuser: user, tenant })
    }
    if (plan.dividends) await addDividendHoldings(tx, user, tenant)
    if (plan.balance !== undefined) {
      process.send('creating the financial example')
      const money = moneyPlan(fixture, now)
      await addMoney(tx, user, tenant, fixture, plan, money)
      if (plan.review) return { actor: { user, tenant }, money, now }
    }
  })
  if (progress) await RequestContext.create(em, () => prepareReviews(progress, plan.review))
}

// Use the production transitions so authorization, scopes and revisions
// agree with the signed-in API even if the review implementation changes.
async function prepareReviews({ actor, money, now }, review) {
  process.send('revealing the first answer on the private household')
  const { readProgress, actOnProgress } =
    await import('../../../apps/api/src/services/home-progress/home-progress.ts')
  const { listWeeks, decideWeek } =
    await import('../../../apps/api/src/services/home-progress/weekly-reviews.ts')
  const ready = await readProgress(actor, money.seen)
  const answered = await actOnProgress(actor, { action: 'seen', revision: ready.revision }, money.seen)
  await actOnProgress(actor, { action: 'close', revision: answered.revision }, money.seen)
  process.send('finishing the local weekly review')
  for (const date of review === 'ready' ? [money.previousReview] : [money.previousReview, now]) {
    const { current } = await listWeeks(actor, date)
    if (current?.status !== 'ready') throw Error('Missing weekly spending')
    await decideWeek(actor, current.ref, { action: 'finish', revision: current.revision }, date)
  }
}

async function joinHousehold(em, user, ownerEmail, plan, now, inviteToken) {
  const owner = await em.findOneOrFail(Appuser, {
    emailAddress: ownerEmail,
    deletedAt: null,
    recordActive: true,
  })
  const tenant = await em.findOneOrFail(Tenant, {
    ownerAppuserKey: owner,
    deletedAt: null,
    recordActive: true,
  })
  if (plan.accountKey) {
    await em.findOneOrFail(Account, {
      accountKey: plan.accountKey,
      accountName: 'ActivoBank Current Account',
      tenantKey: tenant,
      accountOwnerAppuserKey: owner,
      closed: false,
      deletedAt: null,
      isPrivate: false,
    })
  }
  const invite = {
    tenantKey: tenant,
    inviterAppuserKey: owner,
    emailAddress: user.emailAddress,
    role: plan.role,
    expiresAt: new Date(+now + 86400000),
  }
  if (plan.join === 'native') {
    // Keep the new user in their own empty household until the real Join tap.
    // Insert the invitation without invoking the outbound email service.
    if (!/^[a-f0-9]{64}$/.test(inviteToken) || user.emailAddress === ownerEmail)
      throw Error('Expected a new private invitation')
    await provisionHomeTenant(em, user)
    em.create(HouseholdInvite, { ...invite, status: 'pending', token: inviteToken })
    return
  }
  em.create(HouseholdInvite, {
    ...invite,
    status: 'accepted',
    token: randomUUID(),
    acceptedAt: now,
  })
  await em.getRepository(AppuserTenant).createAppuserTenant(user, tenant, plan.role)
}

async function addMoney(
  em,
  user,
  tenant,
  fixture,
  plan,
  { entries, bills, opened, budget, lines, income, otherBudget },
) {
  const currency = user.currencyKey
  const account = em.create(Account, {
    accountOwnerAppuserKey: user,
    tenantKey: tenant,
    accountName: plan.everyday ? 'Everyday' : 'Current account',
    accountTypeKey: await em.findOneOrFail(AccountType, { description: 'CHECKING' }),
    currencyKey: currency,
    openingBalance: plan.balance,
    openingBalanceDate: plan.unavailableSince ? new Date(plan.unavailableSince) : opened,
    balance: plan.balance,
    appuserCurrencyBalance: plan.balance,
    fxStatus: 'exact',
  })
  if (plan.unavailableSince) {
    // The account detail API checks the actual owner and household of this
    // link. An expired local record needs no bank session or credentials.
    account.accountId = randomUUID()
    account.bankUnavailableSince = new Date(plan.unavailableSince)
    account.enableBankingConnectionKey = em.create(EnableBankingConnection, {
      appuserKey: user,
      tenantKey: tenant,
      aspspCountry: 'PT',
      aspspName: 'Example Bank',
      state: randomUUID(),
      status: EnableBankingConnectionStatus.EXPIRED,
      accessValidUntil: account.bankUnavailableSince,
    })
  }
  await em.flush()
  if (plan.accountKey && account.accountKey !== plan.accountKey) throw Error('Wrong account key')
  const common = { appuserKey: user, tenantKey: tenant, currencyKey: currency }
  if (fixture === 'contribution' || fixture === 'budget-goals') {
    em.create(Goal, {
      ...common,
      name: 'Emergency fund',
      type: 'save_up',
      status: 'active',
      priority: 1,
      targetAmount: 1200,
      monthlyContributionTarget: 100,
    })
  }
  const payments = []
  for (const { date, description, amount, reviewed, category } of entries) {
    account.balance += amount
    account.appuserCurrencyBalance = account.balance
    payments.push(
      em.create(Transaction, {
        accountKey: account,
        appuserKey: user,
        tenantKey: tenant,
        originalCurrencyKey: currency,
        settlementCurrencyKey: currency,
        appuserCurrencyKey: currency,
        originalAmount: amount,
        settlementAmount: amount,
        appuserSettlementAmount: amount,
        balance: account.balance,
        appuserCurrencyBalance: account.balance,
        transactionDate: date,
        description,
        descriptionDirty: description,
        transactionTypeKey: await em.findOneOrFail(TransactionType, {
          name: amount < 0 ? 'PAYMENT' : 'DEPOSIT',
        }),
        transactionStatusKey: await em.findOneOrFail(TransactionStatus, { name: 'BOOKED' }),
        internalTransactionId: randomUUID(),
        fxStatus: 'exact',
        settlementBasis: 'exact',
        processed: true,
        reviewed,
      }),
    )
    if (category)
      em.create(AppuserTransactionCategory, {
        appuserKey: user,
        transactionKey: payments.at(-1),
        categoryKey: await em.findOneOrFail(Category, { name: category, isSystemCategory: true }),
        source: 'manual',
      })
  }
  if (budget) {
    process.send('linking grocery spending to the budget')
    const category = await em.findOneOrFail(Category, { name: 'GROCERIES', isSystemCategory: true })
    const groceryBudget = em.create(Budget, { ...common, ...budget, numAdults: 1, numDependents: 0 })
    const budgets = [groceryBudget]
    if (otherBudget)
      budgets.push(em.create(Budget, { ...common, ...otherBudget, numAdults: 1, numDependents: 0 }))
    if (income) em.create(BudgetTemplateIncome, { ...income, budgetKey: groceryBudget })
    for (const budgetKey of budgets) {
      for (const { source, ...line } of lines) {
        em.create(BudgetTemplateCategory, {
          rolloverEnabled: true,
          ...line,
          budgetKey,
          categoryKey: source ? await em.findOneOrFail(Category, { name: source, isSystemCategory: true }) : category,
          accounts: [account],
        })
      }
    }
    for (const payment of payments) {
      em.create(AppuserTransactionCategory, {
        appuserKey: user,
        transactionKey: payment,
        categoryKey: category,
        source: 'manual',
      })
    }
  }
  for (const bill of bills) {
    const series = em.create(RecurringSeries, {
      ...common,
      accountKey: account,
      cadence: bill.cadence,
      displayName: bill.name,
      normalizedMerchantKey: bill.name.toLowerCase(),
      type: 'bill',
      status: bill.confidenceScore === undefined ? 'confirmed' : 'candidate',
      source: bill.confidenceScore === undefined ? 'user_created' : 'detected',
      confidenceScore: bill.confidenceScore ?? 0,
      expectedAmount: bill.amount,
      nextExpectedAt: bill.date,
      occurrenceCount: payments.length,
      firstSeenAt: entries.at(0)?.date,
      lastSeenAt: entries.at(-1)?.date,
    })
    for (const payment of payments) {
      em.create(RecurringOccurrence, {
        recurringSeriesKey: series,
        transactionKey: payment,
        currencyKey: currency,
        amount: Math.abs(payment.settlementAmount),
        occurrenceDate: payment.transactionDate,
        matchStatus: 'matched',
      })
    }
  }
}
