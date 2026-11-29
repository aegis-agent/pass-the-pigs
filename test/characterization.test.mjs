import { describe, it, expect } from "vitest";
import { SINGLES, DOUBLES, PTS, baseRules, PRESETS } from "../src/presets.js";
import {
  activeIds,
  finalizeByScore,
  checkEnd,
  endTurn,
  reduceGame,
  newGame,
  roundOf,
  modeLabel,
  captureRoundScores,
} from "../src/engine.js";
import { encodeRoster, decodeRoster } from "../src/storage.js";

describe("Characterization: presets & scoring constants", () => {
  it("pins all single-pig and double-pig scores plus kissing bacon", () => {
    expect(SINGLES.map((s) => [s.key, s.pts])).toEqual([
      ["sider", 1],
      ["razorback", 5],
      ["trotter", 5],
      ["snouter", 10],
      ["jowler", 15],
    ]);
    expect(DOUBLES.map((d) => [d.key, d.pts])).toEqual([
      ["dbl_razorback", 20],
      ["dbl_trotter", 20],
      ["dbl_snouter", 40],
      ["dbl_jowler", 60],
    ]);
    expect(PTS).toEqual({
      sider: 1,
      razorback: 5,
      trotter: 5,
      snouter: 10,
      jowler: 15,
      dbl_razorback: 20,
      dbl_trotter: 20,
      dbl_snouter: 40,
      dbl_jowler: 60,
      kissing: 100,
    });
  });

  it("pins all 6 rule presets", () => {
    expect(PRESETS.map((p) => p.id)).toEqual([
      "classic",
      "speed",
      "marathon",
      "rounds",
      "family",
      "tournament",
    ]);
    expect(PRESETS.find((p) => p.id === "classic").ruleset).toEqual(
      baseRules({ type: "targetScore", target: 100 })
    );
    expect(PRESETS.find((p) => p.id === "tournament").ruleset).toEqual(
      baseRules(
        { type: "targetScore", target: 100, mustHitExact: true },
        { offTable: "wipeTotal" }
      )
    );
  });
});

describe("Characterization: core engine mechanics", () => {
  it("supports Kissing Bacon +100", () => {
    let g = newGame(
      ["A", "B"],
      baseRules({ type: "targetScore", target: 150 }, { kissingBacon: true })
    );
    g = reduceGame(g, { type: "ADD", key: "kissing" });
    expect(g.pot).toBe(100);
    g = reduceGame(g, { type: "BANK" });
    expect(g.scores.A).toBe(100);
    expect(g.status).toBe("playing");
  });

  it("supports pigOutPenalty=null (ignore pig out, keep turn & pot)", () => {
    let g = newGame(
      ["A", "B"],
      baseRules({ type: "targetScore", target: 100 }, { pigOutPenalty: null })
    );
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "PIG_OUT" });
    expect(g.pot).toBe(10);
    expect(g.turnIndex).toBe(0);
    expect(g.turnsTaken).toBe(0);
  });

  it("supports offTable=wipeTurn preserving banked score", () => {
    let g = newGame(
      ["A", "B"],
      baseRules({ type: "targetScore", target: 100 }, { offTable: "wipeTurn" })
    );
    g = reduceGame(g, { type: "ADD", key: "dbl_snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "BANK" }); // B banks 0
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "OFF_TABLE" });
    expect(g.scores.A).toBe(40);
    expect(g.pot).toBe(0);
    expect(g.turnIndex).toBe(1);
  });

  it("supports piggyback=wipeTotal without elimination", () => {
    let g = newGame(
      ["A", "B"],
      baseRules({ type: "targetScore", target: 100 }, { piggyback: "wipeTotal" })
    );
    g = reduceGame(g, { type: "ADD", key: "dbl_snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "PIGGYBACK" });
    expect(g.scores.A).toBe(0);
    expect(g.eliminated).toEqual([]);
    expect(g.status).toBe("playing");
  });

  it("clears pendingHogCall on turn-ending actions", () => {
    let g = newGame(
      ["A", "B"],
      baseRules({ type: "targetScore", target: 200 }, { hogCall: true })
    );
    g = reduceGame(g, { type: "ADD", key: "dbl_snouter" });
    g = reduceGame(g, { type: "HOG_CALL", callerId: "B", predictedKey: "snouter" });
    expect(g.pendingHogCall).not.toBeNull();
    g = reduceGame(g, { type: "BANK" });
    expect(g.pendingHogCall).toBeNull();
  });

  it("supports sudden death playoff resolution across tied rounds", () => {
    let g = newGame(
      ["A", "B"],
      baseRules({ type: "rounds", rounds: 1 }, { suddenDeath: true, piggyback: "wipeTotal" })
    );
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "snouter" });
    g = reduceGame(g, { type: "BANK" });
    expect(g.status).toBe("suddenDeath");
    expect(g.suddenDeathPlayers).toEqual(["A", "B"]);

    // Tie round 1 in sudden death -> enters round 2
    g = reduceGame(g, { type: "ADD", key: "razorback" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "trotter" });
    g = reduceGame(g, { type: "BANK" });
    expect(g.status).toBe("suddenDeath");
    expect(g.suddenDeathRound).toBe(1);

    // Round 2: B outbanks A -> B wins
    g = reduceGame(g, { type: "ADD", key: "sider" });
    g = reduceGame(g, { type: "BANK" });
    g = reduceGame(g, { type: "ADD", key: "jowler" });
    g = reduceGame(g, { type: "BANK" });
    expect(g.status).toBe("over");
    expect(g.winnerId).toBe("B");
    expect(g.tie).toBe(false);
  });

  it("supports lastLoses winMode for 3 players", () => {
    let g = newGame(
      ["A", "B", "C"],
      baseRules({ type: "targetScore", target: 20, winMode: "lastLoses" })
    );
    g = reduceGame(g, { type: "ADD", key: "dbl_razorback" });
    g = reduceGame(g, { type: "BANK" }); // A safe
    expect(g.status).toBe("playing");
    g = reduceGame(g, { type: "ADD", key: "dbl_trotter" });
    g = reduceGame(g, { type: "BANK" }); // B safe -> C is last one left
    expect(g.status).toBe("over");
    expect(g.loserId).toBe("C");
    expect(g.winnerId).toBeNull();
    expect(g.tie).toBe(false);
  });

  it("supports firstN winMode for 3 players", () => {
    let g = newGame(
      ["A", "B", "C"],
      baseRules({ type: "targetScore", target: 20, winMode: "firstN", winCount: 2 })
    );
    g = reduceGame(g, { type: "ADD", key: "dbl_razorback" });
    g = reduceGame(g, { type: "BANK" }); // A=20
    expect(g.status).toBe("playing");
    g = reduceGame(g, { type: "ADD", key: "dbl_snouter" });
    g = reduceGame(g, { type: "BANK" }); // B=40 -> 2 reached, B highest
    expect(g.status).toBe("over");
    expect(g.winnerId).toBe("B");
    expect(g.tie).toBe(false);
  });

  it("supports finishRound on targetOrRounds", () => {
    let g = newGame(
      ["A", "B"],
      baseRules({ type: "targetOrRounds", target: 30, rounds: 5, finishRound: true })
    );
    g = reduceGame(g, { type: "ADD", key: "dbl_snouter" });
    g = reduceGame(g, { type: "BANK" }); // A reaches 40, B gets last turn
    expect(g.status).toBe("playing");
    expect(g.targetReachedAt).toBe(2);
    g = reduceGame(g, { type: "ADD", key: "dbl_jowler" });
    g = reduceGame(g, { type: "BANK" }); // B overtakes with 60
    expect(g.status).toBe("over");
    expect(g.winnerId).toBe("B");
  });

  it("formats modeLabel consistently across modes", () => {
    expect(modeLabel(baseRules({ type: "rounds", rounds: 10 }))).toBe("10 rounds · most points");
    expect(modeLabel(baseRules({ type: "targetOrRounds", target: 100, rounds: 8 }))).toBe(
      "to 100 or 8 rounds"
    );
    expect(
      modeLabel(baseRules({ type: "targetScore", target: 100, mustHitExact: true, finishRound: true }))
    ).toBe("first to 100 (exact) · finish round");
    expect(modeLabel(baseRules({ type: "targetScore", target: 50, winMode: "lastLoses" }))).toBe(
      "last to 50 loses"
    );
    expect(
      modeLabel(baseRules({ type: "targetScore", target: 50, winMode: "firstN", winCount: 2 }))
    ).toBe("first 2 to 50");
  });
});

describe("Characterization: roster share codec", () => {
  it("round-trips unicode names and avatars", () => {
    const players = [
      { id: "1", name: "Alice 🐷", avatar: "🦊", color: "#4F8FD6", gamesPlayed: 5, gamesWon: 3 },
      { id: "2", name: "José", avatar: "🐸", color: "#2FA85A", gamesPlayed: 2, gamesWon: 1 },
    ];
    const encoded = encodeRoster(players);
    const decoded = decodeRoster(encoded);
    expect(decoded).toHaveLength(2);
    expect(decoded[0]).toMatchObject({ name: "Alice 🐷", avatar: "🦊", color: "#4F8FD6", gamesPlayed: 0, gamesWon: 0 });
    expect(decoded[1]).toMatchObject({ name: "José", avatar: "🐸", color: "#2FA85A", gamesPlayed: 0, gamesWon: 0 });
  });
});
