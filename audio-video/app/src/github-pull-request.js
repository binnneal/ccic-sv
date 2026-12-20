import { createHash, randomUUID } from "node:crypto";

export const CONFIG_PR_PATHS = Object.freeze([
  "audio-video/configuration/ccic-sv-setup.json",
  "audio-video/configuration/logical-layout.json",
  "audio-video/configuration/physical-layout.json"
]);

const API_ROOT = "https://api.github.com";

export async function previewConfigurationPullRequest({
  repository,
  token,
  files,
  fetchImpl = fetch
}) {
  requireToken(token);
  const configFiles = validateConfigFiles(files);
  const repo = await githubRequest(
    `/repos/${encodeRepository(repository)}`,
    token,
    {},
    fetchImpl
  );
  const baseBranch = repo.default_branch;
  if (typeof baseBranch !== "string" || !baseBranch) {
    throw httpError("GitHub did not report a default branch for this repository.", 502);
  }
  const branchRef = await githubRequest(
    `/repos/${encodeRepository(repository)}/git/ref/heads/${encodeURIComponent(baseBranch)}`,
    token,
    {},
    fetchImpl
  );
  const baseSha = branchRef.object?.sha;
  if (typeof baseSha !== "string" || !baseSha) {
    throw httpError("GitHub did not return a commit for the default branch.", 502);
  }

  const changedFiles = [];
  for (const file of configFiles) {
    const remote = await githubRequest(
      `/repos/${encodeRepository(repository)}/contents/${encodePath(file.path)}?ref=${encodeURIComponent(baseBranch)}`,
      token,
      { allowNotFound: true },
      fetchImpl
    );
    const baseContent = remote ? Buffer.from(remote.content, "base64").toString("utf8") : "";
    if (baseContent !== file.content) {
      changedFiles.push({
        path: file.path,
        status: remote ? "modified" : "added",
        baseContent,
        content: file.content
      });
    }
  }

  const latestRef = await githubRequest(
    `/repos/${encodeRepository(repository)}/git/ref/heads/${encodeURIComponent(baseBranch)}`,
    token,
    {},
    fetchImpl
  );
  if (latestRef.object?.sha !== baseSha) {
    throw httpError("The GitHub base branch changed during preview. Refresh the configuration preview and try again.", 409);
  }

  return {
    repository,
    baseBranch,
    baseSha,
    versions: Object.fromEntries(configFiles.map((file) => [file.path, file.version])),
    files: changedFiles
  };
}

export async function createConfigurationPullRequest({
  repository,
  token,
  files,
  expectedVersions,
  expectedBaseSha,
  title,
  body,
  fetchImpl = fetch
}) {
  requireToken(token);
  const configFiles = validateConfigFiles(files);
  if (typeof title !== "string" || !title.trim() || title.trim().length > 120 || /[\r\n]/.test(title)) {
    throw httpError("Enter a pull-request title of 1–120 characters on one line.", 400);
  }
  if (typeof body !== "string" || body.length > 10000) {
    throw httpError("The pull-request description must be 10,000 characters or fewer.", 400);
  }
  for (const file of configFiles) {
    if (expectedVersions?.[file.path] !== file.version) {
      throw httpError("A local configuration file changed after preview. Refresh the configuration preview and try again.", 409);
    }
  }

  const preview = await previewConfigurationPullRequest({
    repository,
    token,
    files: configFiles,
    fetchImpl
  });
  if (preview.baseSha !== expectedBaseSha) {
    throw httpError("The GitHub base branch changed after preview. Refresh the configuration preview and try again.", 409);
  }
  if (!preview.files.length) {
    throw httpError("There are no configuration changes to submit.", 409);
  }

  const owner = repository.split("/")[0];
  const commitEntries = [];
  for (const file of preview.files) {
    const blob = await githubRequest(
      `/repos/${encodeRepository(repository)}/git/blobs`,
      token,
      {
        method: "POST",
        body: JSON.stringify({ content: file.content, encoding: "utf-8" })
      },
      fetchImpl
    );
    commitEntries.push({
      path: file.path,
      mode: "100644",
      type: "blob",
      sha: blob.sha
    });
  }

  const latestRef = await githubRequest(
    `/repos/${encodeRepository(repository)}/git/ref/heads/${encodeURIComponent(preview.baseBranch)}`,
    token,
    {},
    fetchImpl
  );
  if (latestRef.object?.sha !== preview.baseSha) {
    throw httpError("The GitHub base branch changed while preparing the pull request. Refresh the configuration preview and try again.", 409);
  }

  const branchName = `ccic-sv-config/${Date.now()}-${randomUUID().slice(0, 8)}`;
  const tree = await githubRequest(
    `/repos/${encodeRepository(repository)}/git/trees`,
    token,
    {
      method: "POST",
      body: JSON.stringify({
        base_tree: await getBaseTreeSha(repository, token, preview.baseSha, fetchImpl),
        tree: commitEntries
      })
    },
    fetchImpl
  );
  const commit = await githubRequest(
    `/repos/${encodeRepository(repository)}/git/commits`,
    token,
    {
      method: "POST",
      body: JSON.stringify({
        message: title.trim(),
        tree: tree.sha,
        parents: [preview.baseSha]
      })
    },
    fetchImpl
  );
  await githubRequest(
    `/repos/${encodeRepository(repository)}/git/refs`,
    token,
    {
      method: "POST",
      body: JSON.stringify({ ref: `refs/heads/${branchName}`, sha: commit.sha })
    },
    fetchImpl
  );
  try {
    const comparison = await githubRequest(
      `/repos/${encodeRepository(repository)}/compare/${encodeURIComponent(preview.baseBranch)}...${encodeURIComponent(branchName)}`,
      token,
      {},
      fetchImpl
    );
    if (comparison.merge_base_commit?.sha !== preview.baseSha ||
        !Array.isArray(comparison.files) ||
        comparison.files.some((file) => !CONFIG_PR_PATHS.includes(file.filename))) {
      throw httpError(
        "The proposed branch includes changes outside the approved configuration paths. No pull request was created.",
        409
      );
    }
  } catch (error) {
    await removeRemoteBranch(repository, branchName, token, fetchImpl, error);
    throw error;
  }

  let pullRequest;
  try {
    pullRequest = await githubRequest(
      `/repos/${encodeRepository(repository)}/pulls`,
      token,
      {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          body: body.trim(),
          head: `${owner}:${branchName}`,
          base: preview.baseBranch
        })
      },
      fetchImpl
    );
  } catch (error) {
    if (error.githubResponse && error.statusCode < 500) {
      await removeRemoteBranch(repository, branchName, token, fetchImpl, error);
    } else {
      throw httpError(
        `${error.message} GitHub may have received the request; check branch ${branchName} before retrying.`,
        error.statusCode ?? 502
      );
    }
    throw error;
  }

  return {
    number: pullRequest.number,
    url: pullRequest.html_url,
    branch: branchName,
    baseBranch: preview.baseBranch,
    files: preview.files.map(({ path, status }) => ({ path, status })),
    versions: preview.versions
  };
}

async function removeRemoteBranch(repository, branchName, token, fetchImpl, originalError) {
  const ref = branchName.split("/").map(encodeURIComponent).join("/");
  try {
    await githubRequest(
      `/repos/${encodeRepository(repository)}/git/refs/heads/${ref}`,
      token,
      { method: "DELETE" },
      fetchImpl
    );
  } catch (cleanupError) {
    throw httpError(
      `${originalError.message} The temporary branch ${branchName} could not be removed: ${cleanupError.message}`,
      originalError.statusCode ?? 502
    );
  }
}

async function getBaseTreeSha(repository, token, commitSha, fetchImpl) {
  const commit = await githubRequest(
    `/repos/${encodeRepository(repository)}/git/commits/${encodeURIComponent(commitSha)}`,
    token,
    {},
    fetchImpl
  );
  const treeSha = commit.tree?.sha;
  if (typeof treeSha !== "string" || !treeSha) {
    throw httpError("GitHub did not return a tree for the base commit.", 502);
  }
  return treeSha;
}

function validateConfigFiles(files) {
  if (!Array.isArray(files) || files.length !== CONFIG_PR_PATHS.length) {
    throw httpError("The pull request must contain all three approved configuration files.", 400);
  }
  const byPath = new Map(files.map((file) => [file?.path, file]));
  if (byPath.size !== CONFIG_PR_PATHS.length || CONFIG_PR_PATHS.some((path) => !byPath.has(path))) {
    throw httpError("The pull request can contain only the approved CCIC-SV configuration files.", 400);
  }
  return CONFIG_PR_PATHS.map((path) => {
    const file = byPath.get(path);
    if (typeof file.content !== "string" || typeof file.version !== "string") {
      throw httpError(`The configuration file "${path}" is missing content or a version.`, 400);
    }
    return file;
  });
}

function requireToken(token) {
  if (typeof token !== "string" || !token.trim()) {
    throw httpError(
      "GitHub PR authentication is not configured. Set CCIC_GITHUB_TOKEN in the local editor environment and restart it.",
      503
    );
  }
}

function encodeRepository(repository) {
  if (typeof repository !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw httpError("The origin remote must point to a GitHub owner/repository.", 400);
  }
  return repository.split("/").map(encodeURIComponent).join("/");
}

function encodePath(path) {
  return path.split("/").map(encodeURIComponent).join("/");
}

async function githubRequest(path, token, options, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(`${API_ROOT}${path}`, {
      method: options.method ?? "GET",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(options.body ? { "Content-Type": "application/json" } : {})
      },
      ...(options.body ? { body: options.body } : {})
    });
  } catch (error) {
    throw httpError(`Could not reach GitHub: ${error.message}`, 502);
  }

  if (options.allowNotFound && response.status === 404) return null;
  const responseText = await response.text();
  let result = {};
  if (responseText) {
    try {
      result = JSON.parse(responseText);
    } catch {
      throw httpError(`GitHub returned an unreadable response (${response.status}).`, 502);
    }
  }
  if (!response.ok) {
    if (response.status === 401) {
      throw githubResponseError("GitHub rejected the fine-grained PAT. Check its expiration and repository access.", 401);
    }
    if (response.status === 403) {
      throw githubResponseError(
        "GitHub denied the operation. The fine-grained PAT needs Contents: Read and write and Pull requests: Read and write for this repository.",
        403
      );
    }
    throw githubResponseError(result.message || `GitHub returned an error (${response.status}).`, response.status);
  }
  return result;
}

function httpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function githubResponseError(message, statusCode) {
  const error = httpError(message, statusCode);
  error.githubResponse = true;
  return error;
}

export function hashConfigurationContent(content) {
  return createHash("sha256").update(content).digest("hex");
}
