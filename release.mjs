import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const GIT_CANDIDATES = [
  "git",
  "C:\\Program Files\\Git\\cmd\\git.exe",
  "C:\\Program Files (x86)\\Git\\cmd\\git.exe",
];

function resolveGit() {
  for (const candidate of GIT_CANDIDATES) {
    try {
      execFileSync(candidate, ["--version"], { stdio: "ignore" });
      return candidate;
    } catch {
      // try next
    }
  }
  throw new Error("Git executable not found.");
}

const JSON_FILES = [
  "package.json",
  "src-tauri/tauri.conf.json",
  "installer/package.json",
  "installer/src-tauri/tauri.conf.json",
];

const TOML_FILES = [
  "src-tauri/Cargo.toml",
  "installer/src-tauri/Cargo.toml",
];

function getCurrentVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  return pkg.version;
}

function bumpSemver(current, kind) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(current.trim());
  if (!m) throw new Error(`Current version "${current}" is not valid X.Y.Z`);
  let [major, minor, patch] = m.slice(1).map(Number);
  if (kind === "patch") patch += 1;
  else if (kind === "minor") {
    minor += 1;
    patch = 0;
  } else if (kind === "major") {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (/^\d+\.\d+\.\d+$/.test(kind)) {
    return kind;
  } else {
    throw new Error(`Invalid bump target "${kind}". Use patch, minor, major, or X.Y.Z`);
  }
  return `${major}.${minor}.${patch}`;
}

function updateAllVersionFiles(newVersion, dryRun = false) {
  const updated = [];

  for (const rel of JSON_FILES) {
    const full = path.join(ROOT, rel);
    const raw = fs.readFileSync(full, "utf8");
    const next = raw.replace(/("version"\s*:\s*)"[^"]+"/, `$1"${newVersion}"`);
    if (next === raw) {
      throw new Error(`Could not find "version" field in ${rel}`);
    }
    if (!dryRun) fs.writeFileSync(full, next, "utf8");
    updated.push(rel);
  }

  for (const rel of TOML_FILES) {
    const full = path.join(ROOT, rel);
    const raw = fs.readFileSync(full, "utf8");
    const next = raw.replace(/(^version\s*=\s*)"[^"]+"/m, `$1"${newVersion}"`);
    if (next === raw) {
      throw new Error(`Could not find version field in ${rel}`);
    }
    if (!dryRun) fs.writeFileSync(full, next, "utf8");
    updated.push(rel);
  }

  return updated;
}

function runGit(git, args) {
  execFileSync(git, args, { cwd: ROOT, stdio: "inherit" });
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const noPush = args.includes("--no-push");
  const buildLocal = args.includes("--build-local");
  const positional = args.filter((a) => !a.startsWith("--"));

  const current = getCurrentVersion();
  const nextPatch = bumpSemver(current, "patch");
  const nextMinor = bumpSemver(current, "minor");
  const nextMajor = bumpSemver(current, "major");

  let targetVersion = "";
  let shouldPush = !noPush;
  let shouldBuildLocal = buildLocal;

  if (positional.length > 0) {
    targetVersion = bumpSemver(current, positional[0]);
  } else {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      console.log("\n==========================================");
      console.log("  ObsidianRBX 1-Click Version & Release");
      console.log("==========================================");
      console.log(`  Current version: v${current}\n`);
      console.log(`  [1] Patch   -> v${nextPatch}  (Default)`);
      console.log(`  [2] Minor   -> v${nextMinor}`);
      console.log(`  [3] Major   -> v${nextMajor}`);
      console.log(`  [4] Custom version`);
      console.log(`  [0] Cancel\n`);

      const pick = (await rl.question("Select bump [1]: ")).trim() || "1";
      if (pick === "0") {
        console.log("Cancelled.");
        return;
      } else if (pick === "1") targetVersion = nextPatch;
      else if (pick === "2") targetVersion = nextMinor;
      else if (pick === "3") targetVersion = nextMajor;
      else if (pick === "4") {
        const custom = (await rl.question("Enter version (e.g. 1.2.0): "))
          .trim()
          .replace(/^v/i, "");
        targetVersion = bumpSemver(current, custom);
      } else {
        throw new Error(`Invalid choice: ${pick}`);
      }

      console.log(`\nAction for v${targetVersion}:`);
      console.log("  [1] Update files + Commit + Tag + Push to GitHub (auto-builds Release!)  (Default)");
      console.log("  [2] Update files only (no git commit/push)");
      const action = (await rl.question("Select action [1]: ")).trim() || "1";
      shouldPush = action === "1";
    } finally {
      rl.close();
    }
  }

  console.log(`\n${dryRun ? "[DRY-RUN] " : ""}Bumping ObsidianRBX: v${current} -> v${targetVersion}`);
  const files = updateAllVersionFiles(targetVersion, dryRun);
  for (const f of files) {
    console.log(`  updated ${f}`);
  }

  if (dryRun) {
    console.log("\nDry-run complete (no files modified).");
    return;
  }

  if (shouldBuildLocal) {
    console.log("\nBuilding ObsidianRBX + ObsidianRBX-Setup.exe locally...");
    execFileSync("npx.cmd", ["tauri", "build", "--no-bundle"], { cwd: ROOT, stdio: "inherit" });
    execFileSync("npx.cmd", ["tauri", "build", "--no-bundle"], {
      cwd: path.join(ROOT, "installer"),
      stdio: "inherit",
    });
    fs.copyFileSync(
      path.join(ROOT, "installer/src-tauri/target/release/obsidian-rbx-setup.exe"),
      path.join(ROOT, "ObsidianRBX-Setup.exe")
    );
    console.log("Updated local ObsidianRBX-Setup.exe.");
  }

  if (shouldPush) {
    const git = resolveGit();
    const tag = `v${targetVersion}`;
    console.log(`\nCommitting, tagging ${tag}, and pushing to GitHub...`);
    runGit(git, ["add", ...files]);
    runGit(git, ["commit", "-m", `chore: release ${tag}`]);
    runGit(git, ["tag", tag]);
    runGit(git, ["push", "origin", "main", tag]);
    console.log(`\nDone! GitHub Actions is now building & publishing Release ${tag}.`);
    console.log("Watch progress: https://github.com/pietossing2006-art/ObsidianRBX-Multi-Instance/actions");
  } else {
    console.log(`\nVersion files updated to ${targetVersion}.`);
  }
}

main().catch((err) => {
  console.error(`\nERROR: ${err.message}`);
  process.exit(1);
});
