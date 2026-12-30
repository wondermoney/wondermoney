// Loaded after Atlas's loopback and storage controls, before Trazo opens a page.
// Never copy the tree or session to the published result. Fail closed if an
// owned session value appears as rendered text or an input value.
const { createRequire } = require('node:module')
const { chromium } = createRequire(process.argv[1])('playwright')
const launch = chromium.launch.bind(chromium)
chromium.launch = async (options) => {
  const browser = await launch(options)
  const create = browser.newContext.bind(browser)
  browser.newContext = async (options) => {
    const context = await create(options)
    context.on('page', (page) => {
      const screenshot = page.screenshot.bind(page)
      page.screenshot = async (options) => {
        if (new URL(page.url()).origin !== process.env.ATLAS_WEB_ORIGIN) throw Error('Unexpected origin')
        const text = await page.locator('body').innerText()
        const fields = await page
          .locator('input, textarea')
          .evaluateAll((nodes) => nodes.map((n) => n.value))
        const rendered = [text, ...fields].join('\n')
        const cookies = await context.cookies()
        if (
          cookies.some(({ value }) => value.length >= 12 && rendered.includes(value)) ||
          /(?:bearer\s+|session_token=|eyJ[a-z0-9_-]+\.)/i.test(rendered)
        )
          throw Error('Sensitive content')
        return screenshot({
          ...options,
          caret: 'hide',
          mask: [
            page.getByText(/\S+@\S+\.\S+/),
            page.locator('input[type=email], input[type=password], input[autocomplete=one-time-code]'),
          ],
          maskColor: '#555555',
        })
      }
    })
    return context
  }
  return browser
}
