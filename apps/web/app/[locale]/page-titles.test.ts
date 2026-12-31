/// <reference types="vite/client" />
import assert from "node:assert/strict";

import type { Metadata } from "next";
import { createTranslator } from "next-intl";
import { beforeAll, describe, test, vi } from "vitest";

import { MORE, NAVIGATION } from "@/components/layout/navigation";
import { routing } from "@/i18n/routing";

type Messages = Record<string, unknown>;
type RouteModule = {
  generateMetadata?: (props: {
    params: Promise<{ locale: string }>;
    searchParams: Promise<Record<string, string>>;
  }) => Promise<Metadata>;
};

const INSTANCE = "Casa Finance";

const messageFiles = import.meta.glob<Messages>("../../messages/*/*.json", {
  eager: true,
  import: "default",
});
const messagesOf = (locale: string): Messages =>
  Object.assign(
    {},
    ...Object.entries(messageFiles)
      .filter(([path]) => path.startsWith(`../../messages/${locale}/`))
      .map(([, messages]) => messages),
  );
const translator = (locale: string, namespace?: string) =>
  createTranslator({
    locale,
    messages: messagesOf(locale),
    namespace: namespace as never,
    // A missing key would otherwise become the title, and differ from Home's.
    onError: (error) => {
      throw error;
    },
  }) as unknown as (key: string) => string;

vi.mock("server-only", () => ({}));
vi.mock("@/lib/instance-name.server", () => ({
  getInstanceName: () => Promise.resolve("Casa Finance"),
}));
vi.mock("next-intl/server", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getTranslations: ({
    locale,
    namespace,
  }: {
    locale: string;
    namespace?: string;
  }) => Promise.resolve(translator(locale, namespace)),
}));
const admin = vi.hoisted(() => ({ report: {} as object | null }));
vi.mock("@/lib/api/api-server", () => ({
  getServerApi: () => Promise.resolve({}),
}));
vi.mock("@/lib/api/admin/bank-sync-health", () => ({
  getAdminBankSync: () => Promise.resolve(admin.report),
}));

// Every page, so a new one is covered by existing.
const pages = import.meta.glob<RouteModule>("./**/page.tsx");
// The locale's own layout sets no title, and its fonts load only in Next's build.
const layouts = import.meta.glob<RouteModule>([
  "./**/layout.tsx",
  "!./layout.tsx",
]);

/** Home itself, its old address, which redirects there, and the not-found page. */
const HOME_TITLED = [
  "./(full-layout)/page.tsx",
  "./(full-layout)/home/page.tsx",
  "./[...rest]/page.tsx",
];

/** `./(full-layout)/goals/[goalKey]/page.tsx` as the address a browser shows: `/goals/[goalKey]`. */
const routeOf = (page: string) =>
  page.replace(/^\./, "").replace(/\/\([^)]*\)/g, "").replace(/\/page\.tsx$/, "") ||
  "/";

/** The title Next gives a page: its own, or that of the nearest layout that sets one. */
async function titleOf(
  page: string,
  locale: string,
  query: Record<string, string> = {},
): Promise<unknown> {
  const params = Promise.resolve({ locale });
  const searchParams = Promise.resolve(query);
  const folders = page.split("/").slice(0, -1);
  const chain = [
    pages[page],
    ...folders
      .map((_, index) =>
        [...folders.slice(0, folders.length - index), "layout.tsx"].join("/"),
      )
      .map((layout) => layouts[layout]),
    () => import("../layout") as Promise<RouteModule>,
  ];
  for (const load of chain) {
    const metadata = await (await load?.())?.generateMetadata?.({
      params,
      searchParams,
    });
    if (metadata?.title) return metadata.title;
  }
}

// Importing every page takes a while, so the tests don't pay for it.
beforeAll(async () => {
  for (const load of Object.values(pages)) await load();
}, 60_000);

describe.each(routing.locales)("page titles in %s", (locale) => {
  test("no other page shows Home's title", async () => {
    const home = await titleOf("./(full-layout)/page.tsx", locale);
    const wrong: string[] = [];
    for (const page of Object.keys(pages)) {
      if (HOME_TITLED.includes(page)) continue;
      const title = await titleOf(page, locale);
      if (!title || title === home) wrong.push(routeOf(page));
    }
    assert.deepEqual(wrong, []);
  });

  test("a page in the navigation has the navigation's name for it", async () => {
    const t = translator(locale);
    // A section's first child is the section's own page, so the section names it.
    const destinations = [...NAVIGATION, MORE].flatMap((item) => [
      item,
      ...(item.children ?? []).filter((child) => child.href !== item.href),
    ]);
    const titles: Record<string, unknown> = {};
    const names: Record<string, unknown> = {};
    for (const { href, labelKey } of destinations) {
      const page = Object.keys(pages).find((path) => routeOf(path) === href);
      assert.ok(page, `${href} has no page`);
      titles[href] = await titleOf(page, locale);
      names[href] = `${t(labelKey)} | ${INSTANCE}`;
    }
    assert.deepEqual(titles, names);
  });
});

test("an invitation's title names neither the household nor who sent it", async () => {
  const page = "./(no-layout)/join/page.tsx";
  assert.equal(
    await titleOf(page, "en", { token: "invite-token" }),
    `Join this household? | ${INSTANCE}`,
  );
  assert.equal(
    await titleOf(page, "en", { joined: "1" }),
    `You joined the household | ${INSTANCE}`,
  );
});

test("the bank sync page keeps its name from someone who is not an instance admin", async () => {
  const page = "./(admin)/admin/bank-sync/page.tsx";
  admin.report = null;
  try {
    assert.equal(
      await titleOf(page, "en"),
      await titleOf("./(full-layout)/page.tsx", "en"),
    );
  } finally {
    admin.report = {};
  }
});
