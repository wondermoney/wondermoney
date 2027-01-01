# Contributing to WonderMoney

Thanks for helping. WonderMoney is a free, open-source, self-hostable personal finance
app, and contributions of every size are welcome: bug reports, fixes, translations,
documentation and features.

## Before you start

- **Questions:** ask in [Discussions](https://github.com/wondermoney/wondermoney/discussions),
  which is also the place for open-ended ideas. The [documentation](https://docs.wonder.money)
  covers using WonderMoney and [running your own instance](https://docs.wonder.money/en/docs/self-hosting).
- **Bugs:** [open an issue](https://github.com/wondermoney/wondermoney/issues/new/choose)
  with steps to reproduce, what you expected and what happened. Never include real
  financial data, credentials or tokens.
- **Features:** open an issue to discuss it first, so nobody spends a weekend on
  something that does not fit.
- **Security issues:** do not open an issue; follow [SECURITY.md](SECURITY.md) and report
  it privately.

## Finding something to work on

- The public [roadmap](https://github.com/orgs/wondermoney/projects/1) groups the epics and
  issues into Now, Next and Later. Maintainers move items as plans change.
- Issues labelled [`good first issue`](https://github.com/wondermoney/wondermoney/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22)
  are small and self-contained, a good way to learn the codebase.
- Issues labelled [`help wanted`](https://github.com/wondermoney/wondermoney/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22help%20wanted%22)
  are well defined and ready for anyone to pick up.
- Issues labelled [`ready-for-agent`](https://github.com/wondermoney/wondermoney/issues?q=is%3Aissue%20is%3Aopen%20label%3Aready-for-agent)
  are fully specified, so you can start straight away, by hand or with AI help (see
  [Using AI](#using-ai)). Issues labelled [`ready-for-human`](https://github.com/wondermoney/wondermoney/issues?q=is%3Aissue%20is%3Aopen%20label%3Aready-for-human)
  need a person's judgment, such as a product decision or a third-party account.
- To claim an issue, comment on it before you start, so two people don't do the same work,
  and ask there if anything is unclear. If an issue has gone quiet after someone claimed it,
  feel free to ask whether it is still being worked on.

## Before large or core changes

Some areas hold everyone's data: accounts, transactions, budgets, bank sync, households,
auth and database migrations. A change there needs an issue with an agreed approach before
you write code. Open the issue, or comment on an existing one, and wait for a maintainer to
agree. This saves you a rewrite.

Small fixes, documentation and translations don't need this. Open the pull request directly.

## Getting set up

This is one repository for everything: the API, the web and mobile apps, the docs and
marketing sites and two small packages (see the [README](README.md)). You need Node 26, pnpm
(`npm install -g corepack && corepack enable`; Node 26 no longer bundles corepack) and Docker.

```bash
pnpm install
pnpm build:lib                          # the workspace packages the API imports
pnpm --filter @wondermoney/api bootstrap  # local .env, Postgres in Docker, migrations, seed data
pnpm dev:api                            # then pnpm dev:web, dev:mobile, dev:docs or dev:landing
```

Before opening a pull request, run the checks. Turborepo only re-runs what your change
touches:

```bash
pnpm type-check && pnpm lint && pnpm test
```

If you changed `apps/api` or `packages/shared`, also run the oracles, which check the money
arithmetic against generated cases:

```bash
pnpm --filter @wondermoney/shared test:oracles && pnpm --filter @wondermoney/api test:oracles
```

Each app's README covers its own details. For the API in particular: migrations change the
schema only (data goes in seeders), and `.env` must point at a local database.

## Making a change

1. Fork the repository and create a branch from `develop`, the default branch. Open the
   pull request against `develop` too: `main` only receives release pull requests from `develop`.
2. Keep the change focused: one fix or feature per pull request.
3. Add or update tests for behaviour you change. A good test fails for a reason a user
   would care about; it asserts outcomes, not implementation details.
4. Make sure the checks pass locally (see above); CI runs the same ones for the packages
   you changed. An approved pull request goes through a merge queue, which runs them again on top
   of `develop`, with the API's database tests, and merges it.
5. Use a [Conventional Commits](https://www.conventionalcommits.org) subject, such as
   `fix(budget): keep rollover when a category is renamed`.
6. Open a pull request describing what changed and why, with screenshots for UI changes.
   The [pull request template](.github/pull_request_template.md) lists what to include.

If `develop` moves on while you work, rebase your branch onto it and force-push:
`git fetch upstream && git rebase upstream/develop`, where `upstream` is this repository.

User-facing text goes through the translation files; please don't hardcode strings. The
web app, the mobile app, the emails and the API's own text speak English, Portuguese, Spanish,
Italian, French and German. Every key must exist in all of an app's locales with the same ICU
placeholders (`{name}`, plural and select arguments). Every documentation page and `meta.json`
entry must exist in `en`, `pt` and `es`; Italian, German and French are
being added [page by page](#italian-german-and-french-documentation). CI enforces this: the web and mobile i18n tests, the email copy check, the API's copy
test and the docs locale-parity check fail with the locale, file and key to fix. If you can't
translate, add the English text to every locale and say so in the pull request.

Portuguese copy is European Portuguese (pt-PT) and addresses the reader as **tu**, in the
web app, the mobile app, emails, the docs and the marketing site. Write the verb in the
second person singular, the possessive as teu/tua and the pronoun as te/ti/contigo; never
"você" or the formal third person:

| Not this | This |
|---|---|
| Introduza o seu email | Introduz o teu email |
| Tem a certeza de que pretende eliminar esta conta? | Tens a certeza de que queres eliminar esta conta? |
| Clique em Guardar para continuar | Clica em Guardar para continuar |
| Não feche esta janela | Não feches esta janela |
| Enviamos-lhe uma ligação | Enviamos-te uma ligação |

Buttons and menu items stay in the infinitive ("Guardar", "Adicionar conta"), and "seu/sua"
is still right for someone else's things ("{name} convidou-te para o seu agregado"), as is
"vocês" for more than one person. The
legal pages (terms, privacy, cookies) keep their formal "o utilizador" register, and
Brazilian Portuguese, if it is ever added, uses "você". The web, mobile and email checks
fail on "você" and on formal imperatives such as "Clique" or "Introduza" in pt copy.

The product is masculine: "o WonderMoney", "no WonderMoney", never "a WonderMoney" or "na
WonderMoney". A feminine noun before the name is fine ("a tua conta WonderMoney"). The same
checks, and the API's lint, fail on the feminine.

Spanish copy also addresses the reader as **tú** ("Introduce tu email", "Ábrelo con
7-Zip"), never as "usted" ("Introduzca su email", "Ábralo").

Italian copy addresses the reader as **tu**, never "Lei" or the formal third person, and
addresses them without a gender: a word that would agree with the reader is rephrased.

| Not this | This |
|---|---|
| Inserisca la Sua email | Inserisci la tua email |
| Benvenuto in WonderMoney | Ti diamo il benvenuto in WonderMoney |
| Sei pronto per iniziare? | Puoi iniziare quando vuoi |
| Sei sicuro di voler eliminare questo conto? | Vuoi davvero eliminare questo conto? |

Buttons and menu items use the same tu imperative ("Salva", "Elimina", "Aggiungi conto").
Placeholders and plurals follow the English message: the same ICU arguments, and
`one`/`other` (web) or `_one`/`_other` (mobile) wherever English has them. Numbers, amounts
and dates come from `Intl` in the Italian locale (`it`, which formats as `it-IT`), never
by hand. The mobile app
keeps the web app's Italian terms (`apps/web/messages/it`), and the web and mobile
`it-form-of-address` tests enforce the form of address.

French copy addresses the reader as **vous**, never "tu", and without a gender: a word that
would agree with the reader is rephrased, never written "prêt(e)" or "prêt·e".

| Not this | This |
|---|---|
| Saisis ton e-mail | Saisissez votre e-mail |
| Êtes-vous sûr de vouloir supprimer ce compte ? | Voulez-vous vraiment supprimer ce compte ? |
| Vous êtes connecté(e) | Connexion réussie |
| Prêt à commencer ? | Commencez quand vous voulez |
| Veuillez saisir un montant valide | Saisissez un montant valide |

- **Written for French readers, as short as the English.** Translate what the sentence does, not
  its words. Leave out "Veuillez", and reword a sentence that grows by more than a third.
- **Buttons and menu items use the infinitive** ("Enregistrer", "Supprimer", "Ajouter un compte").
  Sentences that tell the reader what to do use the vous imperative ("Ajoutez un compte pour
  commencer").
- **Sentence case** in titles, buttons and labels: "Vue d’ensemble", not "Vue d’Ensemble". Months
  and weekdays are lower case, and capitals keep their accents ("Épargne", "À vérifier").
- **Punctuation.** A narrow no-break space (U+202F) goes before `;`, `:`, `!` and `?` and inside
  « », and quotations use « ». Use the curly apostrophe (’): a straight one starts a quoted
  passage in ICU messages, so `l'{name}` prints "l{name}". The ellipsis is one character (…), with
  no space before it. A dash between clauses becomes a comma, a colon or a new sentence.
- **Numbers, amounts and dates** come from `Intl` in the French locale (`fr`, which formats as
  `fr-FR`), never by hand: "1 234,56 €", "15 %", "28 décembre 2026", "14:30". Where a message
  writes the sign itself, put a no-break space (U+00A0) before `%` and `€` (`{percent} %`). `Intl`
  writes "1 janvier"; that is accepted in the apps, and the emails write "1er janvier".
- **Plurals** have `one` and `other` as in English, and French uses `one` for 0 as well: write
  `=0` when zero needs its own words, and never write the digit 1 in the `one` branch (use `#`).
- **Elision and gender around a placeholder.** The value can start with a vowel or be of either
  gender, so write "le compte {name}" or "Compte : {name}", not "de {name}" or "du {name}".
- **Terms** are in [docs/french-terms.md](docs/french-terms.md), taken from the marketing site's
  French. The web app, the mobile app, the emails and the API all use them; add a term there
  before using a new one.
- The legal pages are not in French: a French account gets the English ones, and the link says so
  ("en anglais"). So does a link to a docs page that is [not in French
  yet](#italian-german-and-french-documentation).

The email check and the API's copy test fail on "tu", on "(e)" and "·e" forms, on a straight
apostrophe and on a missing narrow no-break space. The `fr-form-of-address` tests
of the web app, the mobile app and the docs do the same for `apps/web/messages/fr`, `fr.json` and
the French pages.

German copy addresses the reader as **Sie**, never "du", and without a gender: a word that would
name the reader's gender is rephrased, never written "Nutzer:in" or "Nutzer/in", nor as a
masculine meant for everyone ("der Nutzer"). "Sie", "Ihr" and "Ihnen" always take a capital.

| Not this | This |
|---|---|
| Gib deine E-Mail-Adresse ein | Geben Sie Ihre E-Mail-Adresse ein |
| Bitte geben Sie einen gültigen Betrag ein | Geben Sie einen gültigen Betrag ein |
| Sind Sie sicher, dass Sie dieses Konto löschen möchten? | Dieses Konto löschen? |
| Sie sind jetzt Nutzer von WonderMoney | Ihr WonderMoney-Konto ist bereit |
| Als Eigentümer können Sie Mitglieder einladen | Sie können Mitglieder einladen |

- **Written for readers in Germany, as short as the English.** Translate what the sentence does,
  not its words, and reword a sentence that grows by more than a third. Prefer a verb to a noun
  built from one ("Bank verbinden", not "Herstellung der Bankverbindung").
- **Buttons and menu items end in the infinitive** ("Speichern", "Konto hinzufügen"). Sentences
  that tell the reader what to do use the Sie imperative ("Fügen Sie ein Konto hinzu"). Leave out
  "Bitte" unless the app really asks for a favour.
- **Capitals.** Nouns take one everywhere. Titles, buttons and labels start with a capital and
  otherwise follow the sentence: "Zu prüfen", "Ohne Kategorie", never "Zu Prüfen".
- **Compounds must fit a narrow phone (320 px).** Take the shorter everyday word ("Abo",
  "Kartenabrechnung"), or split the compound ("Verlauf der Synchronisierung"). A compound with a
  name or an abbreviation takes a hyphen at every joint ("WonderMoney-Konto", "API-Token",
  "Enable-Banking-Schlüssel"). A soft hyphen (U+00AD) is the last resort: only in a label of the web
  or mobile app that was seen to overflow and has no shorter word, at the main joint, and written
  `\u00AD` in the JSON file so that it shows. Never in an email, a push, an accessible label or
  anything people search or copy.
- **Punctuation.** Quotations use „…“ and, inside one, ‚…‘. Never put a straight apostrophe in an ICU
  message: it starts a quoted passage and swallows the placeholder after it. German rarely needs
  one; where it does, use ’. The ellipsis is one character (…), with no space before it when it
  stands for work in progress ("Wird geladen…"). A dash between clauses becomes a comma, a colon or a
  new sentence. Put the comma German needs before a subordinate clause ("Wählen Sie, was Sie sehen
  möchten"), and none after an opening phrase ("Im März haben Sie …"), as English would.
- **Numbers, amounts and dates** come from `Intl` in the German locale (`de`, which formats as
  `de-DE`), never by hand: "1.234,56 €", "15 %", "30. Dezember 2026", "14:30". Where a message writes
  the sign itself, put a no-break space (U+00A0) before `%` and `€` (`{percent} %`), and inside
  "z. B.".
- **"Sie" and "Ihre" mean the reader.** Never start a sentence with either when it means a thing or
  another person, because the capital makes it read as the reader: "Die Bankanbindungen dieser
  Person werden getrennt", not "Ihre Bankanbindungen werden getrennt". Repeat the noun, or join the
  two sentences.
- **Case and gender around a placeholder.** The value can have any gender and can't be declined, so
  nothing around it may depend on it: write "das Konto {name}" or "Konto: {name}", never "der {name}",
  "{name}s Haushalt" or "Ihre {name}". A person's name takes "von" ("der Haushalt von {name}"). A
  value that is itself a word ("Monat", "Umbuchung") goes after a colon, or gets a message for
  each value.
- **Plurals** have `one` and `other` as in English, and zero is `other` ("0 Konten"). Put the whole
  noun phrase in each branch, because the case changes the plural ("3 Tage", but "vor 3 Tagen"), and
  the verb too ("1 Transaktion ist", "2 Transaktionen sind").
- **Terms** are in [docs/german-terms.md](docs/german-terms.md), taken from the marketing site's
  German. The web app, the mobile app, the emails and the API all use them; add a term there
  before using a new one.
- The legal pages are not in German: a German account gets the English ones, and the link says so
  ("auf Englisch"). So does a link to a docs page that is [not in German
  yet](#italian-german-and-french-documentation).

The email check and the API's copy test fail on "du" and its forms, on "Nutzer:in" and the like, on
"Bitte", on straight and English quotation marks, on "Email", on a dash between clauses and on a
missing no-break space before `%` and `€`. The `de-form-of-address` tests of the web app,
the mobile app and the docs do the same for `apps/web/messages/de`, `de.json` and the German pages.

### Italian, German and French documentation

A docs page that is not in Italian, German or French yet shows the English one with a notice, so a
missing page under `apps/docs/content/docs/it`, `de` or `fr` is fine. A page that is there must say what the
English one says: change them in the same pull request, or delete the translated one until it is
translated again. `node scripts/check-locale-parity.mjs` (part of the docs lint) compares them section by
section.

- Every heading carries the English page's anchor, so a link works whether or not the page it
  goes to is translated: `## Prima di iniziare [#before-you-start]`.
- An Italian, German or French `meta.json` has only a `title`. The section follows the English page order.
- Button and menu names are the app's own (`apps/web/messages/it`, `de` and `fr`).
- When a page an app link goes to becomes available in German or French, take "(auf Englisch)" or
  "(en anglais)" out of that link's label.
- The legal pages are in none of these languages: link to the English ones and say that they are in English.

## Changing a screen or journey

Find the user task in the [screen and journey catalog](.atlas/COVERAGE.md). Update the
affected [Atlas module](.atlas/README.md) in the same PR when routes, actions, fixtures
or expected states change. Check the web and native variants. Describe what you verified
and any missing coverage. Keep local credentials, capture evidence and design files out of Git.

## Shipping a feature behind preview features

A feature that is not ready for everyone can ship behind the per-user preview toggle
instead of living on a long branch. The API route returns 404 for users without the flag,
and the web and mobile entry points are hidden for them. Anyone can turn it on in
Settings to try it. [docs/preview-features.md](docs/preview-features.md) covers the
preference store, the API middleware, the client hooks and the tests.

## Using AI

You may use AI tools. We review your contribution, not the tool, and you own it:

- You chose the approach and understand it.
- You ran the change and the checks yourself.
- It stays within the issue's scope.
- You can answer review questions about it.

The same goes for issues. Describe what you did and what you saw. Don't paste a model's scan
of the code, or findings you haven't checked yourself.

A pull request or issue that doesn't meet this may be closed without a detailed review.
You're welcome to reopen it once it does.

## Money, tenancy and auth

A bug here can get someone's money wrong or show it to the wrong person, so the bar is higher.

- **Write the failing test first**, then the fix. This covers amounts and balances, household
  scoping, account privacy and sign-in.
- **Use the existing amount helpers.** In the API, money arithmetic goes through
  [`apps/api/src/utils/money.ts`](apps/api/src/utils/money.ts); typed or imported amounts are
  read with `@wondermoney/shared/decimal`. Don't add or round amounts as plain numbers.
- **Scope every query to the household.** ORM queries get the household filter
  automatically. Raw SQL, Kysely and query-builder queries skip it, so they need explicit
  household and account-privacy conditions. Add a test that another household's data stays out.

## Merge queue (maintainers)

`gh pr merge <n> --auto` puts a pull request in
[`develop`'s merge queue](https://github.com/wondermoney/wondermoney/queue/develop) once its
checks pass. The queue is the "develop: merge queue" ruleset. It merges on the "Type-check,
lint, test and build" check, which `.github/workflows/ci.yml` reports through its `merge_group`
trigger: rename that job and the ruleset together. A pull request that fails in the queue is
taken out; fix it and queue it again. If the queue itself is stuck, an admin can merge past it.

## Releasing (maintainers)

There is no fixed release cadence: a release ships when enough has landed on `develop`, and a
patch release when a security or data bug needs it.

1. Use the open pull request titled "Release: develop → main". A workflow
   (`.github/workflows/release-pr.yml`) opens it on a push to `develop` and keeps its list of
   changes current; if there is none, open one from `develop` into `main`.
2. Its required check comes from CI's run on `develop`'s head commit. If it is missing or the
   nightly run failed, run CI on `develop` again (Actions, CI, Run workflow).
3. Merge it with a merge commit; squash and rebase merges are blocked on `main`. Merging
   deploys production.
4. Optionally, tag the release to publish the self-hosting images and notes:
   `gh release create vX.Y.Z --target main --generate-notes`. The tag also runs
   `.github/workflows/publish-images.yml`, which builds the images and attaches `install.sh` and
   its SHA-256 checksum to the release: that is what the one-line install in
   `apps/api/deploy/selfhost/README.md` downloads. It also publishes the Helm chart, with the
   release's version, to `oci://ghcr.io/wondermoney/charts/wondermoney`. To edit the notes
   before anyone sees them, create the release as a draft instead (see
   [Release notes](#release-notes)).
5. Once that workflow has published the images, bump the Render Blueprint in a pull request
   against `develop` (the one that adds the "What's new" page will do): set the three image tags
   in [`render.yaml`](render.yaml) (`wondermoney-api`, `wondermoney-worker`, `wondermoney-web`)
   to the new version, without the `v`. Not before: a Render instance whose Blueprint has Auto Sync
   on can pick up the new tag as soon as it reaches `develop`, which the "Deploy to Render" button
   deploys from. CI's "API extras" job warns on every run while the tag is behind the latest
   release, and fails if it names no release. The same check fails a pull request that makes a
   setting required without adding it to `render.yaml`
   (`pnpm --filter @wondermoney/api render:check`).

## Release notes

Each tagged release has notes on GitHub and a "What's new" page on the docs site. Whoever
writes them follows these steps.

1. **Label pull requests as they merge.** [`.github/release.yml`](.github/release.yml) groups
   GitHub's generated notes by label, and a pull request goes into the first section that
   matches one of its labels:

   | Label | Section |
   |---|---|
   | `security`, `privacy` | Security and privacy |
   | `self-hosting` | Self-hosting |
   | `translations` | Translations |
   | `enhancement` | Features |
   | `bug` | Fixes |
   | `documentation` | Documentation |
   | `dependencies` (Dependabot adds it) | Dependencies |
   | any other, or none | Other changes |

   The title's Conventional Commits type is a guide: `feat` is `enhancement`, `fix` is `bug`.
   Area labels such as `api`, `web` and `mobile` pick no section. A pull request labelled
   `skip-release-notes` is left out, and so is the "Release: develop → main" pull request.
2. **Generate a draft** once the release pull request is merged:
   `gh release create vX.Y.Z --target main --generate-notes --notes-start-tag vA.B.C --draft`,
   where `vA.B.C` is the previous release. A draft creates no tag yet, so nothing is published.
3. **Edit the draft** for the people who run and use WonderMoney. Start with an
   **Upgrading** section: migrations (and whether to back up first), new or changed
   settings, and commands to run after updating, or "Nothing to do" when there are none.
   Then rewrite the grouped lists in plain terms, referencing issues or pull requests, and
   drop entries nobody outside the project would notice.
4. **Credit contributors.** GitHub's "New Contributors" list names only first-time
   contributors, and rewriting the lists drops the "by @author" on each line. Print a
   "Thanks to" section that names every pull request author, with first-time contributors
   marked, and paste it at the end of the notes:

   ```bash
   .github/scripts/release-thanks.sh vX.Y.Z vA.B.C
   ```

   It reads the same generated notes, so it credits exactly the pull requests in the draft.
5. **Publish the draft.** That creates the tag, which runs `publish-images.yml` (see
   [Releasing](#releasing-maintainers)).
6. **Add the "What's new" page** in a pull request against `develop`: the same release in
   user-facing words, in English, Portuguese and Spanish. Save it as
   `apps/docs/content/docs/<locale>/whats-new/vX-Y-Z.mdx` for each of `en`, `pt` and `es`,
   and list `vX-Y-Z` right after `index` in each locale's `whats-new/meta.json`, so the
   newest release comes first. Start from this template:

   ```mdx
   ---
   title: WonderMoney X.Y.Z
   description: One sentence on what this release changes for people who use it.
   ---

   [Release notes on GitHub](https://github.com/wondermoney/wondermoney/releases/tag/vX.Y.Z)

   ## Upgrading

   {/* Self-hosters: migrations, new or changed settings, commands to run. Otherwise
   "Nothing to do." Link to the self-hosting pages rather than repeating them. */}

   ## New

   {/* One line per change people will notice, starting with what they can now do. */}

   ## Fixes

   ## Thanks to

   {/* The output of .github/scripts/release-thanks.sh, as on GitHub. */}
   ```

   In Portuguese the headings are "Atualizar", "Novo", "Correções" and "Agradecimentos"; in
   Spanish, "Actualizar", "Nuevo", "Correcciones" and "Agradecimientos". Leave out a section
   with nothing in it, except Upgrading.
7. **Move the pinned version** in the same pull request, now that the images and the chart
   exist for it: the three image tags in `render.yaml`, and the release named in
   `apps/docs/content/docs/<locale>/self-hosting/kubernetes.mdx` and `install.mdx` (the
   `--version` and `--branch` examples) for each locale. The examples in
   `apps/api/deploy/selfhost/README.md` and `install.sh` follow.
   Also update the released image examples in `deploy/aio/README.md`,
   `deploy/railway/docker-compose.yml`, `deploy/railway/README.md`,
   `deploy/pikapods/README.md` and each locale's `self-hosting/managed-hosting.mdx`.
   Once a Railway template or PikaPods listing exists, coordinate its image update too;
   a repository change alone does not update a provider's template. Publish and check the
   images before changing any provider template to use them.
   Set `version` in [`server.json`](server.json), the MCP Registry entry, to the same release:
   CI's "API extras" job fails while it differs from the tags in `render.yaml`
   (`pnpm --filter @wondermoney/api mcp-registry:check`).
8. **Check the MCP Registry publish.** Merging that pull request starts
   `.github/workflows/mcp-registry-publish.yml`, which publishes `server.json` and checks that the
   registry lists the new version as the latest. If it fails, run it again from Actions, or
   publish by hand ([docs/mcp-directories.md](docs/mcp-directories.md)).

## Leak check

CI's "Leak check" job keeps secrets and private details out of this public repository. It
runs [gitleaks](https://github.com/gitleaks/gitleaks) over your pull request's commits
(`.gitleaks.toml`), and greps the tree, the lines your commits add and their messages for the
patterns in `.github/leak-patterns.txt`: internal ticket ids, personal paths such as home
directories, IP addresses outside the loopback, private and documentation ranges, and the like.
A hit fails the "Type-check, lint, test and build" check and prints `file:line`. To run it
locally (gitleaks from your package manager):

```bash
gitleaks git . --config .gitleaks.toml --log-opts="origin/develop..HEAD"
.github/scripts/leak-check.sh origin/develop..HEAD
```

If it flags something real, remove it and rewrite the commit that added it (`git rebase -i`,
then force-push your branch): history is public too. If it is a false positive:

- **Example values:** use obviously fake ones, such as an RFC 5737 address (`192.0.2.1`,
  `198.51.100.1`, `203.0.113.1`) or a key like `test-key`, rather than allowlisting.
- **Otherwise:** say so in the pull request. The fix is a narrower pattern in
  `leak-patterns.txt`, an exact match in `.github/leak-allow.txt`, or an allowlist entry in
  `.gitleaks.toml` that names the exact value, never a whole file or rule.

## License

By contributing you agree that your contribution is licensed under this repository's
license (see [NOTICE](NOTICE) and [LICENSE](LICENSE): AGPL-3.0 for the apps, MIT for
`packages/*`, CC BY 4.0 for the documentation text). You keep the copyright on your work.

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
