import { randomUUID } from 'node:crypto'

const groceries = 'GROCERIES'
const dining = 'CAFE_RESTAURANTS_BARS'
const transport = 'PUBLIC_TRANSPORT'
const categories = [groceries, dining, transport]
const merchants = ['Market', 'Cafe', 'Transit']
const day = 86400000

// Label calendar days in Lisbon, as the reporting service does. Noon UTC
// keeps the posted day stable across both daylight saving changes.
export function spendingPlan(plan, now) {
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Lisbon' }).format(now)
  const today = new Date(local + 'T12:00:00Z')
  const entries = []
  function payment(date, amount, index) {
    entries.push({
      date,
      amount: -amount,
      description: merchants[index],
      category: categories[index],
      reviewed: true,
    })
  }
  if (!plan.review) {
    // All eighteen payments fit in the previous complete month, even on the first of March.
    const amounts = [
      [34, 19, 21, 30, 27, 24, 29],
      [20, 15, 28, 21, 25, 23],
      [10, 14, 24, 22, 30],
    ]
    const first = Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1, 12)
    for (let i = 0; i < amounts[0].length; i++) {
      amounts.forEach((payments, index) => {
        if (payments[i]) payment(new Date(first + entries.length * day), payments[i], index)
      })
    }
    return { entries, bills: [], opened: entries[0].date }
  }
  const monday = +today - ((today.getUTCDay() + 6) % 7) * day
  const on = (offset) => new Date(monday + offset * day)
  payment(on(-15), 416, 0)
  for (const [offset, amounts] of [
    [-14, [39, 23, 20]],
    [-7, [43, 27, 24]],
  ]) {
    amounts.forEach((amount, index) => payment(on(offset + 2 * index), amount, index))
  }
  const seen = new Date(+on(-15) + 3600000)
  return { entries, bills: [], opened: entries[0].date, seen, previousReview: on(-7) }
}

// Authenticated, workspace-bound helpers only. The synthetic token never
// comes from an installation. No worker is allowed for reminder fixtures.
export async function checkSpending(plan, { read, write }) {
  const preferences = await read('/v1/user/me/preferences')
  if (
    preferences.previewFeatures !== !!plan.preview ||
    preferences.onboardingGoals?.join() !== 'all_in_one,spending'
  )
    throw Error('Wrong spending goals or preview setting')
  if (!plan.preview) return
  const base = '/v1/user/me/'
  if (!plan.review) {
    const { state, summary } = await read(base + 'home-progress')
    if (
      state !== 'ready' ||
      summary?.account !== 'Everyday' ||
      summary.count !== 18 ||
      summary.total !== 416 ||
      summary.categories.map((c) => [c.name, c.amount, c.count].join(':')).join() !==
        'GROCERIES:184:7,CAFE_RESTAURANTS_BARS:132:6,PUBLIC_TRANSPORT:100:5'
    )
      throw Error('Expected the complete, unrevealed Everyday spending answer')
    return
  }
  const { current, history } = await read(base + 'weekly-reviews')
  if (plan.review === 'ready') {
    if (current?.status !== 'ready' || history.length !== 1 || history[0].status !== 'finished')
      throw Error('Expected one completed review and a second eligible week')
    const { summary, comparison } = await read(base + 'weekly-reviews/' + current.ref)
    if (summary?.total !== 94 || comparison?.difference !== 12)
      throw Error('Unexpected weekly spending totals')
    return
  }
  if (current?.status !== 'finished') throw Error('Expected a completed review')
  const path = base + 'weekly-reminder'
  const reminder = await read(path)
  if (!reminder.available || !reminder.offer || reminder.enabled || !reminder.weeklyEmail)
    throw Error('Expected an unclaimed reminder offer with weekly email on')
  if (plan.review === 'enrolled') {
    const token = 'ExpoPushToken[qa-' + randomUUID() + ']'
    await write('POST', base + 'push-devices', { platform: 'ios', token })
    await write('PUT', path, { action: 'enable', token })
    const after = await read(path)
    if (!after.enabled || !after.thisPhone || after.offer || !after.weeklyEmail)
      throw Error('Expected local registration with weekly email unchanged')
  }
}
