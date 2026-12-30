// Import this first in a test that runs git in a temporary directory. Git sets GIT_DIR and
// GIT_INDEX_FILE for hooks and `git rebase --exec`, and they win over the working directory: the
// test would write to the checkout it was started from.
for (const name of Object.keys(process.env)) if (name.startsWith('GIT_')) delete process.env[name];
