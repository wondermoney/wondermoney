# @wondermoney/react-email

The API's email templates, written with [React Email](https://react.email). Each template
exports a render function that returns `{ subject, preheader, html, text }`; the API supplies
validated props and sends the result. Templates do not query, schedule or send anything.

A private workspace package: the API depends on it as `workspace:*`.

```bash
pnpm --filter @wondermoney/react-email dev          # preview the templates in the browser
pnpm --filter @wondermoney/react-email run check    # type-check, render every template, check the library
pnpm --filter @wondermoney/react-email build:lib    # compile dist/ for the API
```

Renderers require absolute `http(s)` URLs for every link and reject incomplete props, so a
broken email fails loudly instead of being sent. The preview data in `PreviewProps` is
fictional and only for previews.

Every template owns its copy in English, Portuguese, Spanish, Italian, French and German (the team's
internal alerts are English only); the API passes facts such as names, formatted amounts, dates and
links, never words. Every email has a preview in `emails/`, in English, with a Portuguese one
for each account email; `pnpm --filter @wondermoney/react-email export` writes every preview in
all six languages to `out/`. `snapshots/` holds what each preview sends (subject, preheader and
plain text) in every language; the check fails when it drifts, and
`pnpm --filter @wondermoney/react-email snapshots` rewrites it after an intended change.
