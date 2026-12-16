// lint-staged (the husky pre-commit hook runs `pnpm exec lint-staged`) for the docs app.
//
// A commit that adds or edits a page source refreshes content/lastmod.json, the sitemap's dates
// (scripts/lastmod.mjs), and stages it, so a stale manifest never reaches CI. Page sources are
// everything under content/ (the manifest aside) and the page files under app/: the legal pages
// and the home page. A commit that only deletes a page is not passed to lint-staged; `pnpm lint`
// still catches that one.
//
// Paths are absolute: lint-staged runs git commands from the repository root and other commands
// from this package, so neither depends on which.
const path = require("node:path");

const MANIFEST = path.join(__dirname, "content", "lastmod.json");
const quote = (file) => JSON.stringify(file);

/** Whether a staged file (absolute path) is a page source the manifest dates. */
function isPageSource(file) {
  const relative = path.relative(__dirname, file).split(path.sep).join("/");
  if (relative === "content/lastmod.json") return false;
  return relative.startsWith("content/") || /^app\/.*\bpage\.(tsx|mdx)$/.test(relative);
}

module.exports = {
  "**/*": (files) =>
    files.some(isPageSource)
      ? [`node ${quote(path.join(__dirname, "scripts", "lastmod.mjs"))}`, `git add ${quote(MANIFEST)}`]
      : [],
};
