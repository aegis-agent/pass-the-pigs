#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  PIG_POSES,
  SPECIAL_OUTCOMES,
  SINGLES,
  DOUBLES,
  PTS,
  scorePigPair,
  resolveSpecialEffect,
} from "../src/scoring.js";
import {
  GAME_PHASES,
  GAME_ACTION_TYPES,
  GAME_PHASE_TRANSITIONS,
  newGame,
  reduceGame,
} from "../src/engine.js";
import { baseRules } from "../src/presets.js";
import {
  APP_VIEWS,
  APP_VIEW_EVENTS,
  transitionAppView,
} from "../src/session.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const OUTPUT_PATH = path.join(REPO_ROOT, "formal", "lean", "PassThePigs", "GeneratedTables.lean");

const POSE_TO_LEAN = {
  side_no_dot: "sideNoDot",
  side_dot: "sideDot",
  razorback: "razorback",
  trotter: "trotter",
  snouter: "snouter",
  jowler: "jowler",
};

const OUTCOME_TO_LEAN = {
  score: "score",
  pig_out: "pigOut",
};

const CATEGORY_TO_LEAN = {
  pig_out: "pigOut",
  sider: "sider",
  single: "single",
  double: "double",
  mixed: "mixed",
};

const SCORE_KEY_TO_LEAN = {
  pig_out: "pigOut",
  sider: "sider",
  razorback: "razorback",
  trotter: "trotter",
  snouter: "snouter",
  jowler: "jowler",
  dbl_razorback: "dblRazorback",
  dbl_trotter: "dblTrotter",
  dbl_snouter: "dblSnouter",
  dbl_jowler: "dblJowler",
  mixed: "mixed",
  kissing: "kissing",
};

const SPECIAL_TO_LEAN = {
  pig_out: "pigOut",
  oinker: "oinker",
  off_table: "offTable",
  piggyback: "piggyback",
  kissing: "kissing",
};

const EFFECT_KIND_TO_LEAN = {
  ignore: "ignore",
  wipeTurn: "wipeTurn",
  wipeTotal: "wipeTotal",
  eliminate: "eliminate",
  score: "score",
};

const PHASE_TO_LEAN = {
  playing: "playing",
  suddenDeath: "suddenDeath",
  over: "over",
};

const ACTION_TO_LEAN = {
  ADD: "add",
  ROLL_PAIR: "rollPair",
  UNDO: "undo",
  HOG_CALL: "hogCall",
  BANK: "bank",
  MANUAL_BANK: "manualBank",
  PIG_OUT: "pigOut",
  OINKER: "oinker",
  OFF_TABLE: "offTable",
  PIGGYBACK: "piggyback",
  SET_SCORE: "setScore",
};

const VIEW_TO_LEAN = {
  home: "home",
  setup: "setup",
  game: "game",
  over: "over",
  summary: "summary",
  history: "history",
};

const VIEW_EVENT_TO_LEAN = {
  hydrate_empty: "hydrateEmpty",
  hydrate_active: "hydrateActive",
  open_setup: "openSetup",
  open_history: "openHistory",
  back_home: "backHome",
  start_session: "startSession",
  resume_live: "resumeLive",
  resume_over: "resumeOver",
  resume_summary: "resumeSummary",
  timer_over: "timerOver",
  next_game: "nextGame",
  finish_session: "finishSession",
  rematch: "rematch",
  quit: "quit",
};

/**
 * Evaluate live `reduceGame` across every canonical terminal path so Lean 4
 * checks exact terminal outcome trichotomy & pot/roll cleanliness directly
 * on live production reducer outputs.
 */
function sampleLiveTerminalOutcomes() {
  const samples = [];

  // 1. Standard targetScore win
  {
    let g = newGame(["A", "B"], baseRules({ type: "targetScore", target: 20 }));
    g = reduceGame(g, { type: "ADD", key: "dbl_razorback" });
    g = reduceGame(g, { type: "BANK" });
    samples.push({ name: "targetWin", g });
  }

  // 2. Exact targetScore win
  {
    let g = newGame(["A", "B"], baseRules({ type: "targetScore", target: 20, mustHitExact: true }));
    g = reduceGame(g, { type: "ADD", key: "dbl_trotter" });
    g = reduceGame(g, { type: "BANK" });
    samples.push({ name: "exactWin", g });
  }

  // 3. Rounds tie (no suddenDeath)
  {
    let g = newGame(["A", "B"], baseRules({ type: "rounds", rounds: 1 }, { suddenDeath: false, piggyback: "wipeTotal" }));
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    samples.push({ name: "roundsTie", g });
  }

  // 4. lastLoses (3p)
  {
    let g = newGame(["A", "B", "C"], baseRules({ type: "targetScore", target: 20, winMode: "lastLoses" }));
    g = reduceGame(g, { type: "ADD", key: "dbl_razorback" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "dbl_trotter" });
    g = reduceGame(g, { type: "BANK" });
    samples.push({ name: "lastLosesEnd", g });
  }

  // 5. firstN win (3p, distinct scores)
  {
    let g = newGame(["A", "B", "C"], baseRules({ type: "targetScore", target: 20, winMode: "firstN", winCount: 2 }));
    g = reduceGame(g, { type: "ADD", key: "dbl_razorback" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "dbl_snouter" });
    g = reduceGame(g, { type: "BANK" });
    samples.push({ name: "firstNWin", g });
  }

  // 6. firstN tie (3p, equal scores, no suddenDeath)
  {
    let g = newGame(["A", "B", "C"], baseRules({ type: "targetScore", target: 20, winMode: "firstN", winCount: 2 }, { suddenDeath: false }));
    g = reduceGame(g, { type: "ADD", key: "dbl_razorback" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "dbl_trotter" });
    g = reduceGame(g, { type: "BANK" });
    samples.push({ name: "firstNTie", g });
  }

  // 7. Piggyback elimination win (2p)
  {
    let g = newGame(["A", "B"], baseRules({ type: "targetScore", target: 100 }, { piggyback: "eliminate" }));
    g = reduceGame(g, { type: "PIGGYBACK" });
    samples.push({ name: "piggybackElimWin", g });
  }

  // 8. Sudden death resolution win
  {
    let g = newGame(["A", "B"], baseRules({ type: "rounds", rounds: 1 }, { suddenDeath: true, piggyback: "wipeTotal" }));
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "sider" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "jowler" });
    g = reduceGame(g, { type: "BANK" });
    samples.push({ name: "suddenDeathWin", g });
  }

  // 9. Sudden death 3p round-end resolution via PIGGYBACK elimination of last player
  {
    let g = newGame(["A", "B", "C"], baseRules({ type: "rounds", rounds: 1 }, { suddenDeath: true, piggyback: "eliminate" }));
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    // Now in suddenDeath Round 0: A banks 20, B banks 10, C eliminated -> A wins immediately
    g = reduceGame(g, { type: "ADD", key: "dbl_razorback" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "PIGGYBACK" });
    samples.push({ name: "suddenDeathPiggybackElimWin", g });
  }

  return samples.map(({ name, g }) => ({
    name,
    status: PHASE_TO_LEAN[g.status],
    hasWinner: g.winnerId !== null,
    hasLoser: g.loserId !== null,
    isTie: Boolean(g.tie),
    pot: g.pot,
    rollsLen: g.rolls.length,
    hasPendingHogCall: g.pendingHogCall !== null,
  }));
}

function generateLeanSource() {
  const lines = [];
  lines.push("/-!");
  lines.push("  AUTO-GENERATED BY scripts/export-state-tables.mjs — DO NOT EDIT BY HAND.");
  lines.push("  Source of truth: src/scoring.js, src/engine.js, src/session.js, src/presets.js");
  lines.push("  Verify sync via: node scripts/export-state-tables.mjs --check");
  lines.push("-/");
  lines.push("");
  lines.push("namespace PassThePigs");
  lines.push("");

  // 1. PigPose inductive + properties
  lines.push("inductive PigPose where");
  for (const p of PIG_POSES) {
    lines.push(`  | ${POSE_TO_LEAN[p.key]}`);
  }
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  lines.push("def singleBasePts : PigPose → Nat");
  for (const p of PIG_POSES) {
    lines.push(`  | .${POSE_TO_LEAN[p.key]} => ${p.basePts}`);
  }
  lines.push("");

  lines.push("def isSidePose : PigPose → Bool");
  for (const p of PIG_POSES) {
    lines.push(`  | .${POSE_TO_LEAN[p.key]} => ${p.isSide}`);
  }
  lines.push("");

  // 2. PairOutcome, PairCategory, ScoreKey, PairScore
  lines.push("inductive PairOutcome where");
  lines.push("  | score");
  lines.push("  | pigOut");
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  lines.push("inductive PairCategory where");
  lines.push("  | pigOut");
  lines.push("  | sider");
  lines.push("  | single");
  lines.push("  | double");
  lines.push("  | mixed");
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  lines.push("inductive ScoreKey where");
  for (const leanKey of Object.values(SCORE_KEY_TO_LEAN)) {
    lines.push(`  | ${leanKey}`);
  }
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  lines.push("structure PairScore where");
  lines.push("  outcome : PairOutcome");
  lines.push("  category : PairCategory");
  lines.push("  key : ScoreKey");
  lines.push("  pts : Nat");
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  // 3. Exact 6x6 exported scorePair matrix from live scorePigPair(a, b)
  lines.push("def scorePair : PigPose → PigPose → PairScore");
  for (const a of PIG_POSES) {
    for (const b of PIG_POSES) {
      const res = scorePigPair(a.key, b.key);
      if (!res) throw new Error(`scorePigPair returned null for (${a.key}, ${b.key})`);
      lines.push(
        `  | .${POSE_TO_LEAN[a.key]}, .${POSE_TO_LEAN[b.key]} => ` +
          `{ outcome := .${OUTCOME_TO_LEAN[res.outcome]}, category := .${CATEGORY_TO_LEAN[res.category]}, key := .${SCORE_KEY_TO_LEAN[res.key]}, pts := ${res.pts} }`
      );
    }
  }
  lines.push("");

  // 4. Exported UI button table (SINGLES + DOUBLES + kissing) from live PTS
  lines.push("inductive ButtonKey where");
  const buttonEntries = [
    ...SINGLES.map((s) => ({ key: s.key, pts: PTS[s.key] })),
    ...DOUBLES.map((d) => ({ key: d.key, pts: PTS[d.key] })),
    { key: "kissing", pts: PTS.kissing },
  ];
  for (const e of buttonEntries) {
    lines.push(`  | ${SCORE_KEY_TO_LEAN[e.key]}`);
  }
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  lines.push("def buttonPts : ButtonKey → Nat");
  for (const e of buttonEntries) {
    lines.push(`  | .${SCORE_KEY_TO_LEAN[e.key]} => ${e.pts}`);
  }
  lines.push("");

  // 5. Special outcomes × ruleset modes from live resolveSpecialEffect
  lines.push("inductive SpecialOutcome where");
  for (const s of SPECIAL_OUTCOMES) {
    lines.push(`  | ${SPECIAL_TO_LEAN[s.key]}`);
  }
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  lines.push("inductive EffectKind where");
  lines.push("  | ignore");
  lines.push("  | wipeTurn");
  lines.push("  | wipeTotal");
  lines.push("  | eliminate");
  lines.push("  | score");
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  lines.push("structure SpecialEffect where");
  lines.push("  kind : EffectKind");
  lines.push("  pts : Nat");
  lines.push("  penalty : Nat");
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  lines.push("inductive SpecialRuleVariant where");
  const variants = [
    { name: "pigOutIgnore", special: "pig_out", ruleset: { pigOutPenalty: null } },
    { name: "pigOutTurn", special: "pig_out", ruleset: { pigOutPenalty: 0 } },
    { name: "pigOutPen5", special: "pig_out", ruleset: { pigOutPenalty: 5 } },
    { name: "oinkerWipeTotal", special: "oinker", ruleset: { oinker: "wipeTotal" } },
    { name: "oinkerWipeTurn", special: "oinker", ruleset: { oinker: "wipeTurn" } },
    { name: "offTableOff", special: "off_table", ruleset: { offTable: "off" } },
    { name: "offTableWipeTurn", special: "off_table", ruleset: { offTable: "wipeTurn" } },
    { name: "offTableWipeTotal", special: "off_table", ruleset: { offTable: "wipeTotal" } },
    { name: "piggybackEliminate", special: "piggyback", ruleset: { piggyback: "eliminate" } },
    { name: "piggybackWipeTotal", special: "piggyback", ruleset: { piggyback: "wipeTotal" } },
    { name: "piggybackOff", special: "piggyback", ruleset: { piggyback: "off" } },
    { name: "kissingOff", special: "kissing", ruleset: { kissingBacon: false } },
    { name: "kissingOn", special: "kissing", ruleset: { kissingBacon: true } },
  ];
  for (const v of variants) {
    lines.push(`  | ${v.name}`);
  }
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  lines.push("def specialEffectFor : SpecialRuleVariant → SpecialEffect");
  for (const v of variants) {
    const eff = resolveSpecialEffect(v.special, v.ruleset);
    if (!eff) throw new Error(`resolveSpecialEffect returned null for ${v.name}`);
    lines.push(
      `  | .${v.name} => { kind := .${EFFECT_KIND_TO_LEAN[eff.kind]}, pts := ${eff.pts}, penalty := ${eff.penalty} }`
    );
  }
  lines.push("");

  // 6. Game phases & transition matrix from live GAME_PHASE_TRANSITIONS
  lines.push("inductive GamePhase where");
  for (const p of GAME_PHASES) {
    lines.push(`  | ${PHASE_TO_LEAN[p]}`);
  }
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  lines.push("inductive GameAction where");
  for (const a of GAME_ACTION_TYPES) {
    lines.push(`  | ${ACTION_TO_LEAN[a]}`);
  }
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  lines.push("def allowedGameTransition : GamePhase → GameAction → GamePhase → Bool");
  for (const from of GAME_PHASES) {
    for (const act of GAME_ACTION_TYPES) {
      const allowed = GAME_PHASE_TRANSITIONS[from]?.[act] || [];
      for (const to of GAME_PHASES) {
        lines.push(
          `  | .${PHASE_TO_LEAN[from]}, .${ACTION_TO_LEAN[act]}, .${PHASE_TO_LEAN[to]} => ${allowed.includes(to)}`
        );
      }
    }
  }
  lines.push("");

  // 7. Live-sampled terminal outcome records from reduceGame
  const terminalSamples = sampleLiveTerminalOutcomes();
  lines.push("inductive TerminalSample where");
  for (const s of terminalSamples) {
    lines.push(`  | ${s.name}`);
  }
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  lines.push("structure TerminalOutcomeSnap where");
  lines.push("  status : GamePhase");
  lines.push("  hasWinner : Bool");
  lines.push("  hasLoser : Bool");
  lines.push("  isTie : Bool");
  lines.push("  pot : Nat");
  lines.push("  rollsLen : Nat");
  lines.push("  hasPendingHogCall : Bool");
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  lines.push("def terminalSampleSnap : TerminalSample → TerminalOutcomeSnap");
  for (const s of terminalSamples) {
    lines.push(
      `  | .${s.name} => { status := .${s.status}, hasWinner := ${s.hasWinner}, hasLoser := ${s.hasLoser}, isTie := ${s.isTie}, pot := ${s.pot}, rollsLen := ${s.rollsLen}, hasPendingHogCall := ${s.hasPendingHogCall} }`
    );
  }
  lines.push("");

  // 8. App view transitions from live APP_VIEW_TRANSITIONS
  lines.push("inductive AppView where");
  for (const v of APP_VIEWS) {
    lines.push(`  | ${VIEW_TO_LEAN[v]}`);
  }
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  lines.push("inductive AppViewEvent where");
  for (const e of APP_VIEW_EVENTS) {
    lines.push(`  | ${VIEW_EVENT_TO_LEAN[e]}`);
  }
  lines.push("  deriving DecidableEq, Repr");
  lines.push("");

  lines.push("def nextAppView : AppView → AppViewEvent → AppView");
  for (const v of APP_VIEWS) {
    for (const e of APP_VIEW_EVENTS) {
      const dest = transitionAppView(v, e);
      lines.push(`  | .${VIEW_TO_LEAN[v]}, .${VIEW_EVENT_TO_LEAN[e]} => .${VIEW_TO_LEAN[dest]}`);
    }
  }
  lines.push("");
  lines.push("end PassThePigs");
  lines.push("");
  return lines.join("\n");
}

const checkMode = process.argv.includes("--check");
const generated = generateLeanSource();

if (checkMode) {
  if (!fs.existsSync(OUTPUT_PATH)) {
    console.error(`[export-state-tables] MISSING generated Lean file: ${OUTPUT_PATH}`);
    process.exit(1);
  }
  const existing = fs.readFileSync(OUTPUT_PATH, "utf8");
  if (existing !== generated) {
    console.error(
      `[export-state-tables] DRIFT DETECTED: ${path.relative(REPO_ROOT, OUTPUT_PATH)} is out of sync with live src/. Run: node scripts/export-state-tables.mjs`
    );
    process.exit(1);
  }
  console.log(`[export-state-tables] OK: ${path.relative(REPO_ROOT, OUTPUT_PATH)} matches live production tables.`);
} else {
  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, generated, "utf8");
  console.log(`[export-state-tables] Wrote ${path.relative(REPO_ROOT, OUTPUT_PATH)} (${generated.split("\n").length} lines).`);
}
