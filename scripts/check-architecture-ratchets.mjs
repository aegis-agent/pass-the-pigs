#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const failures = [];
const checks = [];

function pass(name, detail) {
  checks.push({ name, ok: true, detail });
  console.log(`  PASS  ${name}: ${detail}`);
}

function fail(name, detail) {
  checks.push({ name, ok: false, detail });
  failures.push(`${name}: ${detail}`);
  console.error(`  FAIL  ${name}: ${detail}`);
}

function listFiles(dir, predicate = () => true) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".lake" || entry.name === ".git") continue;
      results.push(...listFiles(full, predicate));
    } else if (predicate(full)) {
      results.push(full);
    }
  }
  return results;
}

function stripJsComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
}

function stripLeanComments(code) {
  // Remove nested or flat /- ... -/ block comments and -- line comments
  let out = code;
  let prev;
  do {
    prev = out;
    out = out.replace(/\/-(?:(?![-\/])[\s\S]|-(?!\/)|\/(?!-))*?-\//g, "");
  } while (out !== prev);
  return out.replace(/--[^\n]*/g, "");
}

const srcFiles = listFiles(path.join(REPO_ROOT, "src"), (f) => /\.(js|jsx|ts|tsx|mjs)$/.test(f));

console.log("=== Pass The Pigs Architectural Ratchets ===");

// 1. Single persistence owner: localStorage only in src/storage.js
{
  const violations = [];
  for (const file of srcFiles) {
    const rel = path.relative(REPO_ROOT, file);
    if (rel === "src/storage.js") continue;
    const text = stripJsComments(fs.readFileSync(file, "utf8"));
    if (/\blocalStorage\b/.test(text)) violations.push(rel);
  }
  if (violations.length === 0) {
    pass("single-persistence-owner", "localStorage confined strictly to src/storage.js (0 violations)");
  } else {
    fail("single-persistence-owner", `Direct localStorage access outside src/storage.js: ${violations.join(", ")}`);
  }
}

// 2. Single game-reducer owner: reduceGame only called in src/engine.js & src/session.js
{
  const violations = [];
  for (const file of srcFiles) {
    const rel = path.relative(REPO_ROOT, file);
    if (rel === "src/engine.js" || rel === "src/session.js") continue;
    const text = stripJsComments(fs.readFileSync(file, "utf8"));
    if (/\breduceGame\b/.test(text)) violations.push(rel);
  }
  if (violations.length === 0) {
    pass("single-reducer-owner", "reduceGame confined to src/engine.js & src/session.js (0 violations)");
  } else {
    fail("single-reducer-owner", `Direct reduceGame usage outside owners: ${violations.join(", ")}`);
  }
}

// 3. Zero `any` / unsafe suppression / unsafe eval baseline in src/
{
  const banned = [
    { label: "as any", re: /\bas\s+any\b/ },
    { label: ": any", re: /:\s*any\b/ },
    { label: "@ts-ignore", re: /@ts-ignore/ },
    { label: "@ts-nocheck", re: /@ts-nocheck/ },
    { label: "eval(", re: /\beval\s*\(/ },
    { label: "new Function", re: /\bnew\s+Function\b/ },
    { label: "dangerouslySetInnerHTML", re: /\bdangerouslySetInnerHTML\b/ },
  ];
  const hits = [];
  for (const file of srcFiles) {
    const rel = path.relative(REPO_ROOT, file);
    const text = fs.readFileSync(file, "utf8");
    for (const rule of banned) {
      if (rule.re.test(text)) hits.push(`${rel} (${rule.label})`);
    }
  }
  if (hits.length === 0) {
    pass("unsafe-and-any-baseline", "0 banned patterns (any/ts-ignore/eval/dangerouslySetInnerHTML) across src/");
  } else {
    fail("unsafe-and-any-baseline", `Found banned patterns: ${hits.join(", ")}`);
  }
}

// 4. Zero dead backup files in src/
{
  const junk = listFiles(path.join(REPO_ROOT, "src"), (f) => /\.(pre-review|bak|orig|tmp)$/.test(f));
  if (junk.length === 0) {
    pass("no-dead-backup-files", "0 backup/pre-review files in src/");
  } else {
    fail("no-dead-backup-files", `Found dead backup files: ${junk.map((f) => path.relative(REPO_ROOT, f)).join(", ")}`);
  }
}

// 5. TLA+ Models: header sync & Fixed + Buggy configs
{
  const tlaDir = path.join(REPO_ROOT, "formal", "tla");
  const tlaFiles = listFiles(tlaDir, (f) => f.endsWith(".tla"));
  if (tlaFiles.length === 0) {
    fail("tla-models-sync", "No .tla specs found in formal/tla/");
  } else {
    let ok = true;
    const details = [];
    for (const f of tlaFiles) {
      const rel = path.relative(REPO_ROOT, f);
      const base = path.basename(f, ".tla");
      const content = fs.readFileSync(f, "utf8");
      const m = content.match(/Models:\s*(.+)/);
      if (!m) {
        fail("tla-models-sync", `${rel} is missing a 'Models:' declaration`);
        ok = false;
        continue;
      }
      const listed = m[1].split(",").map((s) => s.trim()).filter(Boolean);
      if (listed.length === 0) {
        fail("tla-models-sync", `${rel} has empty 'Models:' list`);
        ok = false;
        continue;
      }
      for (const srcRel of listed) {
        if (!fs.existsSync(path.join(REPO_ROOT, srcRel))) {
          fail("tla-models-sync", `${rel} references non-existent model source: ${srcRel}`);
          ok = false;
        }
      }
      const fixedCfg = path.join(tlaDir, `${base}_Fixed.cfg`);
      const buggyCfgs = listFiles(tlaDir, (c) => path.basename(c).startsWith(`${base}_Buggy`) && c.endsWith(".cfg"));
      if (!fs.existsSync(fixedCfg)) {
        fail("tla-models-sync", `Missing ${path.relative(REPO_ROOT, fixedCfg)}`);
        ok = false;
      }
      if (buggyCfgs.length === 0) {
        fail("tla-models-sync", `Missing at least one ${base}_Buggy*.cfg in formal/tla/`);
        ok = false;
      }
      details.push(`${rel} -> [${listed.join(", ")}] (1 Fixed + ${buggyCfgs.length} Buggy cfgs)`);
    }
    if (ok) pass("tla-models-sync", details.join("; "));
  }
}

// 6. Lean 4 generated-table drift check
{
  try {
    execFileSync(process.execPath, [path.join(REPO_ROOT, "scripts", "export-state-tables.mjs"), "--check"], {
      stdio: "pipe",
      encoding: "utf8",
    });
    pass("lean-table-drift", "formal/lean/PassThePigs/GeneratedTables.lean matches live production JS");
  } catch (err) {
    fail("lean-table-drift", (err.stderr || err.stdout || err.message).trim());
  }
}

// 7. Lean 4 proof hygiene (0 sorry / admit / axiom / native_decide) + #print axioms audit
{
  const leanFiles = listFiles(path.join(REPO_ROOT, "formal", "lean"), (f) => f.endsWith(".lean"));
  const badProofs = [];
  for (const f of leanFiles) {
    const rel = path.relative(REPO_ROOT, f);
    const stripped = stripLeanComments(fs.readFileSync(f, "utf8"));
    const lines = stripped.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/\b(sorry|admit|native_decide)\b/.test(line) || /^\s*axiom\b/.test(line)) {
        badProofs.push(`${rel}:${i + 1}: ${line.trim()}`);
      }
    }
  }
  if (badProofs.length === 0) {
    pass("lean-no-sorry-or-custom-axioms-source", `${leanFiles.length} Lean files clean (0 sorry/admit/axiom/native_decide)`);
  } else {
    fail("lean-no-sorry-or-custom-axioms-source", badProofs.join("; "));
  }

  // Run #print axioms audit if lake is on PATH (or --require-lean passed)
  const requireLean = process.argv.includes("--require-lean");
  let hasLake = false;
  try {
    execFileSync("lake", ["--version"], { stdio: "pipe" });
    hasLake = true;
  } catch {
    hasLake = false;
  }

  if (hasLake) {
    try {
      const leanDir = path.join(REPO_ROOT, "formal", "lean");
      execFileSync("lake", ["build"], { cwd: leanDir, stdio: "pipe", encoding: "utf8" });
      const out = execFileSync("lake", ["env", "lean", "AxiomAudit.lean"], {
        cwd: leanDir,
        stdio: "pipe",
        encoding: "utf8",
      });
      const axiomLines = out.split("\n").map((l) => l.trim()).filter(Boolean);
      const allowedAxioms = new Set(["propext", "Quot.sound"]);
      const badAxiomLines = [];
      for (const line of axiomLines) {
        if (line.includes("does not depend on any axioms")) continue;
        const m = line.match(/depends on axioms:\s*\[([^\]]*)\]/);
        if (!m) {
          badAxiomLines.push(line);
          continue;
        }
        const used = m[1].split(",").map((s) => s.trim()).filter(Boolean);
        const disallowed = used.filter((ax) => !allowedAxioms.has(ax));
        if (disallowed.length > 0) {
          badAxiomLines.push(`${line} (disallowed: ${disallowed.join(", ")})`);
        }
      }
      if (axiomLines.length === 0) {
        fail("lean-axiom-audit", "AxiomAudit.lean produced no #print axioms output");
      } else if (badAxiomLines.length > 0) {
        fail("lean-axiom-audit", `Disallowed axioms detected: ${badAxiomLines.join(" | ")}`);
      } else {
        pass("lean-axiom-audit", `${axiomLines.length} theorems verified with 0 custom/sorry/native axioms`);
      }
    } catch (err) {
      fail("lean-axiom-audit", (err.stderr || err.stdout || err.message).trim());
    }
  } else if (requireLean) {
    fail("lean-axiom-audit", "lake not found on PATH (--require-lean enabled)");
  } else {
    console.log("  SKIP  lean-axiom-audit: lake not on PATH (pass --require-lean to enforce)");
  }
}

// 8. Zero real sleeps in tests
{
  const testFiles = listFiles(path.join(REPO_ROOT, "test"), (f) => /\.(js|jsx|mjs|ts|tsx)$/.test(f));
  const sleepHits = [];
  for (const f of testFiles) {
    const rel = path.relative(REPO_ROOT, f);
    const text = fs.readFileSync(f, "utf8");
    if (/new\s+Promise\s*\([^)]*setTimeout/.test(text) || /\bAtomics\.wait\b/.test(text)) {
      sleepHits.push(rel);
    }
  }
  if (sleepHits.length === 0) {
    pass("zero-sleep-tests", `${testFiles.length} test files checked (0 real sleep promises)`);
  } else {
    fail("zero-sleep-tests", `Found real sleep promises in tests: ${sleepHits.join(", ")}`);
  }
}

console.log(`\nSummary: ${checks.filter((c) => c.ok).length}/${checks.length} ratchets passed.`);
if (failures.length > 0) {
  process.exit(1);
}
