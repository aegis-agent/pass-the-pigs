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

const REGEX_PRECEDING_KEYWORDS = new Set([
  "return", "case", "throw", "in", "of", "typeof", "void", "delete",
  "yield", "await", "new", "else", "do", "export", "default",
]);
const REGEX_PRECEDING_CHARS = new Set([
  "(", "[", "{", ",", ";", ":", "=", "!", "?", "&", "|", "^", "~",
  "+", "-", "*", "%", "<", ">",
]);

/**
 * Single-pass JS/JSX comment stripper that respects single/double strings,
 * nested template literals (`...${...}...`), regex literals, and preserves
 * newline positions so line numbers stay exact.
 */
export function stripJsComments(code, { maskStrings = false } = {}) {
  let out = "";
  const len = code.length;
  let i = 0;
  let lastSigChar = "";
  let lastWord = "";
  const templateBraceDepths = [];

  const canStartRegex = () => {
    if (!lastSigChar) return true;
    if (REGEX_PRECEDING_CHARS.has(lastSigChar)) return true;
    if (REGEX_PRECEDING_KEYWORDS.has(lastWord)) return true;
    return false;
  };

  const scanTemplateChunk = () => {
    while (i < len) {
      const ch = code[i];
      if (ch === "\\" && i + 1 < len) {
        if (!maskStrings) out += ch + code[i + 1];
        else if (code[i + 1] === "\n") out += "\n";
        i += 2;
        continue;
      }
      if (ch === "`") {
        out += ch;
        i++;
        lastSigChar = "`";
        lastWord = "";
        return;
      }
      if (ch === "$" && code[i + 1] === "{") {
        out += "${";
        i += 2;
        templateBraceDepths.push(0);
        lastSigChar = "{";
        lastWord = "";
        return;
      }
      if (!maskStrings || ch === "\n") out += ch;
      i++;
    }
  };

  while (i < len) {
    const ch = code[i];
    const next = code[i + 1];

    // Line comment
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < len && code[i] !== "\n") i++;
      continue;
    }

    // Block comment (preserve newlines for accurate line numbers)
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < len && !(code[i] === "*" && code[i + 1] === "/")) {
        if (code[i] === "\n") out += "\n";
        i++;
      }
      if (i < len) i += 2;
      continue;
    }

    // String literals: '...' or "..."
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out += ch;
      i++;
      while (i < len) {
        const c = code[i];
        if (c === "\\" && i + 1 < len) {
          if (!maskStrings) out += c + code[i + 1];
          else if (code[i + 1] === "\n") out += "\n";
          i += 2;
          continue;
        }
        if (c === quote) {
          out += c;
          i++;
          break;
        }
        if (!maskStrings || c === "\n") out += c;
        i++;
      }
      lastSigChar = quote;
      lastWord = "";
      continue;
    }

    // Template literal: `...`
    if (ch === "`") {
      out += ch;
      i++;
      scanTemplateChunk();
      continue;
    }

    // Regex literal: /.../flags
    if (ch === "/" && canStartRegex()) {
      out += ch;
      i++;
      let inClass = false;
      while (i < len) {
        const c = code[i];
        if (c === "\n") break;
        if (c === "\\" && i + 1 < len) {
          out += c + code[i + 1];
          i += 2;
          continue;
        }
        if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        out += c;
        i++;
        if (c === "/" && !inClass) break;
      }
      lastSigChar = "/";
      lastWord = "";
      continue;
    }

    // Track braces inside template literal ${ ... } interpolations
    if (templateBraceDepths.length > 0) {
      if (ch === "{") {
        templateBraceDepths[templateBraceDepths.length - 1]++;
      } else if (ch === "}") {
        if (templateBraceDepths[templateBraceDepths.length - 1] === 0) {
          templateBraceDepths.pop();
          out += ch;
          i++;
          scanTemplateChunk();
          continue;
        }
        templateBraceDepths[templateBraceDepths.length - 1]--;
      }
    }

    // Identifier tracking for regex vs division disambiguation
    if (/[A-Za-z_$]/.test(ch)) {
      let word = ch;
      i++;
      while (i < len && /[A-Za-z0-9_$]/.test(code[i])) {
        word += code[i];
        i++;
      }
      out += word;
      lastSigChar = word[word.length - 1];
      lastWord = word;
      continue;
    }

    out += ch;
    if (!/\s/.test(ch)) {
      lastSigChar = ch;
      lastWord = "";
    }
    i++;
  }
  return out;
}

/**
 * Single-pass Lean 4 comment stripper respecting:
 * - String literals `"..."` with `\` escapes
 * - Line comments `-- ...` (so `-- /-` never opens a block comment!)
 * - Nested block comments `/- ... -/` (tracking nesting depth)
 * Preserves newlines so reported line numbers are exact.
 */
export function stripLeanComments(code) {
  let out = "";
  const len = code.length;
  let i = 0;
  let blockDepth = 0;

  while (i < len) {
    const ch = code[i];
    const next = code[i + 1];

    if (blockDepth > 0) {
      if (ch === "/" && next === "-") {
        blockDepth++;
        i += 2;
      } else if (ch === "-" && next === "/") {
        blockDepth--;
        i += 2;
      } else {
        if (ch === "\n") out += "\n";
        i++;
      }
      continue;
    }

    // String literal
    if (ch === '"') {
      out += ch;
      i++;
      while (i < len) {
        const c = code[i];
        if (c === "\\" && i + 1 < len) {
          out += c + code[i + 1];
          i += 2;
          continue;
        }
        out += c;
        i++;
        if (c === '"') break;
      }
      continue;
    }

    // Line comment (takes precedence over /- on the same line!)
    if (ch === "-" && next === "-") {
      i += 2;
      while (i < len && code[i] !== "\n") i++;
      continue;
    }

    // Block comment open
    if (ch === "/" && next === "-") {
      blockDepth = 1;
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

/**
 * Detects real Promise-based sleep patterns across arbitrary nested parens/braces:
 * e.g. `new Promise((r) => setTimeout(r, 1000))`,
 *      `new Promise((resolve) => { setTimeout(resolve, 1000); })`,
 *      `new Promise(function(resolve) { setTimeout(resolve, 1000); })`,
 * as well as `timers/promises` imports and `Atomics.wait`.
 */
export function hasRealSleepInTest(rawCode) {
  const withStrings = stripJsComments(rawCode);
  if (/(?:from\s+["'](?:node:)?timers\/promises["']|require\s*\(\s*["'](?:node:)?timers\/promises["']\s*\)|import\s*\(\s*["'](?:node:)?timers\/promises["']\s*\))/.test(withStrings)) {
    return "timers/promises";
  }

  const code = stripJsComments(rawCode, { maskStrings: true });
  if (/\bAtomics\.wait\b/.test(code)) return "Atomics.wait";

  const promiseRe = /\bnew\s+Promise\s*\(/g;
  let m;
  while ((m = promiseRe.exec(code)) !== null) {
    let idx = m.index + m[0].length;
    let depth = 1;
    let body = "";
    while (idx < code.length && depth > 0) {
      const c = code[idx];
      if (c === "(") depth++;
      else if (c === ")") depth--;
      if (depth > 0) body += c;
      idx++;
    }
    if (/\bsetTimeout\b/.test(body)) {
      return "new Promise(...setTimeout...)";
    }
  }
  return null;
}

/**
 * Extracts every `theorem` / `lemma` declared in Lean source (tracking namespace stack).
 */
export function extractLeanTheorems(rawLeanCode) {
  const stripped = stripLeanComments(rawLeanCode);
  const namespaces = [];
  const theorems = [];
  const tokenRe = /\b(namespace|end|theorem|lemma)\s+([A-Za-z_][A-Za-z0-9_'.]*)/g;
  let m;
  while ((m = tokenRe.exec(stripped)) !== null) {
    const [, kw, name] = m;
    if (kw === "namespace") {
      namespaces.push(...name.split("."));
    } else if (kw === "end") {
      const parts = name.split(".");
      for (let k = parts.length - 1; k >= 0; k--) {
        if (namespaces.length > 0 && namespaces[namespaces.length - 1] === parts[k]) {
          namespaces.pop();
        }
      }
    } else {
      const fq = namespaces.length > 0 ? `${namespaces.join(".")}.${name}` : name;
      theorems.push(fq);
    }
  }
  return theorems;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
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
    const rawBanned = [
      { label: "@ts-ignore", re: /@ts-ignore/ },
      { label: "@ts-nocheck", re: /@ts-nocheck/ },
    ];
    const codeBanned = [
      { label: "as any", re: /\bas\s+any\b/ },
      { label: ": any", re: /:\s*any\b/ },
      { label: "eval(", re: /\beval\s*\(/ },
      { label: "Function(", re: /\bFunction\s*\(/ },
      { label: "dangerouslySetInnerHTML", re: /\bdangerouslySetInnerHTML\b/ },
    ];
    const hits = [];
    for (const file of srcFiles) {
      const rel = path.relative(REPO_ROOT, file);
      const raw = fs.readFileSync(file, "utf8");
      const stripped = stripJsComments(raw);
      for (const rule of rawBanned) {
        if (rule.re.test(raw)) hits.push(`${rel} (${rule.label})`);
      }
      for (const rule of codeBanned) {
        if (rule.re.test(stripped)) hits.push(`${rel} (${rule.label})`);
      }
    }
    if (hits.length === 0) {
      pass("unsafe-and-any-baseline", "0 banned patterns (any/ts-ignore/eval/Function/dangerouslySetInnerHTML) across src/");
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

  // 7. Lean 4 proof hygiene + static & dynamic AxiomAudit completeness
  {
    const leanDir = path.join(REPO_ROOT, "formal", "lean");
    const leanFiles = listFiles(leanDir, (f) => f.endsWith(".lean"));
    const badProofs = [];
    for (const f of leanFiles) {
      const rel = path.relative(REPO_ROOT, f);
      const stripped = stripLeanComments(fs.readFileSync(f, "utf8"));
      const lines = stripped.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/\b(sorry|admit|native_decide|unsafe|implemented_by|extern|axiom)\b/.test(line)) {
          badProofs.push(`${rel}:${i + 1}: ${line.trim()}`);
        }
      }
    }
    if (badProofs.length === 0) {
      pass(
        "lean-no-sorry-or-custom-axioms-source",
        `${leanFiles.length} Lean files clean (0 sorry/admit/axiom/native_decide/unsafe/implemented_by/extern)`
      );
    } else {
      fail("lean-no-sorry-or-custom-axioms-source", badProofs.join("; "));
    }

    // Collect every theorem/lemma declared in formal/lean/PassThePigs/*.lean
    const proofFiles = listFiles(path.join(leanDir, "PassThePigs"), (f) => f.endsWith(".lean"));
    const declaredTheorems = [];
    for (const pf of proofFiles) {
      declaredTheorems.push(...extractLeanTheorems(fs.readFileSync(pf, "utf8")));
    }

    // Static completeness check against AxiomAudit.lean
    const auditPath = path.join(leanDir, "AxiomAudit.lean");
    const auditStripped = fs.existsSync(auditPath)
      ? stripLeanComments(fs.readFileSync(auditPath, "utf8"))
      : "";
    const staticAudited = new Set();
    for (const m of auditStripped.matchAll(/#print\s+axioms\s+([A-Za-z_][A-Za-z0-9_'.]*)/g)) {
      staticAudited.add(m[1]);
    }
    const missingStatic = declaredTheorems.filter((t) => !staticAudited.has(t));
    if (declaredTheorems.length === 0) {
      fail("lean-axiom-audit-coverage", "No theorems/lemmas found in formal/lean/PassThePigs/");
    } else if (missingStatic.length > 0) {
      fail("lean-axiom-audit-coverage", `Theorems missing from AxiomAudit.lean: ${missingStatic.join(", ")}`);
    } else {
      pass(
        "lean-axiom-audit-coverage",
        `All ${declaredTheorems.length} declared theorems listed in AxiomAudit.lean`
      );
    }

    // Run dynamic #print axioms audit if lake is on PATH (or --require-lean passed)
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
        execFileSync("lake", ["build"], { cwd: leanDir, stdio: "pipe", encoding: "utf8" });
        const out = execFileSync("lake", ["env", "lean", "AxiomAudit.lean"], {
          cwd: leanDir,
          stdio: "pipe",
          encoding: "utf8",
        });
        const axiomLines = out.split("\n").map((l) => l.trim()).filter(Boolean);
        const allowedAxioms = new Set(["propext", "Quot.sound"]);
        const badAxiomLines = [];
        const dynamicallyAudited = new Set();

        for (const line of axiomLines) {
          const nameMatch = line.match(/^'([^']+)'\s+/);
          if (nameMatch) dynamicallyAudited.add(nameMatch[1]);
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

        const missingDynamic = declaredTheorems.filter((t) => !dynamicallyAudited.has(t));
        if (axiomLines.length === 0) {
          fail("lean-axiom-audit", "AxiomAudit.lean produced no #print axioms output");
        } else if (badAxiomLines.length > 0) {
          fail("lean-axiom-audit", `Disallowed axioms detected: ${badAxiomLines.join(" | ")}`);
        } else if (missingDynamic.length > 0) {
          fail("lean-axiom-audit", `Declared theorems not verified in dynamic AxiomAudit output: ${missingDynamic.join(", ")}`);
        } else {
          pass("lean-axiom-audit", `All ${declaredTheorems.length}/${declaredTheorems.length} theorems dynamically verified with 0 custom/sorry/native axioms`);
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
      const hit = hasRealSleepInTest(fs.readFileSync(f, "utf8"));
      if (hit) sleepHits.push(`${rel} (${hit})`);
    }
    if (sleepHits.length === 0) {
      pass("zero-sleep-tests", `${testFiles.length} test files checked (0 real sleep promises/timers/Atomics.wait)`);
    } else {
      fail("zero-sleep-tests", `Found real sleep patterns in tests: ${sleepHits.join(", ")}`);
    }
  }

  console.log(`\nSummary: ${checks.filter((c) => c.ok).length}/${checks.length} ratchets passed.`);
  if (failures.length > 0) {
    process.exit(1);
  }
}
