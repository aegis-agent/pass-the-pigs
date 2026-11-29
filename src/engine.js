import {
  PTS,
  VALID_HOG_CALL_KEYS,
  scorePigPair,
  resolveSpecialEffect,
} from "./scoring.js";

/* ---------- explicit game-phase & transition contract ---------- */
export const GAME_PHASES = Object.freeze(["playing", "suddenDeath", "over"]);

export const GAME_ACTION_TYPES = Object.freeze([
  "ADD",
  "ROLL_PAIR",
  "UNDO",
  "HOG_CALL",
  "BANK",
  "MANUAL_BANK",
  "PIG_OUT",
  "OINKER",
  "OFF_TABLE",
  "PIGGYBACK",
  "SET_SCORE",
]);

/**
 * Canonical phase-transition table enforced LIVE by `reduceGame` AND exported
 * to Lean 4 for formal verification. Lists every permitted destination phase
 * for a given (phase, action).
 * Key invariants:
 * - "over" is absorbing (every action maps exclusively to ["over"]).
 * - "suddenDeath" NEVER transitions back to "playing".
 * - Both non-terminal phases can make progress toward "over".
 */
export const GAME_PHASE_TRANSITIONS = Object.freeze(
  Object.assign(Object.create(null), {
    playing: Object.freeze(
      Object.assign(Object.create(null), {
        ADD: Object.freeze(["playing"]),
        ROLL_PAIR: Object.freeze(["playing", "suddenDeath", "over"]),
        UNDO: Object.freeze(["playing"]),
        HOG_CALL: Object.freeze(["playing"]),
        BANK: Object.freeze(["playing", "suddenDeath", "over"]),
        MANUAL_BANK: Object.freeze(["playing", "suddenDeath", "over"]),
        PIG_OUT: Object.freeze(["playing", "suddenDeath", "over"]),
        OINKER: Object.freeze(["playing", "suddenDeath", "over"]),
        OFF_TABLE: Object.freeze(["playing", "suddenDeath", "over"]),
        PIGGYBACK: Object.freeze(["playing", "suddenDeath", "over"]),
        SET_SCORE: Object.freeze(["playing", "suddenDeath", "over"]),
      })
    ),
    suddenDeath: Object.freeze(
      Object.assign(Object.create(null), {
        ADD: Object.freeze(["suddenDeath"]),
        ROLL_PAIR: Object.freeze(["suddenDeath", "over"]),
        UNDO: Object.freeze(["suddenDeath"]),
        HOG_CALL: Object.freeze(["suddenDeath"]),
        BANK: Object.freeze(["suddenDeath", "over"]),
        MANUAL_BANK: Object.freeze(["suddenDeath", "over"]),
        PIG_OUT: Object.freeze(["suddenDeath", "over"]),
        OINKER: Object.freeze(["suddenDeath", "over"]),
        OFF_TABLE: Object.freeze(["suddenDeath", "over"]),
        PIGGYBACK: Object.freeze(["suddenDeath", "over"]),
        SET_SCORE: Object.freeze(["suddenDeath"]),
      })
    ),
    over: Object.freeze(
      Object.assign(Object.create(null), {
        ADD: Object.freeze(["over"]),
        ROLL_PAIR: Object.freeze(["over"]),
        UNDO: Object.freeze(["over"]),
        HOG_CALL: Object.freeze(["over"]),
        BANK: Object.freeze(["over"]),
        MANUAL_BANK: Object.freeze(["over"]),
        PIG_OUT: Object.freeze(["over"]),
        OINKER: Object.freeze(["over"]),
        OFF_TABLE: Object.freeze(["over"]),
        PIGGYBACK: Object.freeze(["over"]),
        SET_SCORE: Object.freeze(["over"]),
      })
    ),
  })
);

/* ---------- safe ID, dictionary & ruleset helpers ---------- */
export const FORBIDDEN_IDS = Object.freeze(
  new Set([
    "__proto__",
    "constructor",
    "prototype",
    "toString",
    "valueOf",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toLocaleString",
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__",
  ])
);

const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function isSafeId(id) {
  return typeof id === "string" && SAFE_ID_RE.test(id) && !FORBIDDEN_IDS.has(id);
}

const isPlainObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isNonNegFinite = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
const toNonNegInt = (v, fallback = 0) => (isNonNegFinite(v) ? Math.floor(v) : fallback);

export function readOwnNum(obj, key, fallback = 0) {
  if (!obj || typeof obj !== "object" || typeof key !== "string" || !Object.hasOwn(obj, key)) {
    return fallback;
  }
  const v = obj[key];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

export function setOwn(obj, key, value) {
  Object.defineProperty(obj, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  return obj;
}

export function sanitizeScoreMap(rawScores, allowedIds) {
  const out = {};
  for (const id of allowedIds) {
    if (!isSafeId(id)) continue;
    const raw =
      rawScores && typeof rawScores === "object" && Object.hasOwn(rawScores, id)
        ? rawScores[id]
        : 0;
    setOwn(out, id, toNonNegInt(raw, 0));
  }
  return out;
}

export function sanitizeRuleset(raw, orderLength = 2) {
  if (!isPlainObj(raw) || !isPlainObj(raw.winCondition)) return null;
  const rawWc = raw.winCondition;
  const wcType = rawWc.type;
  if (!["targetScore", "rounds", "targetOrRounds"].includes(wcType)) return null;

  const hasTarget = wcType === "targetScore" || wcType === "targetOrRounds";
  const hasRounds = wcType === "rounds" || wcType === "targetOrRounds";

  if (hasTarget && (!isNonNegFinite(rawWc.target) || rawWc.target < 1)) return null;
  if (hasRounds && (!isNonNegFinite(rawWc.rounds) || rawWc.rounds < 1)) return null;

  const winCondition = { type: wcType };
  if (hasTarget) winCondition.target = Math.floor(rawWc.target);
  if (hasRounds) winCondition.rounds = Math.floor(rawWc.rounds);
  if (rawWc.mustHitExact !== undefined) winCondition.mustHitExact = Boolean(rawWc.mustHitExact);
  if (rawWc.finishRound !== undefined) winCondition.finishRound = Boolean(rawWc.finishRound);

  if (hasTarget) {
    const rawMode = rawWc.winMode;
    if (rawMode === "lastLoses" || rawMode === "firstN" || rawMode === "firstTo") {
      winCondition.winMode = rawMode;
    }
    if (winCondition.winMode === "firstN") {
      const maxSlots = Math.max(1, (orderLength || 2) - 1);
      const rawCount = rawWc.winCount;
      const validCount =
        isNonNegFinite(rawCount) && rawCount >= 1 ? Math.floor(rawCount) : maxSlots;
      winCondition.winCount = Math.min(Math.max(1, validCount), maxSlots);
    }
  }

  return {
    startingScore: toNonNegInt(raw.startingScore, 0),
    pigOutPenalty: raw.pigOutPenalty === null ? null : toNonNegInt(raw.pigOutPenalty, 0),
    oinker: raw.oinker === "wipeTurn" ? "wipeTurn" : "wipeTotal",
    offTable: ["off", "wipeTurn", "wipeTotal"].includes(raw.offTable) ? raw.offTable : "off",
    piggyback: ["eliminate", "wipeTotal", "off"].includes(raw.piggyback)
      ? raw.piggyback
      : "eliminate",
    kissingBacon: Boolean(raw.kissingBacon),
    hogCall: Boolean(raw.hogCall),
    suddenDeath: Boolean(raw.suddenDeath),
    winCondition,
  };
}

export const activeIds = (g) => g.order.filter((id) => !g.eliminated.includes(id));

export function sanitizePlayerName(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(/[<>"'&]/g, "").trim().slice(0, 40);
}

function upsertRoundScores(roundScores, round, scores) {
  const list = Array.isArray(roundScores) ? roundScores : [];
  const snap = { round, scores: { ...scores } };
  if (list.length > 0 && list[list.length - 1].round === round) {
    return [...list.slice(0, -1), snap];
  }
  return [...list, snap];
}

function makeOverState(g, outcome) {
  const base = {
    ...g,
    status: "over",
    pot: 0,
    rolls: [],
    pendingHogCall: null,
    winnerId: null,
    loserId: null,
    tie: false,
  };
  if (outcome.kind === "winner") return { ...base, winnerId: outcome.winnerId };
  if (outcome.kind === "loser") return { ...base, loserId: outcome.loserId };
  return { ...base, tie: true };
}

export function captureRoundScores(g) {
  const n = g.order.length || 1;
  const currentRound = Math.floor(g.turnsTaken / n) + 1;
  const list = Array.isArray(g.roundScores) ? g.roundScores : [];
  return { ...g, roundScores: upsertRoundScores(list, currentRound, g.scores) };
}

export function finalizeByScore(g) {
  const act = activeIds(g);
  if (act.length === 0) {
    return makeOverState(g, { kind: "tie" });
  }
  const max = Math.max(...act.map((id) => readOwnNum(g.scores, id, 0)));
  const top = act.filter((id) => readOwnNum(g.scores, id, 0) === max);
  if (g.ruleset.suddenDeath && top.length > 1) {
    return {
      ...g,
      status: "suddenDeath",
      pot: 0,
      rolls: [],
      pendingHogCall: null,
      winnerId: null,
      loserId: null,
      tie: false,
      suddenDeathPlayers: top,
      suddenDeathRound: 0,
      suddenDeathTurn: 0,
      suddenDeathScores: sanitizeScoreMap({}, top),
    };
  }
  return makeOverState(
    g,
    top.length === 1 ? { kind: "winner", winnerId: top[0] } : { kind: "tie" }
  );
}

export function checkEnd(g) {
  const wc = g.ruleset.winCondition;
  const act = activeIds(g);
  if (g.order.length >= 2 && act.length === 1) {
    return makeOverState(g, { kind: "winner", winnerId: act[0] });
  }
  if (act.length === 0) {
    return makeOverState(g, { kind: "tie" });
  }

  const wm = wc.winMode || "firstTo";
  const reached = Array.isArray(g.reachedTarget) ? g.reachedTarget : [];
  if (wm !== "firstTo" && (wc.type === "targetScore" || wc.type === "targetOrRounds")) {
    const activeReached = act.filter((id) => reached.includes(id));
    if (wm === "lastLoses") {
      const notReached = act.filter((id) => !reached.includes(id));
      if (notReached.length === 1 && act.length > 1 && activeReached.length > 0) {
        return makeOverState(g, { kind: "loser", loserId: notReached[0] });
      }
      if (notReached.length === 0 && activeReached.length > 0) {
        return finalizeByScore(captureRoundScores(g));
      }
    }
    if (wm === "firstN") {
      const maxSlots = Math.max(1, g.order.length - 1);
      const rawNeed = isNonNegFinite(wc.winCount) && wc.winCount >= 1
        ? Math.floor(wc.winCount)
        : maxSlots;
      const need = Math.min(Math.max(1, rawNeed), maxSlots);
      if (activeReached.length >= need && activeReached.length > 0) {
        const maxScore = Math.max(...activeReached.map((id) => readOwnNum(g.scores, id, 0)));
        const topSafe = activeReached.filter((id) => readOwnNum(g.scores, id, 0) === maxScore);
        if (g.ruleset.suddenDeath && topSafe.length > 1) {
          return {
            ...g,
            status: "suddenDeath",
            pot: 0,
            rolls: [],
            pendingHogCall: null,
            winnerId: null,
            loserId: null,
            tie: false,
            reachedTarget: reached,
            suddenDeathPlayers: topSafe,
            suddenDeathRound: 0,
            suddenDeathTurn: 0,
            suddenDeathScores: sanitizeScoreMap({}, topSafe),
          };
        }
        return makeOverState(
          { ...g, reachedTarget: reached },
          topSafe.length === 1 ? { kind: "winner", winnerId: topSafe[0] } : { kind: "tie" }
        );
      }
    }
  }

  if (
    (wc.type === "rounds" || wc.type === "targetOrRounds") &&
    g.turnsTaken >= wc.rounds * g.order.length
  ) {
    return finalizeByScore(g);
  }
  if (
    (wc.type === "targetScore" || wc.type === "targetOrRounds") &&
    wc.finishRound &&
    g.targetReachedAt != null &&
    g.turnsTaken >= g.targetReachedAt
  ) {
    return finalizeByScore(g);
  }
  return g;
}

export function endTurn(g) {
  const n = g.order.length;
  let idx = g.turnIndex;
  for (let s = 1; s <= n; s++) {
    const j = (g.turnIndex + s) % n;
    if (!g.eliminated.includes(g.order[j])) {
      idx = j;
      break;
    }
  }
  const currentRound = Math.floor(g.turnsTaken / (n || 1)) + 1;
  const nextRound = Math.floor((g.turnsTaken + 1) / (n || 1)) + 1;
  let roundScores = Array.isArray(g.roundScores) ? g.roundScores : [];
  if (nextRound > currentRound || roundScores.length === 0) {
    roundScores = upsertRoundScores(roundScores, currentRound, g.scores);
  }
  return checkEnd({
    ...g,
    turnIndex: idx,
    pot: 0,
    rolls: [],
    pendingHogCall: null,
    turnsTaken: g.turnsTaken + 1,
    roundScores,
  });
}

function commitBank(g, extraAmount = 0) {
  const cur = g.order[g.turnIndex];
  const wc = g.ruleset.winCondition;
  const total = readOwnNum(g.scores, cur, 0) + g.pot + extraAmount;
  const hasTarget = wc.type === "targetScore" || wc.type === "targetOrRounds";
  if (hasTarget && wc.mustHitExact && total > wc.target) {
    return endTurn({ ...g }); // exact-mode overshoot busts turn
  }
  const scores = setOwn({ ...g.scores }, cur, total);
  const reached = hasTarget && (wc.mustHitExact ? total === wc.target : total >= wc.target);
  if (reached) {
    const wm = wc.winMode || "firstTo";
    if (wm === "firstTo") {
      if (hasTarget && wc.finishRound) {
        const after = g.turnsTaken + 1;
        const N = g.order.length || 1;
        return endTurn({
          ...g,
          scores,
          targetReachedAt: g.targetReachedAt ?? Math.ceil(after / N) * N,
          targetReachedBy: g.targetReachedBy ?? cur,
        });
      }
      return captureRoundScores(
        makeOverState({ ...g, scores }, { kind: "winner", winnerId: cur })
      );
    }
    const prevReached = Array.isArray(g.reachedTarget) ? g.reachedTarget : [];
    const reachedTarget = prevReached.includes(cur) ? prevReached : [...prevReached, cur];
    const act = activeIds(g);
    if (act.every((id) => reachedTarget.includes(id))) {
      return finalizeByScore(captureRoundScores({ ...g, scores, reachedTarget }));
    }
    return endTurn({ ...g, scores, reachedTarget });
  }
  return endTurn({ ...g, scores });
}

function resolveAddPoints(action, ruleset) {
  if (action.key === "kissing") {
    const eff = resolveSpecialEffect("kissing", ruleset);
    if (!eff || eff.kind === "ignore") return null;
    return eff.pts;
  }
  const rawPts =
    action.pts !== undefined
      ? action.pts
      : typeof action.key === "string" && Object.hasOwn(PTS, action.key)
        ? PTS[action.key]
        : undefined;
  if (!isNonNegFinite(rawPts)) return null;
  return Math.floor(rawPts);
}

function resolveSuddenDeathRoundEnd(g, players, sdScores, eliminated) {
  if (players.length === 0) {
    return makeOverState(
      { ...g, eliminated, suddenDeathPlayers: [], suddenDeathScores: sdScores, suddenDeathTurn: 0 },
      { kind: "tie" }
    );
  }
  if (players.length === 1) {
    return makeOverState(
      { ...g, eliminated, suddenDeathPlayers: players, suddenDeathScores: sdScores, suddenDeathTurn: 0 },
      { kind: "winner", winnerId: players[0] }
    );
  }
  const maxScore = Math.max(...players.map((id) => readOwnNum(sdScores, id, 0)));
  const topSd = players.filter((id) => readOwnNum(sdScores, id, 0) === maxScore);
  if (topSd.length === 1) {
    return makeOverState(
      { ...g, eliminated, suddenDeathPlayers: players, suddenDeathScores: sdScores, suddenDeathTurn: 0 },
      { kind: "winner", winnerId: topSd[0] }
    );
  }
  return {
    ...g,
    pot: 0,
    rolls: [],
    pendingHogCall: null,
    eliminated,
    suddenDeathPlayers: players,
    suddenDeathTurn: 0,
    suddenDeathScores: sdScores,
    suddenDeathRound: (g.suddenDeathRound || 0) + 1,
  };
}

function advanceSuddenDeathTurn(g, bankPoints, { wipePlayerTotal = false, penalty = 0 } = {}) {
  const sdPlayers = Array.isArray(g.suddenDeathPlayers) ? g.suddenDeathPlayers : [];
  if (sdPlayers.length === 0) return makeOverState(g, { kind: "tie" });
  if (sdPlayers.length === 1) return makeOverState(g, { kind: "winner", winnerId: sdPlayers[0] });

  const posInRound = g.suddenDeathTurn % sdPlayers.length;
  const curSd = sdPlayers[posInRound];
  const prevScore = readOwnNum(g.suddenDeathScores, curSd, 0);
  const nextScore = wipePlayerTotal
    ? 0
    : penalty > 0
      ? Math.max(0, prevScore - penalty)
      : prevScore + bankPoints;
  const sdScores = setOwn({ ...(g.suddenDeathScores || {}) }, curSd, nextScore);
  const nextPos = posInRound + 1;

  if (nextPos >= sdPlayers.length) {
    return resolveSuddenDeathRoundEnd(g, sdPlayers, sdScores, g.eliminated);
  }
  return {
    ...g,
    pot: 0,
    rolls: [],
    pendingHogCall: null,
    suddenDeathTurn: nextPos,
    suddenDeathScores: sdScores,
  };
}

function reduceSuddenDeath(g, a) {
  const R = g.ruleset;
  const sdPlayers = Array.isArray(g.suddenDeathPlayers) ? g.suddenDeathPlayers : [];

  switch (a.type) {
    case "ADD": {
      if (sdPlayers.length < 2) return g;
      const pts = resolveAddPoints(a, R);
      if (pts === null) return g;
      return { ...g, pot: g.pot + pts, rolls: [...g.rolls, { key: a.key, pts }] };
    }
    case "ROLL_PAIR": {
      const res = scorePigPair(a.pigA, a.pigB);
      if (!res) return g;
      if (res.outcome === "pig_out") return reduceSuddenDeath(g, { type: "PIG_OUT" });
      return reduceSuddenDeath(g, { type: "ADD", key: res.key, pts: res.pts });
    }
    case "UNDO": {
      if (!g.rolls.length) return g;
      const last = g.rolls[g.rolls.length - 1];
      return { ...g, pot: Math.max(0, g.pot - last.pts), rolls: g.rolls.slice(0, -1) };
    }
    case "BANK":
      return advanceSuddenDeathTurn(g, g.pot);
    case "MANUAL_BANK": {
      const amount = toNonNegInt(a.amount, 0);
      return advanceSuddenDeathTurn(g, g.pot + amount);
    }
    case "PIG_OUT": {
      const eff = resolveSpecialEffect("pig_out", R);
      if (!eff || eff.kind === "ignore") return g;
      return advanceSuddenDeathTurn(g, 0, { penalty: eff.penalty });
    }
    case "OINKER": {
      const eff = resolveSpecialEffect("oinker", R);
      return advanceSuddenDeathTurn(g, 0, { wipePlayerTotal: eff?.kind === "wipeTotal" });
    }
    case "OFF_TABLE": {
      const eff = resolveSpecialEffect("off_table", R);
      if (!eff || eff.kind === "ignore") return g;
      return advanceSuddenDeathTurn(g, 0, { wipePlayerTotal: eff.kind === "wipeTotal" });
    }
    case "PIGGYBACK": {
      const eff = resolveSpecialEffect("piggyback", R);
      if (!eff || eff.kind === "ignore") return g;
      if (sdPlayers.length === 0) return makeOverState(g, { kind: "tie" });
      if (sdPlayers.length === 1) return makeOverState(g, { kind: "winner", winnerId: sdPlayers[0] });
      if (eff.kind === "eliminate") {
        const posInRound = g.suddenDeathTurn % sdPlayers.length;
        const curSd = sdPlayers[posInRound];
        const remaining = sdPlayers.filter((id) => id !== curSd);
        const eliminated = g.eliminated.includes(curSd) ? g.eliminated : [...g.eliminated, curSd];
        const sdScores = { ...(g.suddenDeathScores || {}) };
        if (remaining.length <= 1 || posInRound >= remaining.length) {
          return resolveSuddenDeathRoundEnd(g, remaining, sdScores, eliminated);
        }
        return {
          ...g,
          pot: 0,
          rolls: [],
          pendingHogCall: null,
          eliminated,
          suddenDeathPlayers: remaining,
          suddenDeathTurn: posInRound,
          suddenDeathScores: sdScores,
        };
      }
      return advanceSuddenDeathTurn(g, 0, { wipePlayerTotal: true });
    }
    case "HOG_CALL":
    case "SET_SCORE":
    default:
      return g;
  }
}

function reducePlaying(g, a) {
  const cur = g.order[g.turnIndex];
  const wc = g.ruleset.winCondition;
  const R = g.ruleset;

  switch (a.type) {
    case "ADD": {
      const pts = resolveAddPoints(a, R);
      if (pts === null) return g;
      let next = { ...g, pot: g.pot + pts, rolls: [...g.rolls, { key: a.key, pts }] };
      if (g.pendingHogCall) {
        const { callerId, predictedKey } = g.pendingHogCall;
        if (g.order.includes(callerId) && callerId !== cur) {
          const correct = predictedKey === a.key;
          const raw = pts * 2;
          const scores = { ...next.scores };
          if (correct) {
            setOwn(scores, callerId, readOwnNum(scores, callerId, 0) + raw);
            setOwn(scores, cur, Math.max(0, readOwnNum(scores, cur, 0) - raw));
          } else {
            setOwn(scores, cur, readOwnNum(scores, cur, 0) + raw);
            setOwn(scores, callerId, Math.max(0, readOwnNum(scores, callerId, 0) - raw));
          }
          next = { ...next, scores, pendingHogCall: null };
        } else {
          next = { ...next, pendingHogCall: null };
        }
      }
      return next;
    }
    case "ROLL_PAIR": {
      const res = scorePigPair(a.pigA, a.pigB);
      if (!res) return g;
      if (res.outcome === "pig_out") return reducePlaying(g, { type: "PIG_OUT" });
      return reducePlaying(g, { type: "ADD", key: res.key, pts: res.pts });
    }
    case "UNDO": {
      if (!g.rolls.length) return g;
      const last = g.rolls[g.rolls.length - 1];
      return { ...g, pot: Math.max(0, g.pot - last.pts), rolls: g.rolls.slice(0, -1) };
    }
    case "PIG_OUT": {
      const eff = resolveSpecialEffect("pig_out", R);
      if (!eff || eff.kind === "ignore") return g;
      const scores = eff.penalty
        ? setOwn({ ...g.scores }, cur, Math.max(0, readOwnNum(g.scores, cur, 0) - eff.penalty))
        : g.scores;
      return endTurn({ ...g, scores });
    }
    case "OINKER": {
      const eff = resolveSpecialEffect("oinker", R);
      return endTurn(
        eff?.kind === "wipeTurn" ? { ...g } : { ...g, scores: setOwn({ ...g.scores }, cur, 0) }
      );
    }
    case "OFF_TABLE": {
      const eff = resolveSpecialEffect("off_table", R);
      if (!eff || eff.kind === "ignore") return g;
      return endTurn(
        eff.kind === "wipeTurn" ? { ...g } : { ...g, scores: setOwn({ ...g.scores }, cur, 0) }
      );
    }
    case "HOG_CALL": {
      if (!R.hogCall || g.pot < 20) return g;
      const callerId = a.callerId;
      if (
        !g.order.includes(callerId) ||
        callerId === cur ||
        g.pendingHogCall ||
        g.eliminated.includes(callerId)
      ) {
        return g;
      }
      if (!VALID_HOG_CALL_KEYS.has(a.predictedKey)) return g;
      if (
        a.predictedKey === "kissing" &&
        resolveSpecialEffect("kissing", R)?.kind !== "score"
      ) {
        return g;
      }
      return { ...g, pendingHogCall: { callerId, predictedKey: a.predictedKey } };
    }
    case "PIGGYBACK": {
      const eff = resolveSpecialEffect("piggyback", R);
      if (!eff || eff.kind === "ignore") return g;
      if (eff.kind === "eliminate") {
        const eliminated = g.eliminated.includes(cur) ? g.eliminated : [...g.eliminated, cur];
        return endTurn({ ...g, eliminated });
      }
      return endTurn({ ...g, scores: setOwn({ ...g.scores }, cur, 0) });
    }
    case "BANK":
      return commitBank(g, 0);
    case "MANUAL_BANK": {
      const amount = toNonNegInt(a.amount, 0);
      return commitBank(g, amount);
    }
    case "SET_SCORE": {
      if (!g.order.includes(a.playerId) || !isNonNegFinite(a.score)) return g;
      const score = Math.floor(a.score);
      const newScores = setOwn({ ...g.scores }, a.playerId, score);
      const hasTarget = wc.type === "targetScore" || wc.type === "targetOrRounds";
      const wm = wc.winMode || "firstTo";

      if (hasTarget && wm === "firstTo") {
        const meetsTarget = wc.mustHitExact ? score === wc.target : score >= wc.target;
        if (!wc.finishRound) {
          if (meetsTarget && !g.eliminated.includes(a.playerId)) {
            return captureRoundScores(
              makeOverState({ ...g, scores: newScores }, { kind: "winner", winnerId: a.playerId })
            );
          }
          return checkEnd({ ...g, scores: newScores });
        }
        const act = activeIds(g);
        const qualifiers = act.filter((id) => {
          const s = readOwnNum(newScores, id, 0);
          return wc.mustHitExact ? s === wc.target : s >= wc.target;
        });
        let targetReachedAt = g.targetReachedAt;
        let targetReachedBy = g.targetReachedBy;
        if (qualifiers.length === 0) {
          targetReachedAt = null;
          targetReachedBy = null;
        } else if (targetReachedAt == null) {
          const N = g.order.length || 1;
          targetReachedAt = Math.ceil((g.turnsTaken + 1) / N) * N;
          targetReachedBy = qualifiers.includes(a.playerId) ? a.playerId : qualifiers[0];
        } else if (targetReachedBy && !qualifiers.includes(targetReachedBy)) {
          targetReachedBy = qualifiers[0];
        }
        return checkEnd({ ...g, scores: newScores, targetReachedAt, targetReachedBy });
      }

      let reachedTarget = Array.isArray(g.reachedTarget) ? [...g.reachedTarget] : [];
      if (hasTarget) {
        const meetsTarget = wc.mustHitExact ? score === wc.target : score >= wc.target;
        if (meetsTarget && !reachedTarget.includes(a.playerId)) {
          reachedTarget.push(a.playerId);
        } else if (!meetsTarget && reachedTarget.includes(a.playerId)) {
          reachedTarget = reachedTarget.filter((id) => id !== a.playerId);
        }
      }
      return checkEnd({ ...g, scores: newScores, reachedTarget });
    }
    default:
      return g;
  }
}

export function reduceGame(g, a) {
  if (!g || !a || typeof a.type !== "string") return g;
  if (!Object.hasOwn(GAME_PHASE_TRANSITIONS, g.status)) return g;
  const phaseTransitions = GAME_PHASE_TRANSITIONS[g.status];
  if (!Object.hasOwn(phaseTransitions, a.type)) return g;
  const allowedTargets = phaseTransitions[a.type];
  if (g.status === "over" && allowedTargets.length === 1 && allowedTargets[0] === "over") {
    return g;
  }

  const next = g.status === "suddenDeath" ? reduceSuddenDeath(g, a) : reducePlaying(g, a);
  if (next === g) return g;
  if (!allowedTargets.includes(next.status)) {
    return g;
  }
  return next;
}

export function newGame(order, ruleset, n = 1) {
  const startScore = toNonNegInt(ruleset?.startingScore, 0);
  const scores = {};
  for (const id of order) {
    setOwn(scores, id, startScore);
  }
  return {
    n,
    ruleset,
    order: [...order],
    scores,
    eliminated: [],
    turnIndex: 0,
    pot: 0,
    rolls: [],
    turnsTaken: 0,
    targetReachedAt: null,
    targetReachedBy: null,
    pendingHogCall: null,
    reachedTarget: [],
    roundScores: [],
    status: "playing",
    winnerId: null,
    loserId: null,
    tie: false,
  };
}

/**
 * Validates and normalizes an untrusted (e.g. localStorage-hydrated) game state.
 * Returns null if the object is unrecoverably malformed so callers never crash.
 */
export function normalizeGameState(raw) {
  if (!isPlainObj(raw)) return null;
  if (!Array.isArray(raw.order) || raw.order.length < 2) return null;
  if (!raw.order.every((id) => isSafeId(id))) return null;
  const order = [...new Set(raw.order)];
  if (order.length < 2) return null;

  const rs = sanitizeRuleset(raw.ruleset, order.length);
  if (!rs) return null;

  if (!GAME_PHASES.includes(raw.status)) return null;
  if (!isPlainObj(raw.scores)) return null;

  const scores = sanitizeScoreMap(raw.scores, order);
  const eliminated = Array.isArray(raw.eliminated)
    ? [...new Set(raw.eliminated.filter((id) => order.includes(id)))]
    : [];
  const act = order.filter((id) => !eliminated.includes(id));

  let turnIndex =
    Number.isInteger(raw.turnIndex) && raw.turnIndex >= 0 && raw.turnIndex < order.length
      ? raw.turnIndex
      : 0;
  if (act.length > 0 && eliminated.includes(order[turnIndex])) {
    turnIndex = order.indexOf(act[0]);
  }

  const rolls = Array.isArray(raw.rolls)
    ? raw.rolls
        .filter((r) => isPlainObj(r) && typeof r.key === "string" && isNonNegFinite(r.pts))
        .map((r) => ({ key: r.key, pts: Math.floor(r.pts) }))
    : [];
  const pot = raw.status === "over" ? 0 : toNonNegInt(raw.pot, 0);
  const turnsTaken = toNonNegInt(raw.turnsTaken, 0);
  const reachedTarget = Array.isArray(raw.reachedTarget)
    ? [...new Set(raw.reachedTarget.filter((id) => order.includes(id)))]
    : [];
  const roundScores = Array.isArray(raw.roundScores)
    ? raw.roundScores
        .filter((e) => isPlainObj(e) && isNonNegFinite(e.round) && isPlainObj(e.scores))
        .map((e) => ({
          round: Math.max(1, Math.floor(e.round)),
          scores: sanitizeScoreMap(e.scores, order),
        }))
    : [];

  let pendingHogCall = null;
  if (
    raw.status === "playing" &&
    isPlainObj(raw.pendingHogCall) &&
    order.includes(raw.pendingHogCall.callerId) &&
    raw.pendingHogCall.callerId !== order[turnIndex] &&
    !eliminated.includes(raw.pendingHogCall.callerId) &&
    VALID_HOG_CALL_KEYS.has(raw.pendingHogCall.predictedKey) &&
    (raw.pendingHogCall.predictedKey !== "kissing" ||
      resolveSpecialEffect("kissing", rs)?.kind === "score")
  ) {
    pendingHogCall = {
      callerId: raw.pendingHogCall.callerId,
      predictedKey: raw.pendingHogCall.predictedKey,
    };
  }

  const normalized = {
    n: Math.max(1, toNonNegInt(raw.n, 1)),
    ruleset: rs,
    order,
    scores,
    eliminated,
    turnIndex,
    pot,
    rolls: raw.status === "over" ? [] : rolls,
    turnsTaken,
    targetReachedAt: isNonNegFinite(raw.targetReachedAt) ? Math.floor(raw.targetReachedAt) : null,
    targetReachedBy:
      typeof raw.targetReachedBy === "string" && order.includes(raw.targetReachedBy)
        ? raw.targetReachedBy
        : null,
    pendingHogCall,
    reachedTarget,
    roundScores,
    status: raw.status,
    winnerId: null,
    loserId: null,
    tie: false,
  };

  if (raw.status === "suddenDeath") {
    const sdPlayers = Array.isArray(raw.suddenDeathPlayers)
      ? [...new Set(raw.suddenDeathPlayers.filter((id) => order.includes(id) && !eliminated.includes(id)))]
      : [];
    if (sdPlayers.length < 2) return null;
    normalized.suddenDeathPlayers = sdPlayers;
    normalized.suddenDeathRound = toNonNegInt(raw.suddenDeathRound, 0);
    normalized.suddenDeathTurn = toNonNegInt(raw.suddenDeathTurn, 0) % sdPlayers.length;
    normalized.suddenDeathScores = sanitizeScoreMap(raw.suddenDeathScores, sdPlayers);
  } else if (raw.status === "over") {
    const hasWinner = typeof raw.winnerId === "string" && order.includes(raw.winnerId);
    const hasLoser = typeof raw.loserId === "string" && order.includes(raw.loserId);
    if (raw.tie) {
      normalized.tie = true;
    } else if (hasWinner) {
      normalized.winnerId = raw.winnerId;
    } else if (hasLoser) {
      normalized.loserId = raw.loserId;
    } else {
      normalized.tie = true;
    }
    if (isPlainObj(raw.suddenDeathScores)) {
      const sdIds = order.filter((id) => Object.hasOwn(raw.suddenDeathScores, id));
      if (sdIds.length > 0) {
        normalized.suddenDeathScores = sanitizeScoreMap(raw.suddenDeathScores, sdIds);
      }
    }
  }

  return normalized;
}

export const uid = () => {
  let id = Math.random().toString(36).slice(2, 9);
  while (!isSafeId(id)) {
    id = "p" + Math.random().toString(36).slice(2, 8);
  }
  return id;
};

export const roundOf = (g) => Math.floor(g.turnsTaken / (g.order.length || 1)) + 1;

export function modeLabel(rs) {
  const wc = rs.winCondition;
  const wm = wc.winMode || "firstTo";
  if (wc.type === "rounds") return `${wc.rounds} rounds · most points`;
  if (wc.type === "targetOrRounds") return `to ${wc.target} or ${wc.rounds} rounds`;
  if (wm === "lastLoses") return `last to ${wc.target} loses${wc.mustHitExact ? " (exact)" : ""}`;
  if (wm === "firstN") {
    const n = wc.winCount ?? (rs.order ? rs.order.length - 1 : 1);
    return `first ${n} to ${wc.target}${wc.mustHitExact ? " (exact)" : ""}`;
  }
  return `first to ${wc.target}${wc.mustHitExact ? " (exact)" : ""}${wc.finishRound ? " · finish round" : ""}`;
}
