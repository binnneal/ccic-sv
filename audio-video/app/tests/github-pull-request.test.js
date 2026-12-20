import assert from "node:assert/strict";
import test from "node:test";
import {
  CONFIG_PR_PATHS,
  createConfigurationPullRequest,
  hashConfigurationContent,
  previewConfigurationPullRequest
} from "../src/github-pull-request.js";

const repository = "binnneal/ccic-sv";
const token = "test-token";
const baseContent = new Map(CONFIG_PR_PATHS.map((path) => [path, `base:${path}\n`]));
const localContent = new Map(CONFIG_PR_PATHS.map((path) => [path, `local:${path}\n`]));
const files = CONFIG_PR_PATHS.map((path) => ({
  path,
  content: localContent.get(path),
  version: hashConfigurationContent(localContent.get(path))
}));

function createGithubStub({ changedPaths = CONFIG_PR_PATHS, unexpectedComparePath = null } = {}) {
  const calls = [];
  let blobNumber = 0;
  const fetchImpl = async (url, options) => {
    const parsedUrl = new URL(url);
    const method = options.method ?? "GET";
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ path: parsedUrl.pathname, method, body, headers: options.headers });

    if (method === "GET" && parsedUrl.pathname === `/repos/${repository}`) {
      return jsonResponse({ default_branch: "main" });
    }
    if (method === "GET" && parsedUrl.pathname.endsWith("/git/ref/heads/main")) {
      return jsonResponse({ object: { sha: "base-sha" } });
    }
    if (method === "GET" && parsedUrl.pathname.endsWith("/git/commits/base-sha")) {
      return jsonResponse({ tree: { sha: "base-tree" } });
    }
    if (method === "GET" && parsedUrl.pathname.includes("/compare/")) {
      return jsonResponse({
        merge_base_commit: { sha: "base-sha" },
        files: [...changedPaths, ...(unexpectedComparePath ? [unexpectedComparePath] : [])]
          .map((filename) => ({ filename }))
      });
    }
    if (method === "GET" && parsedUrl.pathname.includes("/contents/")) {
      const path = decodeURIComponent(parsedUrl.pathname.split("/contents/")[1]);
      if (!baseContent.has(path)) return jsonResponse({ message: "Not Found" }, 404);
      const content = changedPaths.includes(path) ? baseContent.get(path) : localContent.get(path);
      return jsonResponse({ content: Buffer.from(content).toString("base64") });
    }
    if (method === "POST" && parsedUrl.pathname.endsWith("/git/blobs")) {
      blobNumber += 1;
      return jsonResponse({ sha: `blob-${blobNumber}` });
    }
    if (method === "POST" && parsedUrl.pathname.endsWith("/git/trees")) {
      return jsonResponse({ sha: "tree-sha" });
    }
    if (method === "POST" && parsedUrl.pathname.endsWith("/git/commits")) {
      return jsonResponse({ sha: "commit-sha" });
    }
    if (method === "POST" && parsedUrl.pathname.endsWith("/git/refs")) {
      return jsonResponse({ ref: "refs/heads/ccic-sv-config/test" }, 201);
    }
    if (method === "DELETE" && parsedUrl.pathname.includes("/git/refs/heads/")) {
      return new Response(null, { status: 204 });
    }
    if (method === "POST" && parsedUrl.pathname.endsWith("/pulls")) {
      return jsonResponse({
        number: 42,
        html_url: "https://github.com/binnneal/ccic-sv/pull/42"
      }, 201);
    }
    throw new Error(`Unexpected GitHub request: ${method} ${parsedUrl.pathname}`);
  };
  return { calls, fetchImpl };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

test("PR preview includes only changed files from the configuration allowlist", async () => {
  const changedPath = CONFIG_PR_PATHS[0];
  const { calls, fetchImpl } = createGithubStub({ changedPaths: [changedPath] });
  const preview = await previewConfigurationPullRequest({
    repository,
    token,
    files,
    fetchImpl
  });

  assert.equal(preview.baseBranch, "main");
  assert.equal(preview.baseSha, "base-sha");
  assert.deepEqual(preview.files.map((file) => file.path), [changedPath]);
  assert.equal(preview.files[0].baseContent, baseContent.get(changedPath));
  assert.equal(preview.files[0].content, localContent.get(changedPath));
  assert.ok(calls.every((call) => call.headers.Authorization === `Bearer ${token}`));
});

test("PR creation commits only changed configuration paths and opens a pull request", async () => {
  const changedPath = CONFIG_PR_PATHS[0];
  const { calls, fetchImpl } = createGithubStub({ changedPaths: [changedPath] });
  const result = await createConfigurationPullRequest({
    repository,
    token,
    files,
    expectedVersions: Object.fromEntries(files.map((file) => [file.path, file.version])),
    expectedBaseSha: "base-sha",
    title: "Update wiring configuration",
    body: "Reviewed config-only update.",
    fetchImpl
  });
  const treeCall = calls.find((call) => call.path.endsWith("/git/trees"));

  assert.equal(result.number, 42);
  assert.equal(result.url, "https://github.com/binnneal/ccic-sv/pull/42");
  assert.deepEqual(treeCall.body.tree.map((entry) => entry.path), [changedPath]);
  assert.equal(treeCall.body.base_tree, "base-tree");
  assert.equal(calls.find((call) => call.path.endsWith("/pulls")).body.base, "main");
});

test("PR helper rejects missing credentials and files outside the allowlist", async () => {
  await assert.rejects(
    previewConfigurationPullRequest({ repository, token: "", files, fetchImpl: async () => assert.fail() }),
    { statusCode: 503 }
  );
  await assert.rejects(
    previewConfigurationPullRequest({
      repository,
      token,
      files: [...files.slice(0, -1), { ...files.at(-1), path: "audio-video/app/src/main.js" }],
      fetchImpl: async () => assert.fail()
    }),
    { statusCode: 400 }
  );
});

test("PR creation removes a temporary branch if GitHub comparison finds an unrelated file", async () => {
  const { calls, fetchImpl } = createGithubStub({
    changedPaths: [CONFIG_PR_PATHS[0]],
    unexpectedComparePath: "audio-video/app/src/main.js"
  });
  await assert.rejects(createConfigurationPullRequest({
    repository,
    token,
    files,
    expectedVersions: Object.fromEntries(files.map((file) => [file.path, file.version])),
    expectedBaseSha: "base-sha",
    title: "Update wiring configuration",
    body: "",
    fetchImpl
  }), /outside the approved configuration paths/);

  assert.ok(calls.some((call) => call.method === "DELETE" && call.path.includes("/git/refs/heads/")));
  assert.equal(calls.some((call) => call.path.endsWith("/pulls")), false);
});
