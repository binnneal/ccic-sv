import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "../../..");

function collectMarkdownFiles(dir, results = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectMarkdownFiles(full, results);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      results.push(full);
    }
  }
  return results.sort();
}

function stripFencedCodeBlocks(text) {
  return text.replace(/^```[\s\S]*?^```/gm, "");
}

function slugifyHeading(heading) {
  return heading
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

function extractHeadings(text) {
  const clean = stripFencedCodeBlocks(text);
  const headings = [];
  for (const line of clean.split("\n")) {
    const match = line.match(/^(#{1,6})\s+(.+)$/);
    if (match) {
      headings.push({ level: match[1].length, text: match[2].trim(), slug: slugifyHeading(match[2]) });
    }
  }
  return headings;
}

function extractLinks(text) {
  const clean = stripFencedCodeBlocks(text);
  const links = [];
  const re = /\[([^\]]+)\]\(([^)]+)\)|<(https?:\/\/[^>]+)>/g;
  let match;
  while ((match = re.exec(clean)) !== null) {
    links.push({ label: match[1] ?? match[3], target: (match[2] ?? match[3]).trim() });
  }
  return links;
}

const markdownFiles = collectMarkdownFiles(repoRoot);

test("all Markdown relative file and heading-anchor links resolve", () => {
  const anchorsByFile = new Map(
    markdownFiles.map((filePath) => [filePath, new Set(extractHeadings(readFileSync(filePath, "utf8")).map((h) => h.slug))])
  );

  const errors = [];
  for (const filePath of markdownFiles) {
    const rel = path.relative(repoRoot, filePath);
    const dir = path.dirname(filePath);
    const links = extractLinks(readFileSync(filePath, "utf8"));
    for (const { target } of links) {
      if (/^https?:\/\//.test(target) || target.startsWith("mailto:")) continue;
      const [filePart, hashPart] = target.split("#");
      const resolved = filePart ? path.resolve(dir, filePart) : filePath;
      if (!existsSync(resolved)) {
        errors.push(`${rel}: broken link target "${target}"`);
        continue;
      }
      if (hashPart && statSync(resolved).isFile() && resolved.endsWith(".md")) {
        const anchors = anchorsByFile.get(resolved) ?? new Set();
        if (!anchors.has(hashPart)) {
          errors.push(`${rel}: broken anchor "#${hashPart}" in "${target}"`);
        }
      }
    }
  }
  assert.deepEqual(errors, []);
});

test("Markdown files contain no duplicate headings and top-level READMEs contain no duplicate links or list entries", () => {
  const errors = [];

  for (const filePath of markdownFiles) {
    const rel = path.relative(repoRoot, filePath);
    const headings = extractHeadings(readFileSync(filePath, "utf8"));
    const seenSlugs = new Set();
    for (const heading of headings) {
      if (seenSlugs.has(heading.slug)) {
        errors.push(`${rel}: duplicate heading "${heading.text}"`);
      }
      seenSlugs.add(heading.slug);
    }
  }

  // Top-level directory READMEs should never repeat the same link target twice
  const indexReadmes = [
    "README.md",
    "audio-video/README.md",
    "audio-video/configuration/README.md"
  ];
  for (const rel of indexReadmes) {
    const filePath = path.join(repoRoot, rel);
    assert.ok(existsSync(filePath), `Expected ${rel} to exist`);
    const dir = path.dirname(filePath);
    const links = extractLinks(readFileSync(filePath, "utf8"));
    const seenTargets = new Map();
    for (const { label, target } of links) {
      const normalized = /^https?:\/\//.test(target)
        ? target.replace(/\/+$/, "")
        : `${path.relative(repoRoot, path.resolve(dir, target.split("#")[0]))}${target.includes("#") ? `#${target.split("#")[1]}` : ""}`;
      if (seenTargets.has(normalized)) {
        errors.push(`${rel}: duplicate link to "${normalized}" ("${seenTargets.get(normalized)}" and "${label}")`);
      } else {
        seenTargets.set(normalized, label);
      }
    }
  }

  assert.deepEqual(errors, []);
});
