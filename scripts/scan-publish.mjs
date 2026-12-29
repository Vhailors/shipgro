#!/usr/bin/env node
// Checks every file Git would publish from this working copy (tracked files plus new files not ignored) for
// what must not leave a private repository: secrets, private host names, personal addresses, the names of
// tools used to build the project, and files whose licence is unknown. Exits 1 on any finding.
//
//   npm run scan:publish
//
// Private words (personal names, account and host names, the names of tools used to build the project) are read
// from a plain list kept outside the tree, so this public script never names them: the file PUBLISH_SCAN_WORDS
// names, or else publish-scan-words in the shared Git directory's info folder. One word per line, optionally
// followed by a tab and its kind; lines starting with # are comments. Each matches anywhere in a line, ignoring case.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

const wordsFile =
  process.env.PUBLISH_SCAN_WORDS || join(resolve(git("rev-parse", "--git-common-dir").trim()), "info", "publish-scan-words");
const privateWords = existsSync(wordsFile)
  ? readFileSync(wordsFile, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => {
        const [word, kind = "private word"] = line.split("\t");
        return [word.trim().toLowerCase(), kind.trim()];
      })
  : [];

const secretPatterns = [
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,})\b/],
  ["model provider key", /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{32,}/],
  ["Stripe key", /\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}/],
  ["Slack token", /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["npm token", /\bnpm_[A-Za-z0-9]{36}\b/],
  ["Sentry token", /\bsntry[su]_[A-Za-z0-9+/=_]{20,}/],
  ["Sentry project address", /https?:\/\/[0-9a-f]{32}@[a-z0-9.-]*sentry\.io/i],
  ["signed token", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
];

const hostPatterns = [
  ["private network name", /\b[a-z0-9-]+\.ts\.net\b/i],
  ["home folder path", /(?:\/home\/|\/Users\/|[A-Z]:\\Users\\)[A-Za-z][\w.-]*/],
];

// Addresses at reserved names (RFC 2606 and RFC 6761) are placeholders, not people.
const placeholderDomain = /(?:^|\.)(?:example\.(?:com|net|org)|example|test|invalid|localhost|local)$/i;
const email = /[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})\b/g;
// A licence file keeps its authors' contact lines word for word, as the licence requires.
const licenceNotice = /(?:^|\/)(?:LICEN[CS]E|NOTICE|COPYING)[^/]*$|-OFL\.txt$/i;

const toolPatterns = [
  ["agent attribution", /co-authored-by[:]|generated (?:with|by) \[?(?:claude|codex|chatgpt|copilot|cursor)/i],
];
const toolPaths = /(?:^|\/)(?:\.(?:claude|codex|cursor|agents|pi|aider[^/]*)\/|(?:CLAUDE|AGENTS|GEMINI)\.md$)/;
const ignoreFile = /(?:^|\/)\.(?:git|docker|npm)ignore$/;
const toolFolderRule = /^!?\/?\.(?:claude|codex|cursor|agents|pi|aider)\b/;

// Every file that is not plain text needs a known licence: a font beside its SIL Open Font License file, or an
// entry here naming where it came from.
const provenance = new Map([
  ["apps/web/public/faster-signup.mp4", "rendered for this repository's sample walkthrough"],
  ["apps/web/public/faster-signup.png", "rendered for this repository's sample walkthrough"],
  ...["before", "release", "return", "after"].map((shot) => [
    `apps/web/public/real-fix-${shot}.webp`,
    "photographed from this repository's own demo site and project room during npm run demo",
  ]),
  ...["room", "room-phone", "thread", "tend", "tend-664"].map((shot) => [
    `apps/web/public/real-run-${shot}.webp`,
    "photographed from this repository's own project room after npm run demo",
  ]),
  ["apps/web/app/icon.png", "drawn for this repository from the header mark in apps/web/app/worlds/Brand.tsx"],
  ["apps/web/public/share.png", "drawn for this repository from its own design tokens and bundled fonts"],
]);
const font = /\.(?:ttf|otf|woff2?)$/i;

const files = git("ls-files", "-z", "--cached", "--others", "--exclude-standard")
  .split("\0")
  .filter(Boolean);
const present = new Set(files);

const findings = [];
const report = (category, file, line, detail) => findings.push({ category, file, line, detail });

for (const file of files) {
  if (toolPaths.test(file)) report("tool name", file, 0, "tool configuration file");
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch {
    continue; // listed by Git but deleted in the working copy, so it would not be published
  }
  if (bytes.subarray(0, 8000).includes(0)) {
    const covered =
      provenance.has(file) ||
      (font.test(file) &&
        [...present].some(
          (other) =>
            dirname(other) === dirname(file) &&
            other.endsWith("-OFL.txt") &&
            basename(file).startsWith(basename(other).slice(0, -"-OFL.txt".length).split("-")[0]),
        ));
    if (!covered) report("unknown licence", file, 0, "binary file with no known licence or provenance");
    continue;
  }
  const lines = bytes.toString("utf8").split("\n");
  lines.forEach((text, i) => {
    const line = i + 1;
    // Secret values are never echoed, only the rule that matched.
    for (const [name, re] of secretPatterns) if (re.test(text)) report("secret", file, line, name);
    for (const [name, re] of hostPatterns) if (re.test(text)) report("private host name", file, line, name);
    if (!licenceNotice.test(file))
      for (const [, domain] of text.matchAll(email))
        if (!placeholderDomain.test(domain)) report("personal address", file, line, `address at ${domain}`);
    for (const [name, re] of toolPatterns) if (re.test(text)) report("tool name", file, line, name);
    if (ignoreFile.test(file) && toolFolderRule.test(text.trim()))
      report("tool name", file, line, "ignore rule naming a tool folder; keep it in .git/info/exclude");
    const lower = text.toLowerCase();
    for (const [word, kind] of privateWords) if (lower.includes(word)) report(kind, file, line, "a word on the private word list");
  });
}

if (privateWords.length === 0)
  console.error(`scan:publish: no private word list at ${wordsFile}; personal, host and tool names were not checked.`);
if (findings.length === 0) {
  console.log(`scan:publish: ${files.length} files checked, nothing to remove.`);
  process.exit(0);
}
for (const f of findings) console.error(`${f.file}${f.line ? ":" + f.line : ""}  ${f.category}: ${f.detail}`);
console.error(`scan:publish: ${findings.length} finding(s) in ${new Set(findings.map((f) => f.file)).size} file(s) of ${files.length}.`);
process.exit(1);
