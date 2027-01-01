// Process-local Playwright fixture for Trazo's web driver, scoped to this loopback origin.
// Expose the enclosing button for screen-reader-only spans and icon actions.
const entry = process.argv[1]
const run = entry?.endsWith('/trazo/main.js') && process.argv[2] === 'run'
if (run && process.env.ATLAS_WEB_ORIGIN) {
  function local(value) {
    const url = new URL(value)
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.origin !== value)
      throw Error('Use an exact http://127.0.0.1:PORT fixture origin')
    return url.origin
  }
  const web = local(process.env.ATLAS_WEB_ORIGIN)
  const origins = new Set([web])
  if (process.env.ATLAS_API_ORIGIN) origins.add(local(process.env.ATLAS_API_ORIGIN))
  const { readFileSync, realpathSync } = require('node:fs')
  const { sep } = require('node:path')
  // Trazo launches a separate process with the configured viewport per profile.
  // Stateful journeys must never reuse the desktop member after it has acted.
  const viewport = process.argv.indexOf('--viewport')
  const phone = process.env.ATLAS_WEB_PHONE_STATE && process.env.ATLAS_PHONE_VIEWPORT
  if (phone && viewport < 0) throw Error('A managed phone fixture requires an explicit viewport')
  const statePath =
    phone && process.argv[viewport + 1] === phone
      ? process.env.ATLAS_WEB_PHONE_STATE
      : process.env.ATLAS_WEB_STATE
  let storageState
  if (statePath) {
    const path = realpathSync(statePath)
    if (path.startsWith(realpathSync(process.cwd()) + sep))
      throw Error('Keep fixture data outside the repository')
    storageState = JSON.parse(readFileSync(path, 'utf8'))
    if (
      storageState.cookies.some((c) => c.domain !== '127.0.0.1') ||
      storageState.origins.some((o) => !origins.has(o.origin))
    )
      throw Error('Use a clean fixture context for these local origins only')
  }

  const { createRequire } = require('node:module')
  const { chromium } = createRequire(process.argv[1])('playwright')
  // Trazo reads the page, then takes the screenshot. On a slow computer both can happen while
  // the page still shows loading placeholders. Wait first, and never keep such a screenshot.
  // Trazo opens / before the first step. Do not linger there: Home would use up a prompt that
  // appears once per visit. Every web flow starts by opening its own page.
  function waitForContent(page, visits) {
    const goto = page.goto.bind(page)
    page.goto = (...args) => {
      visits.count++
      return goto(...args)
    }
    const loading = (visibleOnly) =>
      [...document.querySelectorAll('.animate-pulse')].some((el) => {
        const { width, height, top, bottom } = el.getBoundingClientRect()
        return width && height && (!visibleOnly || (bottom > 0 && top < innerHeight))
      })
    const run = page.evaluate.bind(page)
    // A redirect can replace the page during a read. Read the new page instead.
    const evaluate = async (...args) => {
      for (let left = 5; ; left--) {
        try {
          return await run(...args)
        } catch (error) {
          if (!left || !/Execution context was destroyed/.test(error.message)) throw error
          await page.waitForLoadState('domcontentloaded')
        }
      }
    }
    const screenshot = page.screenshot.bind(page)
    const loaded = async () => {
      for (const until = Date.now() + 20000; Date.now() < until; ) {
        if (!(await evaluate(loading, false))) return
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
    }
    page.evaluate = async (...args) => {
      if (visits.count > 1) await loaded()
      return evaluate(...args)
    }
    page.screenshot = async (...args) => {
      await loaded()
      if (await evaluate(loading, true)) throw Error('The page still shows loading placeholders')
      return screenshot(...args)
    }
  }

  const launch = chromium.launch.bind(chromium)
  chromium.launch = async (options) => {
    const browser = await launch(options)
    const create = browser.newContext.bind(browser)
    browser.newContext = async (options) => {
      // The managed server, seed and browser must agree on calendar boundaries.
      // Leave manual captures free to exercise other time zones.
      const context = await create({
        ...options,
        ...(process.env.WM_QA === '1' ? { timezoneId: 'UTC' } : {}),
        storageState,
        serviceWorkers: 'block',
      })
      await context.route('**/*', (route) => {
        const { origin } = new URL(route.request().url())
        return origins.has(origin) ? route.continue() : route.abort()
      })
      const visits = { count: 0 }
      context.on('page', (page) => waitForContent(page, visits))
      if (process.env.ATLAS_RETURN === '1')
        await context.addInitScript((origin) => {
          if (location.origin !== origin || location.pathname !== '/en') return
          const key = 'wondermoney.review.visit'
          const record = JSON.parse(localStorage.getItem(key) || 'null')
          if (record?.scope)
            localStorage.setItem(key, JSON.stringify({ ...record, at: Date.now() - 31 * 86400000 }))
        }, process.env.ATLAS_WEB_ORIGIN)
      if (process.env.ATLAS_WEB_NATIVE_IDS === '1') return context
      await context.addInitScript((origin) => {
        if (location.origin !== origin || location.hostname !== '127.0.0.1') return
        const ids = new Map([
          ['Edit', 'edit'],
          ['Expand Food', 'expand-food'],
          ['Import transactions', 'import'],
          ['Open menu', 'row-menu'],
          ['Actions', 'actions'],
          ['Customize', 'customize'],
          ['Hide amounts', 'hide-amounts'],
          ['Open user menu', 'user-menu'],
          ['Show amounts', 'show-amounts'],
          ['Review payments', 'review-payments'],
        ])
        // A text match can be far below the fold. Reserve room for the sticky
        // bars and expose the heading only while the whole line is on screen.
        const headings = new WeakMap()
        const visibility = new IntersectionObserver((entries) => {
          for (const { target, intersectionRatio } of entries) {
            const id = headings.get(target)
            if (intersectionRatio === 1 && !target.dataset.testid) target.dataset.testid = id
            else if (intersectionRatio !== 1 && target.dataset.testid === id) delete target.dataset.testid
          }
        }, { threshold: 1, rootMargin: '-72px 0px -96px 0px' })
        function report(section, selector, name) {
          const root = document.querySelector('[data-testid="' + section + '"]')
          const row = root?.querySelector(selector)
          if (!row) return
          if (!row.dataset.testid) row.dataset.testid = 'atlas-' + name + '-row'
          const title = root.querySelector('h2')
          if (title && !headings.has(title)) {
            headings.set(title, 'atlas-' + name + '-visible')
            visibility.observe(title)
          }
        }
        function expose() {
          // Next mounts its route announcer on the client. Adding attributes
          // to server markup before this point causes React hydration errors.
          if (!document.querySelector('next-route-announcer')) return
          // Sankey renders the diagram and a narrow-screen table in the same card.
          const sankey = matchMedia('(min-width: 640px)').matches ? 'svg[role="img"]' : 'tbody tr'
          report('sankey-report', sankey, 'sankey')
          report('spending-by-category-report', 'li', 'spending')
          report('spending-vs-normal-report', 'tbody tr', 'normal')
          report('realized-gains', 'tbody tr', 'sales')
          report('closed-positions', 'tbody tr', 'closed')
          // Scrolling alone leaves the page's text as it was. This ID says the chart is in view.
          const forecast = document.getElementById('budget-forecast')?.closest('section')?.querySelector('figure')
          if (forecast && !headings.has(forecast)) {
            headings.set(forecast, 'atlas-forecast-visible')
            visibility.observe(forecast)
          }
          const normalMonth = document.getElementById('spending-vs-normal-month')
          if (normalMonth && !normalMonth.dataset.testid) normalMonth.dataset.testid = 'atlas-normal-month'
          const normalChart = document.querySelector('[data-testid="spending-vs-normal-report"] [data-chart]')
          if (normalChart && !normalChart.dataset.testid) normalChart.dataset.testid = 'atlas-normal-chart'
          const trade = document.querySelector('button[form="add-portfolio-transaction-form"]')
          if (trade && !trade.dataset.testid) trade.dataset.testid = 'atlas-submit-trade'
          for (const option of document.querySelectorAll('[role=option]:not([data-testid])')) {
            if (option.textContent.trim() === 'Card payment') option.dataset.testid = 'atlas-card-payment'
            if (option.textContent.trim() === 'Buy') option.dataset.testid = 'atlas-buy'
            if (option.textContent.trim().startsWith('Série F')) option.dataset.testid = 'atlas-series'
          }
          const submit = document.querySelector('button[form="add-account-transaction-form"]')
          if (submit && !submit.dataset.testid) submit.dataset.testid = 'atlas-submit-payment'
          for (const el of document.querySelectorAll('input[placeholder]:not([data-testid])')) {
            if (el.name === 'quantity') el.dataset.testid = 'atlas-quantity'
            if (el.name === 'settlementAmount') el.dataset.testid = 'atlas-amount'
            if (el.placeholder === 'Search or add a merchant') el.dataset.testid = 'atlas-merchant'
            if (['My Tech Stocks Portfolio', 'e.g. Everyday account'].includes(el.placeholder))
              el.dataset.testid = 'atlas-name'
          }
          const edited = document.querySelector('input[name="updatedAmount"]:not([data-testid])')
          if (edited) edited.dataset.testid = 'atlas-edit-amount'
          // The editor behind a question has a Cancel of its own.
          for (const button of document.querySelectorAll('[role=alertdialog] button:not([data-testid])'))
            if (button.textContent.trim() === 'Cancel') button.dataset.testid = 'atlas-question-cancel'
          for (const button of document.querySelectorAll(
            'button:not([data-testid]),button[data-testid^="atlas-"][aria-label],[role=menuitem]:not([data-testid])',
          )) {
            const label = button.getAttribute('aria-label') || button.textContent.trim()
            const id = ids.get(label) || (/^Search\b/.test(label) ? 'search' : null)
            if (id && button.dataset.testid !== 'atlas-' + id) button.dataset.testid = 'atlas-' + id
          }
        }
        new MutationObserver(expose).observe(document, {
          subtree: true,
          childList: true,
          attributeFilter: ['aria-label'],
        })
      }, process.env.ATLAS_WEB_ORIGIN)
      return context
    }
    return browser
  }
}

// Trazo 0.3.3 otherwise erases a test user's session at the start of each flow.
// Scope this launch setting to explicitly named disposable devices. The generated
// replay uses the same setting as the live capture. Leave signed-out suites clean.
const deviceIndex = process.argv.indexOf('--device')
if (
  run &&
  deviceIndex > 0 &&
  process.env.ATLAS_FIXTURE_DEVICES?.split(',').includes(process.argv[deviceIndex + 1])
) {
  const { registerHooks } = require('node:module')
  const { realpathSync } = require('node:fs')
  const { pathToFileURL } = require('node:url')
  const target = pathToFileURL(realpathSync(entry)).href
  const { readFileSync } = require('node:fs')
  const { dirname, join } = require('node:path')
  const pkg = JSON.parse(readFileSync(join(dirname(entry), 'package.json'), 'utf8'))
  if (pkg.name !== '@sivefunc/trazo' || pkg.version !== '0.3.3')
    throw Error('Recheck the Trazo launch options for this version')
  registerHooks({
    load(url, context, next) {
      const loaded = next(url, context)
      if (url !== target) return loaded
      const source = Buffer.from(loaded.source).toString()
      const launch = 'return { launchApp: { appId, clearState: true, permissions } };'
      if (source.split(launch).length !== 2) throw Error('Review the installed Trazo launch options')
      return {
        ...loaded,
        source: source.replace(
          launch,
          launch.replace(
            'true',
            process.env.ATLAS_FOREGROUND === '1' ? 'false, stopApp: false' : 'false',
          ),
        ),
      }
    },
  })
}
