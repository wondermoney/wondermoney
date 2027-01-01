import { afterEach, expect, vi } from "vitest";
import type { Lang } from "@/lib/i18nLocale";

/**
 * Fails a test that printed a text without one of its values.
 *
 * The translator leaves a value it wasn't given out of the sentence ("bis zum Alter von  Jahren"),
 * so neither `{{` nor `undefined` reaches the page and no assertion on the text notices. This
 * compares each text's placeholders with the values its call passed, and lists every gap.
 */
const missing = new Set<string>();

vi.mock("@/lib/translations", async (importOriginal) => {
	const original = await importOriginal<typeof import("@/lib/translations")>();

	const check = (locale: string, keyPath: string, options: Record<string, unknown> = {}) => {
		const text = keyPath
			.split(".")
			.reduce<unknown>(
				(node, key) => (node as Record<string, unknown> | undefined)?.[key],
				original.translationRegistry()[locale as Lang],
			);
		if (typeof text !== "string") return;
		for (const [, name] of text.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g))
			if (options[name] == null) missing.add(`${locale}.${keyPath}: {{${name}}}`);
	};

	const getTranslations: typeof original.getTranslations = (locale) => {
		const translate = original.getTranslations(locale);
		return ((keyPath: string, options?: never) => {
			check(locale, keyPath, options);
			return translate(keyPath, options);
		}) as typeof translate;
	};
	const t = ((locale: string, keyPath: string, options?: never) => {
		check(locale, keyPath, options);
		return original.t(locale, keyPath, options);
	}) as typeof original.t;

	return { ...original, getTranslations, t };
});

afterEach(() => {
	const found = [...missing];
	missing.clear();
	expect(found, "texts printed without one of their values").toEqual([]);
});
