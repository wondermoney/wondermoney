import assert from "node:assert/strict";

import { test } from "vitest";

import { passkeyStepUpClient, withPasskeyStepUpCode } from "./passkey-step-up";

const API = "https://api.money.example.test/api/auth";

/** The code the auth client would send to `path`, through the plugin's request hook. */
async function codeSentTo(path: string): Promise<null | string> {
  const onRequest = passkeyStepUpClient().fetchPlugins[0].hooks.onRequest;
  const context = {
    body: undefined,
    headers: new Headers(),
    method: "GET",
    signal: new AbortController().signal,
    url: `${API}${path}`,
  };
  await onRequest(context);
  return context.headers.get("x-totp-code");
}

test("sends the code once, on the options request of the passkey being added", async () => {
  await withPasskeyStepUpCode(" 123456 ", async () => {
    assert.equal(
      await codeSentTo("/passkey/generate-register-options?name=Laptop"),
      "123456",
    );
    // The API checked it there; the verification and any repeat go without it.
    assert.equal(await codeSentTo("/passkey/verify-registration"), null);
    assert.equal(await codeSentTo("/passkey/generate-register-options"), null);
  });
});

test("never sends the code anywhere else, or after the passkey is added", async () => {
  await withPasskeyStepUpCode("123456", async () => {
    assert.equal(
      await codeSentTo("/passkey/generate-authenticate-options"),
      null,
    );
    assert.equal(await codeSentTo("/get-session"), null);
  });
  assert.equal(await codeSentTo("/passkey/generate-register-options"), null);
});

test("forgets the code when adding the passkey fails", async () => {
  await assert.rejects(
    withPasskeyStepUpCode("123456", () => Promise.reject(new Error("nope"))),
  );
  assert.equal(await codeSentTo("/passkey/generate-register-options"), null);
});

test("two overlapping calls each send their own code", async () => {
  let releaseFirst: () => void = () => {};
  const firstMayFinish = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const sent: (null | string)[] = [];

  const first = withPasskeyStepUpCode("111111", async () => {
    await firstMayFinish;
    sent.push(await codeSentTo("/passkey/generate-register-options"));
  });
  const second = withPasskeyStepUpCode("222222", async () => {
    sent.push(await codeSentTo("/passkey/generate-register-options"));
  });
  releaseFirst();
  await Promise.all([first, second]);

  assert.deepEqual(sent, ["111111", "222222"]);
});
