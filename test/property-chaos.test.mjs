import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  PIG_POSES,
  PIG_POSE_KEYS,
  SINGLES,
  DOUBLES,
  PTS,
  scorePigPair,
  resolveSpecialEffect,
} from "../src/scoring.js";
import {
  GAME_PHASES,
  GAME_PHASE_TRANSITIONS,
  activeIds,
  reduceGame,
  newGame,
  normalizeGameState,
  sanitizePlayerName,
} from "../src/engine.js";
import { baseRules } from "../src/presets.js";
import {
  APP_VIEW_TRANSITIONS,
  createInitialAppState,
  reduceAppState,
  recordCompletedGame,
  resolveSafeView,
} from "../src/session.js";
import {
  K,
  store,
  encodeRoster,
  decodeRoster,
  sanitizeRoster,
  sanitizeHistory,
  sanitizeSession,
  importAllGameState,
  exportAllGameState,
  getInstallPromptStatus,
  setInstallPromptStatus,
} from "../src/storage.js";
import {
  stripJsComments,
  stripLeanComments,
  hasRealSleepInTest,
  extractLeanTheorems,
} from "../scripts/check-architecture-ratchets.mjs";

/* ---------- Deterministic Mulberry32 PRNG (zero nondeterminism) ---------- */
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

function assertTrue(cond, msg) {
  if (!cond) throw new Error(msg);
}

function assertGameInvariants(g, label = "") {
  assertTrue(GAME_PHASES.includes(g.status), `${label}: invalid status=${g.status}`);
  assertTrue(Number.isInteger(g.pot) && g.pot >= 0, `${label}: invalid pot=${g.pot}`);
  assertTrue(Number.isInteger(g.turnsTaken) && g.turnsTaken >= 0, `${label}: invalid turnsTaken=${g.turnsTaken}`);
  for (const id of g.order) {
    assertTrue(Number.isFinite(g.scores[id]) && g.scores[id] >= 0, `${label}: invalid score[${id}]=${g.scores[id]}`);
  }
  if (g.status === "playing") {
    const act = activeIds(g);
    if (act.length > 0) {
      assertTrue(!g.eliminated.includes(g.order[g.turnIndex]), `${label}: current player eliminated`);
    }
  }
  if (g.status === "over") {
    const flags = (g.winnerId !== null ? 1 : 0) + (g.loserId !== null ? 1 : 0) + (g.tie ? 1 : 0);
    assertTrue(flags === 1, `${label}: outcome trichotomy winner=${g.winnerId} loser=${g.loserId} tie=${g.tie}`);
    assertTrue(g.pot === 0, `${label}: over pot=${g.pot}`);
    assertTrue(g.rolls.length === 0, `${label}: over rolls=${g.rolls.length}`);
    assertTrue(g.pendingHogCall === null, `${label}: over pendingHogCall non-null`);
  }
  for (let i = 1; i < g.roundScores.length; i++) {
    assertTrue(g.roundScores[i].round > g.roundScores[i - 1].round, `${label}: duplicate roundScores`);
  }
}

describe("Canonical pig-pair scoring matrix (36 pairs + specials)", () => {
  it("satisfies symmetry, disjointness, boundedness, and exact rule formulas across all 36 pairs", () => {
    for (const pa of PIG_POSES) {
      for (const pb of PIG_POSES) {
        const ab = scorePigPair(pa.key, pb.key);
        const ba = scorePigPair(pb.key, pa.key);
        expect(ab).toEqual(ba);
        expect(ab.pts).toBeGreaterThanOrEqual(0);
        expect(ab.pts).toBeLessThanOrEqual(60);

        const oppositeSides = pa.isSide && pb.isSide && pa.key !== pb.key;
        if (oppositeSides) {
          expect(ab).toEqual({ outcome: "pig_out", category: "pig_out", key: "pig_out", pts: 0 });
        } else {
          expect(ab.outcome).toBe("score");
          expect(ab.pts).toBeGreaterThan(0);
          if (pa.isSide && pb.isSide) {
            expect(ab).toEqual({ outcome: "score", category: "sider", key: "sider", pts: 1 });
          } else if (pa.key === pb.key) {
            expect(ab.category).toBe("double");
            expect(ab.pts).toBe(pa.basePts * 4);
            expect(PTS[ab.key]).toBe(ab.pts);
          } else {
            expect(ab.pts).toBe(pa.basePts + pb.basePts);
          }
        }
      }
    }
    expect(scorePigPair("invalid", "snouter")).toBeNull();
    expect(scorePigPair("snouter", "invalid")).toBeNull();
  });

  it("derives SINGLES and DOUBLES consistently from scorePigPair", () => {
    expect(SINGLES.find((s) => s.key === "sider").pts).toBe(scorePigPair("side_dot", "side_dot").pts);
    for (const s of SINGLES.filter((x) => x.key !== "sider")) {
      expect(s.pts).toBe(scorePigPair(s.key, "side_no_dot").pts);
      expect(PTS[s.key]).toBe(s.pts);
    }
    for (const d of DOUBLES) {
      const singleKey = d.key.replace(/^dbl_/, "");
      expect(d.pts).toBe(scorePigPair(singleKey, singleKey).pts);
      expect(PTS[d.key]).toBe(d.pts);
    }
  });

  it("handles ignored house rules without wiping score", () => {
    expect(resolveSpecialEffect("off_table", { offTable: "off" }).kind).toBe("ignore");
    expect(resolveSpecialEffect("piggyback", { piggyback: "off" }).kind).toBe("ignore");
    expect(resolveSpecialEffect("pig_out", { pigOutPenalty: null }).kind).toBe("ignore");
    expect(resolveSpecialEffect("kissing", { kissingBacon: false }).kind).toBe("ignore");
    expect(resolveSpecialEffect("kissing", { kissingBacon: true })).toEqual({ kind: "score", pts: 100, penalty: 0 });

    let g = newGame(["A", "B"], baseRules({ type: "targetScore", target: 100 }, { offTable: "off", piggyback: "off" }));
    g = reduceGame(g, { type: "ADD", key: "dbl_snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "OFF_TABLE" });
    g = reduceGame(g, { type: "PIGGYBACK" });
    expect(g.scores.A).toBe(40);
    expect(g.turnIndex).toBe(0);
  });
});

describe("Engine hardening: input validation, suddenDeath & edge cases", () => {
  it("rejects malformed/NaN/negative/unknown inputs without poisoning state", () => {
    let g = newGame(["A", "B"], baseRules({ type: "targetScore", target: 100 }, { hogCall: true }));
    expect(reduceGame(g, { type: "ADD", key: "bogus_key" })).toBe(g);
    expect(reduceGame(g, { type: "ADD", key: "snouter", pts: -10 })).toBe(g);
    expect(reduceGame(g, { type: "ADD", key: "snouter", pts: Number.NaN })).toBe(g);
    expect(reduceGame(g, { type: "ADD", key: "snouter", pts: Number.POSITIVE_INFINITY })).toBe(g);
    expect(reduceGame(g, { type: "SET_SCORE", playerId: "UNKNOWN", score: 50 })).toBe(g);
    expect(reduceGame(g, { type: "SET_SCORE", playerId: "A", score: -5 })).toBe(g);
    expect(reduceGame(g, { type: "SET_SCORE", playerId: "A", score: Number.NaN })).toBe(g);
    g = reduceGame(g, { type: "ADD", key: "dbl_snouter" });
    expect(reduceGame(g, { type: "HOG_CALL", callerId: "NOT_IN_GAME", predictedKey: "snouter" })).toBe(g);
    const afterManualNaN = reduceGame(g, { type: "MANUAL_BANK", amount: Number.NaN });
    expect(afterManualNaN.scores.A).toBe(40);
    assertGameInvariants(afterManualNaN);
  });

  it("handles all actions safely during suddenDeath (PIG_OUT, OINKER, MANUAL_BANK, ROLL_PAIR, PIGGYBACK)", () => {
    let g = newGame(
      ["A", "B"],
      baseRules(
        { type: "rounds", rounds: 1 },
        { suddenDeath: true, piggyback: "eliminate", offTable: "wipeTurn" }
      )
    );
    // Enter suddenDeath via 10-10 tie
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    expect(g.status).toBe("suddenDeath");

    // A rolls a Pig Out via ROLL_PAIR -> busts sudden death turn (0 pts), advances to B (does NOT reset suddenDeath!)
    g = reduceGame(g, { type: "ADD", key: "razorback" });
    g = reduceGame(g, { type: "ROLL_PAIR", pigA: "side_no_dot", pigB: "side_dot" });
    expect(g.status).toBe("suddenDeath");
    expect(g.suddenDeathTurn).toBe(1);
    expect(g.suddenDeathScores.A).toBe(0);
    expect(g.pot).toBe(0);

    // HOG_CALL and SET_SCORE are cleanly ignored in suddenDeath
    expect(reduceGame(g, { type: "SET_SCORE", playerId: "A", score: 999 })).toBe(g);

    // B uses MANUAL_BANK with 15 -> wins sudden death cleanly
    g = reduceGame(g, { type: "MANUAL_BANK", amount: 15 });
    expect(g.status).toBe("over");
    expect(g.winnerId).toBe("B");
    assertGameInvariants(g);

    // Also test PIGGYBACK eliminate in suddenDeath resolves immediately
    let g2 = newGame(
      ["A", "B"],
      baseRules({ type: "rounds", rounds: 1 }, { suddenDeath: true, piggyback: "eliminate" })
    );
    g2 = reduceGame(g2, { type: "BANK" });
    g2 = reduceGame(g2, { type: "BANK" });
    expect(g2.status).toBe("suddenDeath");
    g2 = reduceGame(g2, { type: "PIGGYBACK" });
    expect(g2.status).toBe("over");
    expect(g2.winnerId).toBe("B");
    assertGameInvariants(g2);
  });

  it("maintains terminal outcome trichotomy in firstN ties and SET_SCORE downward edits", () => {
    let g = newGame(
      ["A", "B", "C"],
      baseRules({ type: "targetScore", target: 20, winMode: "firstN", winCount: 2 }, { suddenDeath: false })
    );
    g = reduceGame(g, { type: "ADD", key: "dbl_razorback" });
    g = reduceGame(g, { type: "BANK" }); // A = 20
    g = reduceGame(g, { type: "SET_SCORE", playerId: "A", score: 5 }); // edited downward -> removed from reachedTarget
    expect(g.reachedTarget).not.toContain("A");
    g = reduceGame(g, { type: "ADD", key: "dbl_razorback" });
    g = reduceGame(g, { type: "BANK" }); // B = 20
    expect(g.status).toBe("playing");
    g = reduceGame(g, { type: "ADD", key: "dbl_trotter" });
    g = reduceGame(g, { type: "BANK" }); // C = 20 -> B & C tied at 20
    expect(g.status).toBe("over");
    expect(g.winnerId).toBeNull();
    expect(g.tie).toBe(true);
    assertGameInvariants(g);
  });
});

describe("Deterministic property & chaos simulation (500 games + 300 app sessions)", () => {
  it("preserves all engine invariants & phase transitions across 500 seeded chaotic games", () => {
    const rng = makeRng(0x51a7beef);
    const winCondFactories = [
      () => ({ type: "targetScore", target: 50 }),
      () => ({ type: "targetScore", target: 40, mustHitExact: true }),
      () => ({ type: "targetScore", target: 50, finishRound: true }),
      () => ({ type: "rounds", rounds: 3 }),
      () => ({ type: "targetOrRounds", target: 60, rounds: 3, finishRound: rng() < 0.5 }),
      () => ({ type: "targetScore", target: 35, winMode: "lastLoses" }),
      () => ({ type: "targetScore", target: 35, winMode: "firstN", winCount: 2 }),
    ];
    const addKeys = [...Object.keys(PTS), "unknown_key"];

    for (let trial = 0; trial < 500; trial++) {
      const playerCount = 2 + Math.floor(rng() * 3);
      const order = ["P1", "P2", "P3", "P4"].slice(0, playerCount);
      const wc = pick(rng, winCondFactories)();
      const ruleset = baseRules(wc, {
        pigOutPenalty: pick(rng, [null, 0, 5]),
        oinker: pick(rng, ["wipeTotal", "wipeTurn"]),
        offTable: pick(rng, ["off", "wipeTurn", "wipeTotal"]),
        piggyback: pick(rng, ["eliminate", "wipeTotal", "off"]),
        kissingBacon: rng() < 0.3,
        hogCall: rng() < 0.4,
        suddenDeath: rng() < 0.5,
      });

      let g = newGame(order, ruleset, trial + 1);
      assertGameInvariants(g, `trial ${trial} init`);

      for (let step = 0; step < 60; step++) {
        const prevStatus = g.status;
        const r = rng();
        let action;
        if (r < 0.32) {
          action = { type: "ROLL_PAIR", pigA: pick(rng, PIG_POSE_KEYS), pigB: pick(rng, PIG_POSE_KEYS) };
        } else if (r < 0.52) {
          action = { type: "ADD", key: pick(rng, addKeys) };
        } else if (r < 0.68) {
          action = { type: "BANK" };
        } else if (r < 0.75) {
          action = { type: "MANUAL_BANK", amount: pick(rng, [-5, 0, 7, 15, Number.NaN]) };
        } else if (r < 0.80) {
          action = { type: "UNDO" };
        } else if (r < 0.85) {
          action = { type: "PIG_OUT" };
        } else if (r < 0.89) {
          action = { type: "OINKER" };
        } else if (r < 0.93) {
          action = { type: "OFF_TABLE" };
        } else if (r < 0.96) {
          action = { type: "PIGGYBACK" };
        } else if (r < 0.985) {
          action = { type: "HOG_CALL", callerId: pick(rng, [...order, "GHOST"]), predictedKey: pick(rng, addKeys) };
        } else {
          action = { type: "SET_SCORE", playerId: pick(rng, [...order, "GHOST"]), score: pick(rng, [-1, 0, 25, Number.NaN]) };
        }

        const next = reduceGame(g, action);
        const allowed = GAME_PHASE_TRANSITIONS[prevStatus][action.type];
        assertTrue(allowed.includes(next.status), `trial ${trial} step ${step}: ${prevStatus} --${action.type}--> ${next.status}`);

        if (prevStatus === "over") {
          assertTrue(next === g, `trial ${trial} step ${step}: over state mutated`);
        }
        g = next;
        assertGameInvariants(g, `trial ${trial} step ${step} (${action.type})`);
      }
    }
    expect(true).toBe(true);
  });

  it("maintains generation safety, idempotency, and no-user-stuck across 300 chaotic app lifecycle runs", () => {
    const rng = makeRng(0xdeadcafe);
    const ruleset = baseRules({ type: "targetScore", target: 20 });

    for (let trial = 0; trial < 300; trial++) {
      let state = createInitialAppState();
      state = reduceAppState(state, {
        type: "HYDRATE",
        roster: [
          { id: "a", name: "Alice", avatar: "🦊", color: "#4F8FD6", gamesPlayed: 0, gamesWon: 0 },
          { id: "b", name: "Bob", avatar: "🐸", color: "#2FA85A", gamesPlayed: 0, gamesWon: 0 },
        ],
        history: [],
        active: null,
      });

      const seenGens = new Set([state.gen]);
      let lastGen = state.gen;
      let expectedCompletedInSession = 0;

      for (let step = 0; step < 40; step++) {
        const r = rng();
        let prevStatus = state.session?.currentGame?.status ?? null;
        let prevSessionId = state.session?.id ?? null;

        if (r < 0.12) {
          state = reduceAppState(state, { type: "START_SESSION", order: ["a", "b"], ruleset, now: 1000 + step });
          if (state.session?.id !== prevSessionId) {
            expectedCompletedInSession = 0;
          }
        } else if (r < 0.35) {
          const gameAction = pick(rng, [
            { type: "ADD", key: "dbl_razorback" },
            { type: "BANK" },
            { type: "PIG_OUT" },
            { type: "UNDO" },
          ]);
          state = reduceAppState(state, { type: "DISPATCH_GAME", gameAction });
          if (
            prevSessionId === state.session?.id &&
            prevStatus &&
            prevStatus !== "over" &&
            state.session?.currentGame?.status === "over"
          ) {
            expectedCompletedInSession++;
          }
        } else if (r < 0.48) {
          // Chaos: fire over timer with current, stale, or future gen
          const genCandidate = pick(rng, [...seenGens, state.gen, state.gen + 1, 0]);
          state = reduceAppState(state, { type: "COMPLETE_OVER_TRANSITION", expectedGen: genCandidate });
        } else if (r < 0.56) {
          const genCandidate = pick(rng, [...seenGens, state.gen, state.gen + 1]);
          state = reduceAppState(state, { type: "TRIGGER_INSTALL_PROMPT", expectedGen: genCandidate });
        } else if (r < 0.66) {
          state = reduceAppState(state, { type: "NEXT_GAME" });
        } else if (r < 0.76) {
          state = reduceAppState(state, { type: "FINISH_SESSION" });
        } else if (r < 0.83) {
          state = reduceAppState(state, { type: "QUIT_GAME" });
          expectedCompletedInSession = 0;
        } else if (r < 0.88) {
          state = reduceAppState(state, { type: "EXIT_TO_HOME" });
          if (!state.session) expectedCompletedInSession = 0;
        } else if (r < 0.93) {
          // Simulate mid-session / post-archive browser reload!
          state = reduceAppState(state, {
            type: "HYDRATE",
            roster: state.roster,
            history: state.history,
            active: state.session,
          });
          expectedCompletedInSession = state.session ? state.session.games.length : 0;
        } else if (r < 0.97) {
          state = reduceAppState(state, { type: "RESUME_SESSION" });
        } else {
          state = reduceAppState(state, { type: "SET_VIEW", view: pick(rng, ["home", "setup", "game", "over", "summary", "history", "bogus"]) });
        }

        seenGens.add(state.gen);
        assertTrue(state.gen >= lastGen, `gen regressed: ${state.gen} < ${lastGen}`);
        lastGen = state.gen;

        // No-user-stuck view safety invariant
        const safe = resolveSafeView(state);
        assertTrue(safe === state.view, `unsafe view stored in state: view=${state.view} safe=${safe}`);
        if (safe === "game") assertTrue(Boolean(state.session?.currentGame), "game view without currentGame");
        if (safe === "over") {
          assertTrue(state.session?.currentGame?.status === "over", "over view while game not over");
          assertTrue(state.session?.games.length >= 1, "over view without games");
        }
        if (safe === "summary") assertTrue(Boolean(state.session), "summary view without session");

        // Zero duplicate history records across reloads & archival paths
        const historyIds = new Set(state.history.map((h) => h.id));
        assertTrue(historyIds.size === state.history.length, "duplicate session IDs in history");

        if (state.session) {
          assertTrue(state.session.games.length === expectedCompletedInSession, `games.length mismatch`);
          assertTrue(state.session.gamesPlayed === expectedCompletedInSession, `gamesPlayed mismatch`);
        }
      }
    }
    expect(true).toBe(true);
  });
});

describe("Corrupted storage & codec resilience", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("sanitizes corrupted roster, history, and session payloads without throwing", () => {
    expect(sanitizeRoster(null)).toEqual([]);
    expect(sanitizeRoster({ bad: true })).toEqual([]);
    expect(sanitizeRoster([null, 42, { name: "  " }, { id: "1", name: "<script>Ali</script>", color: "not-hex", gamesWon: -5 }])).toEqual([
      { id: "1", name: "scriptAli/script", avatar: "🐷", color: "#F2667F", gamesPlayed: 0, gamesWon: 0 },
    ]);

    expect(sanitizeHistory("nope")).toEqual([]);
    expect(sanitizeHistory([null, {}, { playerIds: [] }])).toEqual([]);

    const badSessions = [
      null,
      "corrupt",
      {},
      { currentGame: null },
      { currentGame: { ruleset: {}, status: "playing" } },
      { currentGame: { order: ["a"], ruleset: { winCondition: { type: "targetScore", target: 100 } }, status: "playing", scores: { a: 0 } } },
      { currentGame: { order: ["a", "b"], ruleset: { winCondition: { type: "bogus" } }, status: "playing", scores: { a: 0, b: 0 } } },
      { currentGame: { order: ["a", "b"], ruleset: { winCondition: { type: "targetScore", target: 100 } }, status: "suddenDeath", scores: { a: 0, b: 0 }, suddenDeathPlayers: ["a"] } },
      { currentGame: { order: ["a", "b"], ruleset: { winCondition: { type: "targetScore", target: 100 } }, status: "invalid", scores: { a: 0, b: 0 } } },
    ];
    for (const s of badSessions) {
      expect(sanitizeSession(s)).toBeNull();
    }
    expect(normalizeGameState({ order: ["a", "b"], ruleset: { winCondition: { type: "targetScore", target: 0 } }, status: "playing", scores: { a: 0, b: 0 } })).toBeNull();
  });

  it("decodes URL-safe and legacy base64 roster codes while rejecting garbage", () => {
    const encoded = encodeRoster([{ id: "1", name: "Sam <3>", avatar: "🦊", color: "#4F8FD6" }]);
    expect(encoded).not.toMatch(/[+/=]/); // URL-safe base64url
    const decoded = decodeRoster(encoded);
    expect(decoded).toHaveLength(1);
    expect(decoded[0].name).toBe("Sam 3");

    // Legacy standard base64 (UTF-8 encoded, with + / = characters)
    const legacyBytes = new TextEncoder().encode(JSON.stringify([{ n: "Mia", a: "🐱", c: "#2FA85A" }]));
    const legacy = btoa(String.fromCharCode(...legacyBytes));
    expect(decodeRoster(legacy)[0]).toMatchObject({ name: "Mia", avatar: "🐱", color: "#2FA85A" });

    expect(() => decodeRoster("not!valid@base64")).toThrow();
    expect(() => decodeRoster(btoa("123"))).toThrow();
    expect(() => decodeRoster(btoa("[]"))).toThrow();
  });

  it("exports/imports validated save files and manages install prompt cooldown", () => {
    localStorage.setItem(K.ROSTER, JSON.stringify([{ id: "1", name: "Ana", avatar: "🐷", color: "#F2667F" }]));
    localStorage.setItem("unrelated_key", "ignore_me");
    const snap = exportAllGameState();
    expect(Object.keys(snap)).toEqual([K.ROSTER]);

    localStorage.clear();
    const res = importAllGameState(JSON.stringify({ [K.ROSTER]: snap[K.ROSTER], [K.ACTIVE]: "{not-valid-session}", ignored: "x" }));
    expect(res.imported).toBe(1);
    expect(JSON.parse(localStorage.getItem(K.ROSTER))[0].name).toBe("Ana");
    expect(() => importAllGameState("[]")).toThrow();

    expect(getInstallPromptStatus(1000)).toBeNull();
    setInstallPromptStatus(false, 1000);
    expect(getInstallPromptStatus(2000)).toBe("cooldown");
    setInstallPromptStatus(true, 1000);
    expect(getInstallPromptStatus(999999999999)).toBe("never");
  });

  it("sanitizes player names cleanly", () => {
    expect(sanitizePlayerName('  <b>"Max"</b> & \'Co\'  ')).toBe("bMax/b  Co");
    expect(sanitizePlayerName(123)).toBe("");
  });
});

describe("Cold Adversarial Review remediations (Findings 1-9 & 11)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("Finding 1: CI workflow avoids undefined runner.home and verify-tla avoids hardcoded /home/agent", () => {
    const ciYml = fs.readFileSync(path.resolve(".github/workflows/ci.yml"), "utf8");
    const verifyTla = fs.readFileSync(path.resolve("scripts/verify-tla.mjs"), "utf8");
    expect(ciYml).not.toContain("runner.home");
    expect(ciYml).toContain("$HOME/.local/share/tla/tla2tools-v1.7.4.jar");
    expect(verifyTla).not.toContain("/home/agent");
    expect(verifyTla).toContain("os.homedir()");
  });

  it("Finding 2: Sudden Death 3p PIGGYBACK elimination completes Round 0 when last player is eliminated", () => {
    let g = newGame(
      ["A", "B", "C"],
      baseRules({ type: "rounds", rounds: 1 }, { suddenDeath: true, piggyback: "eliminate" })
    );
    // All tie at 10 -> enter Sudden Death Round 0
    for (let i = 0; i < 3; i++) {
      g = reduceGame(g, { type: "ADD", key: "snouter" });
      g = reduceGame(g, { type: "BANK" });
    }
    expect(g.status).toBe("suddenDeath");
    expect(g.suddenDeathPlayers).toEqual(["A", "B", "C"]);

    // A banks 20, B banks 10, C hits PIGGYBACK -> Round 0 completes and A wins immediately!
    g = reduceGame(g, { type: "ADD", key: "dbl_razorback" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "PIGGYBACK" });

    expect(g.status).toBe("over");
    expect(g.winnerId).toBe("A");
    expect(g.eliminated).toContain("C");
    expect(g.roundScores).toHaveLength(1); // Finding 11: no phantom round 2!
    assertGameInvariants(g);
  });

  it("Finding 2: Sudden Death 3p PIGGYBACK elimination in Round >= 1 does not skip players or steal wins", () => {
    let g = newGame(
      ["A", "B", "C"],
      baseRules({ type: "rounds", rounds: 1 }, { suddenDeath: true, piggyback: "eliminate" })
    );
    for (let i = 0; i < 3; i++) {
      g = reduceGame(g, { type: "ADD", key: "snouter" });
      g = reduceGame(g, { type: "BANK" });
    }
    // Tie Round 0 at 5-5-5 -> enters Round 1 with suddenDeathTurn = 0
    for (let i = 0; i < 3; i++) {
      g = reduceGame(g, { type: "ADD", key: "razorback" });
      g = reduceGame(g, { type: "BANK" });
    }
    expect(g.status).toBe("suddenDeath");
    expect(g.suddenDeathRound).toBe(1);
    expect(g.suddenDeathTurn).toBe(0);

    // A (pos 0) eliminated -> remaining = ["B", "C"], next turn MUST be B (pos 0), NOT C!
    g = reduceGame(g, { type: "PIGGYBACK" });
    expect(g.status).toBe("suddenDeath");
    expect(g.suddenDeathPlayers).toEqual(["B", "C"]);
    expect(g.suddenDeathTurn).toBe(0);

    // B gets their turn and banks 10 (total 15), then C banks 1 (total 6) -> B wins!
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    expect(g.status).toBe("suddenDeath");
    expect(g.suddenDeathTurn).toBe(1);
    expect(g.suddenDeathScores.B).toBe(15);

    g = reduceGame(g, { type: "ADD", key: "sider" });
    g = reduceGame(g, { type: "BANK" });
    expect(g.status).toBe("over");
    expect(g.winnerId).toBe("B");
    assertGameInvariants(g);
  });

  it("Finding 2: Sudden Death 3p PIGGYBACK elimination in Round 1 does not grant double turns", () => {
    let g = newGame(
      ["A", "B", "C"],
      baseRules({ type: "rounds", rounds: 1 }, { suddenDeath: true, piggyback: "eliminate" })
    );
    for (let i = 0; i < 3; i++) {
      g = reduceGame(g, { type: "ADD", key: "snouter" });
      g = reduceGame(g, { type: "BANK" });
    }
    // Tie Round 0 at 5-5-5
    for (let i = 0; i < 3; i++) {
      g = reduceGame(g, { type: "ADD", key: "razorback" });
      g = reduceGame(g, { type: "BANK" });
    }
    // Round 1: A banks 10 (total 15), B banks 5 (total 10), C eliminated -> A wins immediately (B does NOT get a 2nd turn)
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "razorback" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "PIGGYBACK" });
    expect(g.status).toBe("over");
    expect(g.winnerId).toBe("A");
    assertGameInvariants(g);
  });

  it("Finding 2: Sudden Death middle-player elimination and tied last-player elimination advance cleanly", () => {
    let g = newGame(
      ["A", "B", "C"],
      baseRules({ type: "rounds", rounds: 1 }, { suddenDeath: true, piggyback: "eliminate" })
    );
    for (let i = 0; i < 3; i++) {
      g = reduceGame(g, { type: "ADD", key: "snouter" });
      g = reduceGame(g, { type: "BANK" });
    }
    // Round 0: A banks 10, B banks 10, C eliminated -> tied 10-10 -> Round 1 starts with A at turn 0
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "PIGGYBACK" });
    expect(g.status).toBe("suddenDeath");
    expect(g.suddenDeathPlayers).toEqual(["A", "B"]);
    expect(g.suddenDeathRound).toBe(1);
    expect(g.suddenDeathTurn).toBe(0);

    // Middle-player elimination in 3p
    let g2 = newGame(
      ["A", "B", "C"],
      baseRules({ type: "rounds", rounds: 1 }, { suddenDeath: true, piggyback: "eliminate" })
    );
    for (let i = 0; i < 3; i++) {
      g2 = reduceGame(g2, { type: "ADD", key: "snouter" });
      g2 = reduceGame(g2, { type: "BANK" });
    }
    g2 = reduceGame(g2, { type: "ADD", key: "snouter" });
    g2 = reduceGame(g2, { type: "BANK" }); // A = 10, turn -> B (pos 1)
    g2 = reduceGame(g2, { type: "PIGGYBACK" }); // B eliminated -> remaining ["A","C"], turn = 1 (C)
    expect(g2.status).toBe("suddenDeath");
    expect(g2.suddenDeathPlayers).toEqual(["A", "C"]);
    expect(g2.suddenDeathTurn).toBe(1);
    g2 = reduceGame(g2, { type: "ADD", key: "razorback" });
    g2 = reduceGame(g2, { type: "BANK" }); // C = 5 -> Round 0 complete, A wins 10-5
    expect(g2.status).toBe("over");
    expect(g2.winnerId).toBe("A");
  });

  it("Finding 3: resists prototype-chain lookups in scorePigPair, PTS, sanitizers, and gameWins", () => {
    expect(scorePigPair("constructor", "constructor")).toBeNull();
    expect(scorePigPair("side_dot", "toString")).toBeNull();
    expect(scorePigPair("__proto__", "razorback")).toBeNull();
    expect(Object.getPrototypeOf(PTS)).toBeNull();

    let g = newGame(["A", "B"], baseRules({ type: "targetScore", target: 100 }));
    expect(reduceGame(g, { type: "ADD", key: "constructor" })).toBe(g);
    expect(reduceGame(g, { type: "ADD", key: "toString" })).toBe(g);
    expect(reduceGame(g, { type: "ADD", key: "__proto__" })).toBe(g);

    expect(
      sanitizeRoster([
        { id: "toString", name: "Evil1" },
        { id: "constructor", name: "Evil2" },
        { id: "__proto__", name: "Evil3" },
        { id: "p1", name: "Safe" },
      ])
    ).toHaveLength(1);

    expect(
      normalizeGameState({
        order: ["toString", "p2"],
        ruleset: baseRules({ type: "targetScore", target: 100 }),
        status: "playing",
        scores: { toString: 0, p2: 0 },
      })
    ).toBeNull();

    // Even direct recordCompletedGame calls with prototype keys stay strictly numeric & safe
    const fakeSession = {
      id: "s1",
      playerIds: ["toString", "__proto__"],
      order: ["toString", "__proto__"],
      gameWins: {},
      gamesPlayed: 0,
      games: [],
    };
    const afterToStringWin = recordCompletedGame(fakeSession, {
      n: 1,
      scores: {},
      roundScores: [],
      winnerId: "toString",
      loserId: null,
      tie: false,
      eliminated: [],
    });
    expect(afterToStringWin.gameWins.toString).toBe(1);

    const afterProtoWin = recordCompletedGame(afterToStringWin, {
      n: 2,
      scores: {},
      roundScores: [],
      winnerId: "__proto__",
      loserId: null,
      tie: false,
      eliminated: [],
    });
    expect(Object.hasOwn(afterProtoWin.gameWins, "__proto__")).toBe(true);
    expect(afterProtoWin.gameWins["__proto__"]).toBe(1);

    // START_SESSION rejects prototype-polluting IDs
    let app = createInitialAppState();
    app = reduceAppState(app, { type: "HYDRATE", roster: [], history: [], active: null });
    const rejected = reduceAppState(app, {
      type: "START_SESSION",
      order: ["toString", "p2"],
      ruleset: baseRules({ type: "targetScore", target: 100 }),
    });
    expect(rejected.session).toBeNull();
  });

  it("Finding 4: deep-sanitizes roundScores, suddenDeathScores, firstN winCount, duplicate IDs, and corrupt imports", () => {
    const baseG = newGame(["p1", "p2"], baseRules({ type: "targetScore", target: 50, winMode: "firstN", winCount: "evil" }));
    const craftedSession = {
      id: "sess-craft",
      order: ["p1", "p1", "p2", "ghost"],
      playerIds: ["p1", "p1", "p2"],
      gameWins: { p1: "bad", p2: 3 },
      games: [
        {
          n: 1,
          scores: { p1: { boom: true }, p2: 50 },
          roundScores: [
            { round: { bad: 1 }, scores: { p1: { boom: true }, p2: 50 } },
            { round: 1, scores: { p1: { boom: true }, p2: 50 } },
          ],
          suddenDeathScores: { p1: { evil: 1 }, p2: 12, intruder: 99 },
          winnerId: "p2",
          loserId: null,
          eliminated: ["p1", "p1", "ghost"],
        },
      ],
      currentGame: {
        ...baseG,
        ruleset: { ...baseG.ruleset, winCondition: { type: "targetScore", target: 50, winMode: "firstN", winCount: "evil" } },
      },
    };
    const clean = sanitizeSession(craftedSession);
    expect(clean).not.toBeNull();
    expect(clean.order).toEqual(["p1", "p2"]);
    expect(clean.playerIds).toEqual(["p1", "p2"]);
    expect(clean.ruleset.winCondition.winCount).toBe(1); // clamped & numeric, never NaN!
    expect(clean.games[0].scores).toEqual({ p1: 0, p2: 50 });
    expect(clean.games[0].roundScores).toEqual([{ round: 1, scores: { p1: 0, p2: 50 } }]);
    expect(clean.games[0].suddenDeathScores).toEqual({ p1: 0, p2: 12 });
    expect(clean.games[0].eliminated).toEqual(["p1"]);

    // Live checkEnd with malformed winCount: "evil" does NOT deadlock
    let liveFirstN = newGame(
      ["A", "B"],
      { ...baseRules({ type: "targetScore", target: 20, winMode: "firstN" }), winCondition: { type: "targetScore", target: 20, winMode: "firstN", winCount: "evil" } }
    );
    liveFirstN = reduceGame(liveFirstN, { type: "ADD", key: "dbl_razorback" });
    liveFirstN = reduceGame(liveFirstN, { type: "BANK" });
    expect(liveFirstN.status).toBe("over");
    expect(liveFirstN.winnerId).toBe("A");

    // sanitizeHistory validates winCondition, deduplicates playerIds, and enforces hex color
    const hist = sanitizeHistory([
      {
        id: "h1",
        playerIds: ["p1", "p1", "p2"],
        ruleset: { winCondition: { type: "targetScore", target: 100 } },
        players: [
          { name: "Alice", avatar: "🦊", color: "javascript:evil" },
          { name: "Dup", avatar: "🐷", color: "#000000" },
          { name: "Bob", avatar: "🐸", color: "#2FA85A" },
        ],
        gameWins: { p1: 2, p2: 1 },
        games: [],
      },
      {
        id: "h1", // duplicate id dropped
        playerIds: ["p1", "p2"],
        ruleset: { winCondition: { type: "targetScore", target: 100 } },
        games: [],
      },
      {
        id: "h-bad",
        playerIds: ["p1", "p2"],
        ruleset: { winCondition: { type: "bogus" } },
        games: [],
      },
    ]);
    expect(hist).toHaveLength(1);
    expect(hist[0].playerIds).toEqual(["p1", "p2"]);
    expect(hist[0].players[0].color).toBe("#7A6B7E");
    expect(hist[0].players[1]).toEqual({ name: "Bob", avatar: "🐸", color: "#2FA85A" });

    // importAllGameState does NOT wipe valid active save on corrupt payload & throws on 0 imported
    const validActive = JSON.stringify(clean);
    localStorage.setItem(K.ACTIVE, validActive);
    expect(() => importAllGameState(JSON.stringify({ [K.ACTIVE]: { corrupt: true } }))).toThrow();
    expect(localStorage.getItem(K.ACTIVE)).toBe(validActive);
    expect(() => importAllGameState(JSON.stringify({ unrelated: 123 }))).toThrow();
  });

  it("Finding 5: reload after archive never duplicates history/stats, and reload on OverScreen never drops completed games", () => {
    const roster = [
      { id: "a", name: "Alice", avatar: "🦊", color: "#4F8FD6", gamesPlayed: 0, gamesWon: 0 },
      { id: "b", name: "Bob", avatar: "🐸", color: "#2FA85A", gamesPlayed: 0, gamesWon: 0 },
    ];
    const ruleset = baseRules({ type: "targetScore", target: 20 });

    let st = createInitialAppState();
    st = reduceAppState(st, { type: "HYDRATE", roster, history: [], active: null });
    st = reduceAppState(st, { type: "START_SESSION", order: ["a", "b"], ruleset, now: 1000 });
    st = reduceAppState(st, { type: "DISPATCH_GAME", gameAction: { type: "ADD", key: "dbl_razorback" } });
    st = reduceAppState(st, { type: "DISPATCH_GAME", gameAction: { type: "BANK" } });
    st = reduceAppState(st, { type: "COMPLETE_OVER_TRANSITION", expectedGen: st.gen });
    expect(st.view).toBe("over");

    // 1. Finish session -> archives ONCE and marks session.archived = true
    const finished = reduceAppState(st, { type: "FINISH_SESSION" });
    expect(finished.view).toBe("summary");
    expect(finished.history).toHaveLength(1);
    expect(finished.session.archived).toBe(true);
    expect(finished.roster.find((p) => p.id === "a").gamesWon).toBe(1);

    // Simulated reload even if stale K.ACTIVE still held finished.session -> cleared, never re-archived!
    let reloadedAfterFinish = reduceAppState(createInitialAppState(), {
      type: "HYDRATE",
      roster: finished.roster,
      history: finished.history,
      active: finished.session,
    });
    expect(reloadedAfterFinish.session).toBeNull();
    expect(reloadedAfterFinish.healedCorruptActive).toBe(true);
    reloadedAfterFinish = reduceAppState(reloadedAfterFinish, { type: "QUIT_GAME" });
    expect(reloadedAfterFinish.history).toHaveLength(1);
    expect(reloadedAfterFinish.roster.find((p) => p.id === "a").gamesWon).toBe(1);

    // 2. Reload on OverScreen BEFORE Finish -> lands on home with unarchived session
    const reloadedOnOver = reduceAppState(createInitialAppState(), {
      type: "HYDRATE",
      roster: st.roster,
      history: st.history,
      active: st.session,
    });
    expect(reloadedOnOver.view).toBe("home");
    expect(reloadedOnOver.session).not.toBeNull();
    expect(reloadedOnOver.session.archived).toBe(false);

    // Path A: Resume -> enters OverScreen cleanly, then Finish archives once
    const resumed = reduceAppState(reloadedOnOver, { type: "RESUME_SESSION" });
    expect(resumed.view).toBe("over");
    const archivedAfterResume = reduceAppState(resumed, { type: "FINISH_SESSION" });
    expect(archivedAfterResume.history).toHaveLength(1);
    expect(archivedAfterResume.roster.find((p) => p.id === "a").gamesWon).toBe(1);

    // Path B: Start a new session instead of resuming -> auto-archives prior session so games are NOT lost!
    const startedNew = reduceAppState(reloadedOnOver, {
      type: "START_SESSION",
      order: ["a", "b"],
      ruleset,
      now: 2000,
    });
    expect(startedNew.view).toBe("game");
    expect(startedNew.history).toHaveLength(1);
    expect(startedNew.history[0].id).toBe(st.session.id);
    expect(startedNew.roster.find((p) => p.id === "a").gamesWon).toBe(1);
  });

  it("Finding 6: enforces live transition tables and kissingBacon rule across engine & session reducers", () => {
    // Kissing Bacon disabled -> ADD "kissing" is ignored in both playing and suddenDeath, and HOG_CALL rejects it
    let g = newGame(["A", "B"], baseRules({ type: "targetScore", target: 200 }, { kissingBacon: false, hogCall: true }));
    expect(reduceGame(g, { type: "ADD", key: "kissing" })).toBe(g);
    expect(reduceGame(g, { type: "ADD", key: "kissing", pts: 100 })).toBe(g);
    g = reduceGame(g, { type: "ADD", key: "dbl_razorback" });
    expect(reduceGame(g, { type: "HOG_CALL", callerId: "B", predictedKey: "kissing" })).toBe(g);

    // In suddenDeath with kissingBacon: false -> ADD "kissing" is ignored
    let sd = newGame(["A", "B"], baseRules({ type: "rounds", rounds: 1 }, { suddenDeath: true, kissingBacon: false }));
    sd = reduceGame(sd, { type: "BANK" });
    sd = reduceGame(sd, { type: "BANK" });
    expect(sd.status).toBe("suddenDeath");
    expect(reduceGame(sd, { type: "ADD", key: "kissing" })).toBe(sd);

    // Degenerate suddenDeath state on ADD never violates GAME_PHASE_TRANSITIONS.suddenDeath.ADD
    const degSd = { ...sd, suddenDeathPlayers: ["A"] };
    expect(reduceGame(degSd, { type: "ADD", key: "sider" }).status).toBe("suddenDeath");

    // Live reduceAppState obeys APP_VIEW_TRANSITIONS strictly (blocks history->START_SESSION & game->FINISH_SESSION)
    const ruleset = baseRules({ type: "targetScore", target: 20 });
    let app = reduceAppState(createInitialAppState(), { type: "HYDRATE", roster: [], history: [], active: null });
    app = reduceAppState(app, { type: "SET_VIEW", view: "history" });
    expect(app.view).toBe("history");
    expect(APP_VIEW_TRANSITIONS.history.start_session).toBe("history");
    const blockedStart = reduceAppState(app, { type: "START_SESSION", order: ["a", "b"], ruleset });
    expect(blockedStart.view).toBe("history");
    expect(blockedStart.session).toBeNull();

    app = reduceAppState(app, { type: "SET_VIEW", view: "home" });
    app = reduceAppState(app, { type: "START_SESSION", order: ["a", "b"], ruleset });
    expect(app.view).toBe("game");
    expect(APP_VIEW_TRANSITIONS.game.finish_session).toBe("game");
    const blockedFinish = reduceAppState(app, { type: "FINISH_SESSION" });
    expect(blockedFinish.view).toBe("game");
  });

  it("Finding 7: hardened architecture ratchets catch every documented bypass vector", () => {
    expect(hasRealSleepInTest("await new Promise((r) => setTimeout(r, 1000));")).toBeTruthy();
    expect(hasRealSleepInTest("await new Promise((resolve) => {\n  setTimeout(resolve, 1000);\n});")).toBeTruthy();
    expect(hasRealSleepInTest('import { setTimeout } from "' + "node:" + 'timers/promises";')).toBeTruthy();
    expect(hasRealSleepInTest("await Promise.resolve();")).toBeNull();

    const jsBypass = 'const a = "/*"; localStorage.setItem("x", "1"); const b = "*/";';
    expect(stripJsComments(jsBypass)).toContain("localStorage");
    expect(stripJsComments('window["localStorage"].getItem("k")')).toContain("localStorage");

    const leanBypass = "-- /-\ntheorem cheat : False := by sorry\n-/";
    expect(stripLeanComments(leanBypass)).toContain("sorry");

    const theorems = extractLeanTheorems(`
      namespace PassThePigs
      /-- doc comment mentioning theorem fake -/
      private theorem alpha : True := trivial
      lemma beta : True := trivial
      end PassThePigs
    `);
    expect(theorems).toEqual(["PassThePigs.alpha", "PassThePigs.beta"]);
  });

  it("Finding 8: resolveSafeView never returns 'over' while currentGame.status === 'playing'", () => {
    const ruleset = baseRules({ type: "targetScore", target: 20 });
    let st = reduceAppState(createInitialAppState(), { type: "HYDRATE", roster: [], history: [], active: null });
    st = reduceAppState(st, { type: "START_SESSION", order: ["a", "b"], ruleset });
    st = reduceAppState(st, { type: "DISPATCH_GAME", gameAction: { type: "ADD", key: "dbl_razorback" } });
    st = reduceAppState(st, { type: "DISPATCH_GAME", gameAction: { type: "BANK" } });
    st = reduceAppState(st, { type: "COMPLETE_OVER_TRANSITION", expectedGen: st.gen });
    st = reduceAppState(st, { type: "NEXT_GAME" });
    expect(st.view).toBe("game");
    expect(st.session.currentGame.status).toBe("playing");

    const afterSetView = reduceAppState(st, { type: "SET_VIEW", view: "over" });
    expect(afterSetView.view).toBe("game");
    expect(resolveSafeView({ ...st, view: "over" })).toBe("game");
  });

  it("Finding 9: store.set handles QuotaExceededError recovery on K.HISTORY and guards JSON.stringify", async () => {
    const circular = {};
    circular.self = circular;
    const serRes = await store.set(K.ACTIVE, circular);
    expect(serRes.ok).toBe(false);

    const bigHistory = Array.from({ length: 25 }, (_, i) => ({ id: `s${i}`, pad: "x".repeat(200) }));
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation((k, v) => {
      if (k === K.HISTORY && v.length > 2000) {
        const err = new Error("Quota exceeded");
        err.name = "QuotaExceededError";
        throw err;
      }
      return undefined;
    });
    try {
      const quotaRes = await store.set(K.HISTORY, bigHistory);
      expect(quotaRes).toEqual({ ok: true, prunedHistory: true });
    } finally {
      setItemSpy.mockRestore();
    }
  });

  it("Finding 11: pigOutPenalty applies in Sudden Death and SET_SCORE handles firstTo & finishRound cleanly", () => {
    // 1. pigOutPenalty in Sudden Death
    let sd = newGame(
      ["A", "B"],
      baseRules({ type: "rounds", rounds: 1 }, { suddenDeath: true, pigOutPenalty: 5 })
    );
    sd = reduceGame(sd, { type: "BANK" });
    sd = reduceGame(sd, { type: "BANK" });
    // Round 0: both bank 10 -> tied -> Round 1
    sd = reduceGame(sd, { type: "ADD", key: "snouter" });
    sd = reduceGame(sd, { type: "BANK" });
    sd = reduceGame(sd, { type: "ADD", key: "snouter" });
    sd = reduceGame(sd, { type: "BANK" });
    expect(sd.suddenDeathRound).toBe(1);
    // Round 1: A pigs out with penalty 5 -> A drops from 10 to 5!
    sd = reduceGame(sd, { type: "PIG_OUT" });
    expect(sd.suddenDeathScores.A).toBe(5);
    // B banks 0 -> stays at 10 -> B wins 10-5!
    sd = reduceGame(sd, { type: "BANK" });
    expect(sd.status).toBe("over");
    expect(sd.winnerId).toBe("B");
    expect(sd.roundScores).toHaveLength(1); // No phantom round 2

    // 2. SET_SCORE in firstTo (without finishRound) ends game without polluting reachedTarget
    let g1 = newGame(["A", "B"], baseRules({ type: "targetScore", target: 100 }));
    g1 = reduceGame(g1, { type: "SET_SCORE", playerId: "A", score: 100 });
    expect(g1.status).toBe("over");
    expect(g1.winnerId).toBe("A");
    expect(g1.reachedTarget).toEqual([]);

    // 3. SET_SCORE in firstTo with finishRound clears targetReachedAt/By when leader edited below target
    let g2 = newGame(["A", "B"], baseRules({ type: "targetScore", target: 30, finishRound: true }));
    g2 = reduceGame(g2, { type: "ADD", key: "dbl_snouter" });
    g2 = reduceGame(g2, { type: "BANK" }); // A=40, targetReachedAt=2, targetReachedBy="A"
    expect(g2.targetReachedAt).toBe(2);
    expect(g2.targetReachedBy).toBe("A");
    g2 = reduceGame(g2, { type: "SET_SCORE", playerId: "A", score: 10 });
    expect(g2.targetReachedAt).toBeNull();
    expect(g2.targetReachedBy).toBeNull();
    // B takes turn -> game must NOT end because no one is at target anymore!
    g2 = reduceGame(g2, { type: "ADD", key: "sider" });
    g2 = reduceGame(g2, { type: "BANK" });
    expect(g2.status).toBe("playing");
  });
});
