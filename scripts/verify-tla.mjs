#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const EXPECTED_SHA256 = "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";
const DEFAULT_JAR = "/home/agent/.local/share/tla/tla2tools-v1.7.4.jar";
const JAR_PATH = process.env.TLA2TOOLS_JAR || DEFAULT_JAR;
const JAVA_BIN = process.env.JAVA_BIN || "java";

if (!fs.existsSync(JAR_PATH)) {
  console.error(`[verify-tla] Missing TLA+ jar at ${JAR_PATH}`);
  process.exit(1);
}

const actualSha = crypto.createHash("sha256").update(fs.readFileSync(JAR_PATH)).digest("hex");
if (actualSha !== EXPECTED_SHA256) {
  console.error(`[verify-tla] SHA256 mismatch for ${JAR_PATH}: expected ${EXPECTED_SHA256}, got ${actualSha}`);
  process.exit(1);
}
console.log(`[verify-tla] Verified tla2tools v1.7.4 SHA256 (${actualSha.slice(0, 16)}...)`);

const spec = path.join(REPO_ROOT, "formal", "tla", "TurnLifecycle.tla");

function runTlc(cfgName) {
  const cfg = path.join(REPO_ROOT, "formal", "tla", cfgName);
  const metadir = fs.mkdtempSync(path.join(os.tmpdir(), "tlc-ptp-"));
  try {
    const res = spawnSync(
      JAVA_BIN,
      ["-XX:+UseParallelGC", "-cp", JAR_PATH, "tlc2.TLC", "-deadlock", "-workers", "auto", "-metadir", metadir, "-config", cfg, spec],
      { encoding: "utf8" }
    );
    const output = `${res.stdout || ""}\n${res.stderr || ""}`;
    const statesMatch = output.match(/(\d+) states generated, (\d+) distinct states found/);
    const stats = statesMatch ? `${statesMatch[1]} generated / ${statesMatch[2]} distinct` : "unknown states";
    return { status: res.status, output, stats };
  } finally {
    fs.rmSync(metadir, { recursive: true, force: true });
  }
}

// 1. Fixed spec MUST pass
{
  const r = runTlc("TurnLifecycle_Fixed.cfg");
  if (r.status !== 0 || !r.output.includes("No error has been found")) {
    console.error("[verify-tla] FAIL: TurnLifecycle_Fixed.cfg did not pass TLC!\n", r.output);
    process.exit(1);
  }
  console.log(`  PASS  TurnLifecycle_Fixed.cfg (${r.stats})`);
}

// 2. BuggyTimer MUST fail with TLC exit code 12 specifically on NoStrandedView
{
  const r = runTlc("TurnLifecycle_BuggyTimer.cfg");
  if (r.status !== 12 || !r.output.includes("Invariant NoStrandedView is violated")) {
    console.error(`[verify-tla] FAIL: TurnLifecycle_BuggyTimer.cfg expected exit 12 + NoStrandedView violation, got exit ${r.status}!\n`, r.output);
    process.exit(1);
  }
  console.log(`  PASS  TurnLifecycle_BuggyTimer.cfg exited 12 as expected on NoStrandedView (${r.stats})`);
}

// 3. BuggyDoubleBank MUST fail with TLC exit code 12 specifically on NoDuplicateGameRecord
{
  const r = runTlc("TurnLifecycle_BuggyDoubleBank.cfg");
  if (r.status !== 12 || !r.output.includes("Invariant NoDuplicateGameRecord is violated")) {
    console.error(`[verify-tla] FAIL: TurnLifecycle_BuggyDoubleBank.cfg expected exit 12 + NoDuplicateGameRecord violation, got exit ${r.status}!\n`, r.output);
    process.exit(1);
  }
  console.log(`  PASS  TurnLifecycle_BuggyDoubleBank.cfg exited 12 as expected on NoDuplicateGameRecord (${r.stats})`);
}
