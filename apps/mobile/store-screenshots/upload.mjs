#!/usr/bin/env node
/**
 * Uploads the composed store screenshots (issue #795) to Google Play and App Store Connect.
 *
 *   pnpm --filter @wondermoney/mobile store:upload play --in <composed dir> [--dry-run]
 *   pnpm --filter @wondermoney/mobile store:upload app-store --in <composed dir> --version 1.0.12
 *   pnpm --filter @wondermoney/mobile store:upload app-store --check
 *   Both take [--locale en --locale pt-PT …] to limit the languages.
 *
 * <composed dir> is compose.mjs's output: `<target>/<locale>/<nn>.png`. Images go up in file-name
 * order (01, 02, …, 08, 08b), which is the order the store shows them.
 *
 * Credentials come from paths in the environment, never from the repository:
 *   Play       PLAY_SERVICE_ACCOUNT  service account JSON with access to the app
 *              PLAY_PACKAGE          default money.wonder.app
 *   App Store  ASC_KEY_PATH          the AuthKey_<id>.p8 file
 *              ASC_KEY_ID, ASC_ISSUER_ID
 *              ASC_APP_ID            default 6800748899
 *
 * Play: opens an edit, and for every store listing whose language maps to a composed locale,
 * deletes all phone screenshots and the feature graphic and uploads the new ones. Tablet images,
 * icons and texts stay. Listings with no composed locale are left as they are and reported; no
 * listing language is created. Then validates and commits the edit (`--dry-run` deletes the edit
 * instead, after listing what it would replace).
 *
 * App Store: screenshots can change only on a version that is not in review or live. `--check`
 * lists the versions and their states. With `--version`, the version must be in an editable state;
 * the script never creates a version or cancels a review. For each localization that maps to a
 * composed locale it replaces the 6.9" iPhone set (APP_IPHONE_67, which takes 1320×2868) and the
 * 13" iPad set (APP_IPAD_PRO_3GEN_129, 2064×2752): deletes the old screenshots, then reserves,
 * uploads and commits each new one, waits for Apple to process them and sets their order. It also
 * deletes the localization's 6.5" iPhone set (APP_IPHONE_65), which would otherwise be shown on
 * 6.5" devices instead of the 6.9" set. `--dry-run` lists every replacement and deletion and
 * changes nothing. The plan is `app-store-plan.mjs`.
 */
import { Buffer } from "node:buffer";
import {
  createHash,
  createSign,
  createPrivateKey,
  sign as cryptoSign,
} from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

import {
  ASC_LOCALES,
  ASC_SETS,
  describeStep,
  planAppStoreUpload,
} from "./app-store-plan.mjs";

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    in: { type: "string" },
    locale: { type: "string", multiple: true },
    version: { type: "string" },
    check: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
  },
});

const store = positionals[0];
if (store !== "play" && store !== "app-store") {
  fail(
    "Usage: upload.mjs <play|app-store> --in <composed dir> [--version x.y.z] [--check] [--dry-run] [--locale …]",
  );
}

/** Composed locale folder → store languages, in the order they are tried. */
const PLAY_LANGUAGES = {
  en: ["en-US", "en-GB"],
  "pt-PT": ["pt-PT"],
  es: ["es-ES", "es-419"],
  it: ["it-IT"],
  fr: ["fr-FR"],
  de: ["de-DE"],
};
const ASC_EDITABLE = new Set([
  "PREPARE_FOR_SUBMISSION",
  "DEVELOPER_REJECTED",
  "REJECTED",
  "METADATA_REJECTED",
]);

function fail(message) {
  console.error(message);
  process.exit(1);
}

function requireEnv(value, name) {
  if (!value) fail(`Set ${name}.`);
  return value;
}

function base64url(input) {
  return Buffer.from(input).toString("base64url");
}

function selectedLocales(map) {
  const all = Object.keys(map);
  if (!args.locale) return all;
  for (const locale of args.locale)
    if (!map[locale])
      fail(`Unknown locale ${locale}: one of ${all.join(", ")}.`);
  return args.locale;
}

/** The PNGs of one target and locale, in file-name order. */
async function imagesOf(target, locale) {
  const dir = path.join(composedDir(), target, locale);
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir)).filter((name) => name.endsWith(".png"));
  names.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  return names.map((name) => path.join(dir, name));
}

function composedDir() {
  if (!args.in) fail("Give --in <composed dir>.");
  const dir = path.resolve(args.in);
  if (!existsSync(dir)) fail(`${dir} does not exist.`);
  return dir;
}

async function request(
  url,
  { method = "GET", token, json, body, headers = {} } = {},
) {
  const init = { method, headers: { ...headers } };
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (json !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(json);
  } else if (body !== undefined) {
    init.body = body;
  }
  const response = await fetch(url, init);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `${method} ${url.replace(/\?.*/, "")} → ${response.status}: ${text.slice(0, 2000)}`,
    );
  }
  return text ? JSON.parse(text) : {};
}

// ---------------------------------------------------------------------------------------------
// Google Play

const PLAY_API =
  "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
const PLAY_UPLOAD =
  "https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications";

async function playToken() {
  const account = JSON.parse(
    await readFile(
      requireEnv(process.env.PLAY_SERVICE_ACCOUNT, "PLAY_SERVICE_ACCOUNT"),
      "utf8",
    ),
  );
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${base64url(
    JSON.stringify({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/androidpublisher",
      aud: account.token_uri,
      iat: now,
      exp: now + 3600,
    }),
  )}`;
  const signature = createSign("RSA-SHA256")
    .update(unsigned)
    .sign(account.private_key)
    .toString("base64url");
  const response = await fetch(account.token_uri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${signature}`,
    }),
  });
  const data = await response.json();
  if (!response.ok)
    fail(
      `Google token request failed: ${data.error ?? response.status} ${data.error_description ?? ""}`,
    );
  return data.access_token;
}

async function uploadPlay() {
  const pkg = process.env.PLAY_PACKAGE || "money.wonder.app";
  const locales = selectedLocales(PLAY_LANGUAGES);
  const token = await playToken();
  const app = `${PLAY_API}/${pkg}`;
  const edit = await request(`${app}/edits`, {
    method: "POST",
    token,
    json: {},
  });
  const editUrl = `${app}/edits/${edit.id}`;
  console.log(`Opened edit ${edit.id}${args["dry-run"] ? " (dry run)" : ""}.`);

  try {
    const { listings = [] } = await request(`${editUrl}/listings`, { token });
    const listed = listings.map((listing) => listing.language);
    console.log(`Store listings: ${listed.join(", ")}`);

    const plan = [];
    const mapped = new Set();
    for (const locale of locales) {
      const phone = await imagesOf("google-play-phone", locale);
      const feature = await imagesOf("google-play-feature-graphic", locale);
      if (phone.length < 2 || phone.length > 8)
        throw new Error(
          `google-play-phone/${locale} has ${phone.length} images; Play takes 2 to 8.`,
        );
      if (feature.length !== 1)
        throw new Error(
          `google-play-feature-graphic/${locale} needs exactly one image.`,
        );
      for (const language of PLAY_LANGUAGES[locale]) {
        if (!listed.includes(language)) continue;
        plan.push({ language, locale, phone, feature: feature[0] });
        mapped.add(language);
      }
    }
    const untouched = args.locale
      ? []
      : listed.filter((language) => !mapped.has(language));
    for (const { language, locale, phone } of plan) {
      console.log(
        `  ${language} ← ${locale}: ${phone.length} phone screenshots + feature graphic`,
      );
    }
    if (untouched.length)
      console.log(
        `Left unchanged (no composed locale): ${untouched.join(", ")}`,
      );

    if (args["dry-run"]) {
      await request(editUrl, { method: "DELETE", token });
      console.log("Dry run: edit deleted, nothing changed.");
      return;
    }

    for (const { language, phone, feature } of plan) {
      const listing = `${editUrl}/listings/${encodeURIComponent(language)}`;
      const upload = `${PLAY_UPLOAD}/${pkg}/edits/${edit.id}/listings/${encodeURIComponent(language)}`;
      const removed = await request(`${listing}/phoneScreenshots`, {
        method: "DELETE",
        token,
      });
      for (const file of phone) {
        await request(`${upload}/phoneScreenshots?uploadType=media`, {
          method: "POST",
          token,
          headers: { "Content-Type": "image/png" },
          body: await readFile(file),
        });
      }
      await request(`${listing}/featureGraphic`, { method: "DELETE", token });
      await request(`${upload}/featureGraphic?uploadType=media`, {
        method: "POST",
        token,
        headers: { "Content-Type": "image/png" },
        body: await readFile(feature),
      });
      console.log(
        `  ${language}: removed ${removed.deleted?.length ?? 0} phone screenshots, uploaded ${phone.length} (${phone
          .map((file) => path.basename(file, ".png"))
          .join(", ")}) and the feature graphic`,
      );
    }

    await request(`${editUrl}:validate`, { method: "POST", token });
    console.log("Edit validated.");
    const committed = await request(`${editUrl}:commit`, {
      method: "POST",
      token,
    });
    console.log(`Edit ${committed.id} committed.`);
  } catch (error) {
    await request(editUrl, { method: "DELETE", token }).catch(() => {});
    console.error(`Edit ${edit.id} deleted, nothing changed.`);
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// App Store Connect

const ASC_API = "https://api.appstoreconnect.apple.com/v1";

async function ascToken() {
  const key = createPrivateKey(
    await readFile(
      requireEnv(process.env.ASC_KEY_PATH, "ASC_KEY_PATH"),
      "utf8",
    ),
  );
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64url(JSON.stringify({ alg: "ES256", kid: requireEnv(process.env.ASC_KEY_ID, "ASC_KEY_ID"), typ: "JWT" }))}.${base64url(
    JSON.stringify({
      iss: requireEnv(process.env.ASC_ISSUER_ID, "ASC_ISSUER_ID"),
      iat: now,
      exp: now + 15 * 60,
      aud: "appstoreconnect-v1",
    }),
  )}`;
  const signature = cryptoSign("sha256", Buffer.from(unsigned), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `${unsigned}.${signature.toString("base64url")}`;
}

/** Fetches every page of an App Store Connect list. */
async function ascList(url, token) {
  const items = [];
  let next = url;
  while (next) {
    const page = await request(next, { token });
    items.push(...page.data);
    next = page.links?.next;
  }
  return items;
}

async function uploadAppStore() {
  const appId = process.env.ASC_APP_ID || "6800748899";
  const token = await ascToken();
  const versions = await ascList(
    `${ASC_API}/apps/${appId}/appStoreVersions?filter[platform]=IOS&fields[appStoreVersions]=versionString,appVersionState,appStoreState,createdDate&limit=50`,
    token,
  );
  const stateOf = (version) =>
    version.attributes.appVersionState ?? version.attributes.appStoreState;
  console.log("iOS versions:");
  for (const version of versions.slice(0, 10)) {
    const editable = ASC_EDITABLE.has(stateOf(version)) ? " (editable)" : "";
    console.log(
      `  ${version.attributes.versionString}: ${stateOf(version)}${editable}`,
    );
  }
  if (args.check) return;
  if (!args.version)
    fail("Give --version x.y.z (or --check to list the versions).");

  const version = versions.find(
    (candidate) => candidate.attributes.versionString === args.version,
  );
  if (!version)
    fail(
      `No iOS version ${args.version}. Create it in App Store Connect first.`,
    );
  if (!ASC_EDITABLE.has(stateOf(version))) {
    fail(
      `Version ${args.version} is ${stateOf(version)}: its screenshots can't change. Use a version in preparation.`,
    );
  }

  const localizations = await ascList(
    `${ASC_API}/appStoreVersions/${version.id}/appStoreVersionLocalizations?fields[appStoreVersionLocalizations]=locale&limit=50`,
    token,
  );
  const listed = localizations.map(
    (localization) => localization.attributes.locale,
  );
  console.log(`Localizations of ${args.version}: ${listed.join(", ")}`);
  const withSets = [];
  for (const localization of localizations) {
    const sets = await ascList(
      `${ASC_API}/appStoreVersionLocalizations/${localization.id}/appScreenshotSets?fields[appScreenshotSets]=screenshotDisplayType&limit=50`,
      token,
    );
    const described = [];
    for (const set of sets) {
      const screenshots = await ascList(
        `${ASC_API}/appScreenshotSets/${set.id}/appScreenshots?fields[appScreenshots]=fileName&limit=50`,
        token,
      );
      described.push({
        id: set.id,
        displayType: set.attributes.screenshotDisplayType,
        count: screenshots.length,
      });
    }
    withSets.push({
      id: localization.id,
      locale: localization.attributes.locale,
      sets: described,
    });
  }

  const images = new Map();
  for (const locale of selectedLocales(ASC_LOCALES))
    for (const { target } of ASC_SETS)
      images.set(`${target}/${locale}`, await imagesOf(target, locale));
  let plan;
  try {
    plan = planAppStoreUpload({
      locales: selectedLocales(ASC_LOCALES),
      localizations: withSets,
      imagesOf: (target, locale) => images.get(`${target}/${locale}`) ?? [],
    });
  } catch (error) {
    fail(error.message);
  }

  console.log(args["dry-run"] ? "Would change:" : "Changing:");
  for (const step of plan.steps) {
    if (args["dry-run"]) {
      console.log(describeStep(step));
      continue;
    }
    if (step.kind === "replace") {
      await replaceScreenshotSet(
        token,
        step.localizationId,
        step.displayType,
        step.files,
      );
      console.log(
        `  ${step.ascLocale} ${step.displayType}: replaced with ${step.files.length} screenshots`,
      );
    } else {
      await deleteScreenshotSet(token, step.setId);
      console.log(
        `  ${step.ascLocale} ${step.displayType}: deleted the set and its ${step.count} screenshots`,
      );
    }
  }
  const untouched = args.locale
    ? []
    : listed.filter((locale) => !plan.mapped.includes(locale));
  if (untouched.length)
    console.log(`Left unchanged (no composed locale): ${untouched.join(", ")}`);
  if (args["dry-run"]) console.log("Dry run: nothing changed.");
}

/** Deletes a screenshot set: its screenshots first, then the set itself. */
async function deleteScreenshotSet(token, setId) {
  const screenshots = await ascList(
    `${ASC_API}/appScreenshotSets/${setId}/appScreenshots?limit=50`,
    token,
  );
  for (const screenshot of screenshots)
    await request(`${ASC_API}/appScreenshots/${screenshot.id}`, {
      method: "DELETE",
      token,
    });
  await request(`${ASC_API}/appScreenshotSets/${setId}`, {
    method: "DELETE",
    token,
  });
}

async function replaceScreenshotSet(token, localizationId, displayType, files) {
  const sets = await ascList(
    `${ASC_API}/appStoreVersionLocalizations/${localizationId}/appScreenshotSets?filter[screenshotDisplayType]=${displayType}`,
    token,
  );
  let set = sets[0];
  if (set) {
    const old = await ascList(
      `${ASC_API}/appScreenshotSets/${set.id}/appScreenshots?limit=50`,
      token,
    );
    for (const screenshot of old)
      await request(`${ASC_API}/appScreenshots/${screenshot.id}`, {
        method: "DELETE",
        token,
      });
  } else {
    set = (
      await request(`${ASC_API}/appScreenshotSets`, {
        method: "POST",
        token,
        json: {
          data: {
            type: "appScreenshotSets",
            attributes: { screenshotDisplayType: displayType },
            relationships: {
              appStoreVersionLocalization: {
                data: {
                  type: "appStoreVersionLocalizations",
                  id: localizationId,
                },
              },
            },
          },
        },
      })
    ).data;
  }

  const ids = [];
  for (const file of files) {
    const bytes = await readFile(file);
    const reserved = (
      await request(`${ASC_API}/appScreenshots`, {
        method: "POST",
        token,
        json: {
          data: {
            type: "appScreenshots",
            attributes: {
              fileName: path.basename(file),
              fileSize: bytes.length,
            },
            relationships: {
              appScreenshotSet: {
                data: { type: "appScreenshotSets", id: set.id },
              },
            },
          },
        },
      })
    ).data;
    for (const operation of reserved.attributes.uploadOperations) {
      const headers = Object.fromEntries(
        operation.requestHeaders.map(({ name, value }) => [name, value]),
      );
      const response = await fetch(operation.url, {
        method: operation.method,
        headers,
        body: bytes.subarray(
          operation.offset,
          operation.offset + operation.length,
        ),
      });
      if (!response.ok)
        throw new Error(
          `Uploading ${path.basename(file)} → ${response.status}`,
        );
    }
    await request(`${ASC_API}/appScreenshots/${reserved.id}`, {
      method: "PATCH",
      token,
      json: {
        data: {
          type: "appScreenshots",
          id: reserved.id,
          attributes: {
            uploaded: true,
            sourceFileChecksum: createHash("md5").update(bytes).digest("hex"),
          },
        },
      },
    });
    ids.push(reserved.id);
  }

  await waitForProcessing(token, ids);
  await request(
    `${ASC_API}/appScreenshotSets/${set.id}/relationships/appScreenshots`,
    {
      method: "PATCH",
      token,
      json: { data: ids.map((id) => ({ type: "appScreenshots", id })) },
    },
  );
}

async function waitForProcessing(token, ids) {
  const deadline = Date.now() + 5 * 60 * 1000;
  const pending = new Set(ids);
  while (pending.size > 0) {
    for (const id of [...pending]) {
      const { data } = await request(
        `${ASC_API}/appScreenshots/${id}?fields[appScreenshots]=assetDeliveryState`,
        { token },
      );
      const state = data.attributes.assetDeliveryState;
      if (state?.state === "COMPLETE") pending.delete(id);
      if (state?.state === "FAILED")
        throw new Error(
          `Screenshot ${id} failed processing: ${JSON.stringify(state.errors)}`,
        );
    }
    if (pending.size === 0) break;
    if (Date.now() > deadline)
      throw new Error(
        `${pending.size} screenshots still processing after 5 minutes.`,
      );
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}

try {
  if (store === "play") await uploadPlay();
  else await uploadAppStore();
} catch (error) {
  fail(error.message);
}
