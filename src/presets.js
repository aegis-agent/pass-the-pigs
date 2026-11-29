/* ---------- scoring (re-exported from canonical src/scoring.js) ---------- */
import {
  PIG_POSES,
  PIG_POSE_KEYS,
  SPECIAL_OUTCOMES,
  SPECIAL_OUTCOME_KEYS,
  SINGLES,
  DOUBLES,
  PTS,
  VALID_HOG_CALL_KEYS,
  scorePigPair,
  resolveSpecialEffect,
} from "./scoring.js";

/* ---------- rule presets ---------- */
const baseRules = (winCondition, extra = {}) => ({
  startingScore: 0, pigOutPenalty: 0, oinker: "wipeTotal", offTable: "off",
  piggyback: "eliminate", kissingBacon: false, hogCall: false, winCondition, ...extra,
});
const PRESETS = [
  { id: "classic", emoji: "🐖", name: "Classic", desc: "First to 100 — official rules",
    ruleset: baseRules({ type: "targetScore", target: 100 }) },
  { id: "speed", emoji: "⚡", name: "Speed", desc: "First to 50 — quick game",
    ruleset: baseRules({ type: "targetScore", target: 50 }) },
  { id: "marathon", emoji: "🏁", name: "Marathon", desc: "First to 150",
    ruleset: baseRules({ type: "targetScore", target: 150 }) },
  { id: "rounds", emoji: "🔁", name: "10 Rounds", desc: "Most points after 10 rounds",
    ruleset: baseRules({ type: "rounds", rounds: 10 }, { piggyback: "wipeTotal", offTable: "wipeTurn" }) },
  { id: "family", emoji: "🧸", name: "Family", desc: "First to 100 — gentle rules for kids",
    ruleset: baseRules({ type: "targetScore", target: 100 }, { piggyback: "wipeTotal", offTable: "wipeTurn" }) },
  { id: "tournament", emoji: "🎯", name: "Tournament", desc: "Land exactly on 100",
    ruleset: baseRules({ type: "targetScore", target: 100, mustHitExact: true }, { offTable: "wipeTotal" }) },
];

export {
  PIG_POSES,
  PIG_POSE_KEYS,
  SPECIAL_OUTCOMES,
  SPECIAL_OUTCOME_KEYS,
  SINGLES,
  DOUBLES,
  PTS,
  VALID_HOG_CALL_KEYS,
  scorePigPair,
  resolveSpecialEffect,
  baseRules,
  PRESETS,
};
