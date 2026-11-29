import { describe, it, expect, beforeEach } from "vitest";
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
  createInitialAppState,
  reduceAppState,
  resolveSafeView,
} from "../src/session.js";
import {
  K,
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
          expectedCompletedInSession = 0;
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
        } else if (r < 0.50) {
          // Chaos: fire over timer with current, stale, or future gen
          const genCandidate = pick(rng, [...seenGens, state.gen, state.gen + 1, 0]);
          state = reduceAppState(state, { type: "COMPLETE_OVER_TRANSITION", expectedGen: genCandidate });
        } else if (r < 0.60) {
          const genCandidate = pick(rng, [...seenGens, state.gen, state.gen + 1]);
          state = reduceAppState(state, { type: "TRIGGER_INSTALL_PROMPT", expectedGen: genCandidate });
        } else if (r < 0.70) {
          state = reduceAppState(state, { type: "NEXT_GAME" });
        } else if (r < 0.80) {
          state = reduceAppState(state, { type: "FINISH_SESSION" });
        } else if (r < 0.88) {
          state = reduceAppState(state, { type: "QUIT_GAME" });
          expectedCompletedInSession = 0;
        } else if (r < 0.94) {
          state = reduceAppState(state, { type: "RESUME_SESSION" });
        } else {
          state = reduceAppState(state, { type: "SET_VIEW", view: pick(rng, ["home", "setup", "game", "over", "summary", "bogus"]) });
        }

        seenGens.add(state.gen);
        assertTrue(state.gen >= lastGen, `gen regressed: ${state.gen} < ${lastGen}`);
        lastGen = state.gen;

        // No-user-stuck view safety invariant
        const safe = resolveSafeView(state);
        if (safe === "game") assertTrue(Boolean(state.session?.currentGame), "game view without currentGame");
        if (safe === "over") {
          assertTrue(state.session?.currentGame?.status === "over", "over view while game not over");
          assertTrue(state.session?.games.length >= 1, "over view without games");
        }
        if (safe === "summary") assertTrue(Boolean(state.session), "summary view without session");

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
