---
name: app-screenshots
description: Captures screenshots of the WonderMoney web app and the iOS and Android apps from a seeded local stack, has them design-reviewed, and publishes them as one gallery with web and mobile side by side. Use when asked for screenshots, a visual audit, a web and mobile parity check, or to update the screenshot gallery.
---

# App screenshots

One run captures the **same screens on every platform**, so the set can be compared screen by
screen. The screens are listed in [`screens.md`](screens.md).

## Steps

1. **Local stack with seeded data.** Screenshots come from a local database only; nothing here
   connects to staging or production.
   - API: in `apps/api`, `pnpm bootstrap` (local Postgres on 5434, migrations, the development
     seed with its demo account), then confirm the target with `grep -E '^DB_' .env` before
     starting it. `apps/api/README.md` has the seeded accounts and their passwords.
   - Start `pnpm dev:api` and `pnpm dev:web` from the root, and the worker when a screen needs
     background work.
   - Sign in as the demo account. A screen the seed leaves empty is captured empty and listed
     in the report as **thin data**, with what the seed would need.

2. **Capture web** with the browser tools of this session, or the `agent-browser` CLI the way
   `apps/web/scripts/e2e-smoke-agent-browser.sh` drives it. For every screen in `screens.md`:
   desktop at 1440 wide and phone at 390 wide, in light and in dark.

3. **Capture mobile** on the iOS simulator and the Android emulator, with the Expo tooling
   under Node 24 (`apps/mobile/.nvmrc`). Point the app at the local API from its sign-in
   screen. For every screen, in light and in dark:

   ```bash
   # iOS
   xcrun simctl ui <udid> appearance dark            # or light
   xcrun simctl openurl <udid> "wondermoney://<route>"
   xcrun simctl io <udid> screenshot <file>.png
   # Android
   adb shell cmd uimode night yes                    # or no
   adb shell am start -a android.intent.action.VIEW -d "wondermoney://<route>"
   adb exec-out screencap -p > <file>.png
   ```

   Wait for the data to load before each capture; a spinner or skeleton is a failed capture.
   Screens reached only by a tap (sheets, menus, forms mid-edit) are driven by hand.

4. **Name** the files `<platform>/<theme>/<nn>-<screen>.png`, with `web-desktop`, `web-phone`,
   `ios` and `android` as platforms and the number and name from `screens.md`, in the
   session's scratch directory. Screenshots never enter the repository.

5. **Review.** Dispatch one `design-reviewer` agent per platform, in parallel, each with its
   directory and the web set for parity. Their findings go into the gallery and the report.

6. **Publish the gallery** as an Artifact: one section per screen, the platforms side by side,
   a light and dark switch, the reviewer's findings under each screen, and a summary of
   findings by severity at the top. Look for the existing gallery first (the Artifact tool's
   list action) and update it, so its link stays the same.

## Store screenshots

The App Store and Google Play set (issue #795) is a different run: raw mobile screens for a
story, captioned and framed afterwards, never published as the gallery.

- **Data.** On the local database, after the development seed, `pnpm screenshots:seed:dev --
  --locale <en|pt-PT|es|it>` in `apps/api` builds the household (Ana and Rui, Portuguese
  merchants, budgets just under their limits, a goal about half way, bank connections, pending
  changes from an MCP client). Sign in as `ana@example.com`. Rerun it with each language before
  that language's captures: it names the household's own accounts, goals and budget in it.
  Late in the month gives the fullest budgets.
- **Budgets frame early in the month.** The seed fits the budget limits to the spending of the
  month of `--as-of-date` (default today), so in the first days of a month most categories show
  nothing spent. Then capture frame 03 from a second database seeded as of the last day of the
  previous month, and every other frame from today's: `createdb` a second database in the same
  throwaway Postgres, run `migrate:dev`, `seed:dev` and `screenshots:seed:dev -- --locale <l>
  --as-of-date <YYYY-MM-DD>` with `DB_DATABASE=<name>` in the environment (it wins over
  `.env`), restart the API with the same variable, sign in again and open
  `budgets/<budgetId>/<year>/<previous month>`. Home's "This month" stays on today's database:
  with the earlier one it shows no budget. Relaunch the app after each reseed, or it shows the
  budget's name from before. The status bar keeps today's date; `simctl status_bar --time` sets
  only the time.
- **Builds.** Release builds, so no developer overlays: `apps/mobile/.env.local` with
  `EXPO_PUBLIC_APP_ENV=local`, `EXPO_PUBLIC_API_BASE_URL=http://localhost:3001` and a
  placeholder `phc_` key (keeps the session out of analytics); `expo run:ios --configuration
  Release`, and on Android `gradlew :app:assembleRelease` after `expo prebuild` with
  `android:usesCleartextTraffic="true"` added to the generated manifest, then
  `adb reverse tcp:3001 tcp:3001`. Gradle does not notice a changed `.env.local`: rerun
  `createBundleReleaseJsAndAssets` with `--rerun`.
- **Devices.** iPhone 6.9" (iPhone 17 Pro Max), iPad 13" (iPad Pro 13-inch), an Android
  phone of 1080×2400 or more, and a 10" Android tablet if an AVD exists. Status bar:
  `xcrun simctl status_bar <udid> override --time 9:41 --batteryState discharging
  --batteryLevel 100`; Android demo mode (`settings put global sysui_demo_allowed 1`, then the
  `com.android.systemui.demo` broadcasts).
- **Language.** Settings → Appearance → Language in the app; its entries are endonyms
  (`Português (Portugal)`, `Español`, `Italiano`, `Français`, `English`), so they can be tapped by label
  in every language. The choice is kept on the device, so it survives a reseed or a switch of
  database.
- **Intro frames (08, 08b) per language.** The intro shows only on a device nobody has signed
  in on, a fact kept in the keychain: sign out, terminate the app, run `xcrun simctl keychain
  <udid> reset`, launch it and open `wondermoney://welcome`. The reset also clears the app's
  language, and the intro has no language picker, so set the simulator's own language before
  each language's intro and relaunch the app: `xcrun simctl spawn <udid> defaults write -g
  AppleLanguages -array pt-PT` (and `AppleLocale pt_PT`; `es-ES`, `it-IT`, `en-US` likewise).
  Capture all the signed-in frames first, and put the simulator's language back afterwards.
- **Frames**, in order, light mode, per device and language, plus frame 1 in dark in English:

  | No | Frame | Mobile route |
  |---|---|---|
  | 01 | home | `(tabs)` |
  | 02 | bank-sync | `more/banking` |
  | 03 | budgets | `budgets/<budgetId>/<year>/<month>` |
  | 04 | spending | `reports/spending-by-category`, date range "Last month" |
  | 05 | goals | `goals` |
  | 06 | household | `settings/household` |
  | 07 | ai-client | `more/pending-changes` |
  | 08 | privacy | the intro's privacy step (signed out: Get started, then Continue) |
  | 08b | welcome | the intro's first screen (signed out), for the free and open source frame |

- **Deep links on iOS.** `simctl openurl` sometimes shows an "Open in WonderMoney?" prompt.
  Tap its Open button only when it is showing (check for its blue in a screenshot): a blind
  tap lands on the screen underneath.
- Files go to `<scratch>/store-shots/<device>/<locale>/<nn>-<frame>.png`, never the repository.

### Compose the store images

`apps/mobile/store-screenshots/compose.mjs` turns the raw captures into the store images:
the brand violet, the caption at the top, the capture in a plain device frame. Captions for every
frame and language are in `apps/mobile/store-screenshots/captions.json` (short, no exclamation
marks, pt-PT with tu; a second sentence is drawn in lavender). Edit captions there, not in the
script.

```bash
pnpm --filter @wondermoney/mobile store:compose \
  --in <scratch>/store-shots --out <scratch>/store-composed   # [--locale it] [--target …]
```

Give absolute paths: the script runs in `apps/mobile`. French has captions, but
`screenshots:seed` names nothing in French yet: until it does, pass `--locale` for the languages
you captured. A run filtered with `--locale` or
`--target` rewrites `index.html` with only what it composed.

It writes `<out>/<target>/<locale>/<nn>.png` and an `index.html` contact sheet for the
maintainer's review, and refuses an output path inside the repository. Targets and sizes:

| Target | Raw device | Size | Frames |
|---|---|---|---|
| `app-store-iphone-6.9` | `iphone-6.9` | 1320×2868 | all 9 (01–08, 08b) |
| `app-store-ipad-13` | `ipad-13` | 2064×2752 | all 9 |
| `google-play-phone` | `android-phone` | 1440×2560 (9:16) | 8: Play allows at most 8, so 05 goals is left out |
| `google-play-feature-graphic` | `android-phone` 01 | 1024×500 | caption 01, with 08b under it |

All are RGB PNGs without alpha, which both stores require. Every caption of one target and
language is drawn at one size, the largest at which all of them fit. A caption too long even at
the smallest size stops the run: shorten it in `captions.json`. The script trims what the
devices draw over the app: the window-resize grabber that iPadOS 26 puts in the bottom-right
corner (the bottom 64 px are cropped) and the Android emulator's status bar, whose white icons
vanish on the light app bar (painted over, with a camera hole drawn in). A new frame needs a row
in `FRAMES` in the script and a caption in each language. The 01 dark capture is not used.

The composed set is reviewed by the maintainer before it is uploaded to App Store Connect and the
Play Console.

### Upload the approved set

Only after the maintainer approves the composed set, `apps/mobile/store-screenshots/upload.mjs`
replaces the store images with it, in file-name order (01 … 08, 08b). Keys stay outside the
repository; the script reads them from paths in the environment:

```bash
PLAY_SERVICE_ACCOUNT=<path to play-service-account.json> \
  pnpm --filter @wondermoney/mobile store:upload play --in <scratch>/store-composed --dry-run

ASC_KEY_PATH=<path to AuthKey_<id>.p8> ASC_KEY_ID=<id> ASC_ISSUER_ID=<issuer> \
  pnpm --filter @wondermoney/mobile store:upload app-store --check
# then, on a version in preparation:  … app-store --in <scratch>/store-composed --version 1.0.12
```

The key ID and issuer ID are the `ascApiKeyId` and `ascApiKeyIssuerId` of the release `eas.json`.
`--locale <folder>` limits either store to some languages; `--dry-run` lists what would change.

- **Google Play** opens an edit and, for each store listing whose language maps to a composed
  folder (en → en-US, en-GB; pt-PT; es → es-ES, es-419; it → it-IT; fr → fr-FR), deletes all phone
  screenshots and the feature graphic and uploads the new ones. Tablet images, icons and texts
  stay. Listings with no folder are reported and left alone, and the script never adds a
  listing language: an Italian or French listing has to be added in the Play Console first. It then
  validates and commits the edit. With managed publishing off, the change goes live after
  Google's review.
- **App Store** screenshots can change only on a version that is not in review or live
  (PREPARE_FOR_SUBMISSION or a rejected state). `--check` lists the versions and their states.
  The script never creates a version or cancels a review: upload once the next version exists
  in App Store Connect. For each localization (en-US, en-GB, pt-PT, es-ES, es-MX, it, fr-FR) it
  replaces the `APP_IPHONE_67` set (the 6.9" display, 1320×2868) and the
  `APP_IPAD_PRO_3GEN_129` set (13" iPad) through the reserve, upload, commit flow, waits for
  Apple to process each image and sets the order. It deletes the localization's
  `APP_IPHONE_65` set (6.5" iPhone), which 6.5" devices would show instead of the 6.9" set;
  without it the store scales the 6.9" set down. Other display types stay. `--dry-run` lists
  every replacement and deletion against the version and changes nothing. A new version starts
  with the previous version's screenshots, so a release that changes only the iPad images still
  replaces both sets: keep the unchanged iPhone images in the `--in` folder.

## Done

Every screen in `screens.md` is captured on each of the four platforms in both themes, or is
listed in the report with the reason it is missing. The report gives the gallery link, the
thin-data screens and the findings that recur across screens.

When a route is added to an app, add its row to `screens.md`.
