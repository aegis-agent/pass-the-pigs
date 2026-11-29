/* ================================================================== *
 *  CANONICAL PASS THE PIGS SCORING MATRIX (zero I/O, single source)
 *  All single-pig poses, 6x6 pair scoring, special contact/table
 *  outcomes, and derived UI button tables live here.
 * ================================================================== */

export const PIG_POSES = Object.freeze([
  Object.freeze({ key: "side_no_dot", name: "Side (no dot)", basePts: 0, isSide: true, tilt: 90, kernPct: 34.9 }),
  Object.freeze({ key: "side_dot", name: "Side (dot)", basePts: 0, isSide: true, tilt: 90, kernPct: 30.2 }),
  Object.freeze({ key: "razorback", name: "Razorback", basePts: 5, isSide: false, tilt: 180, kernPct: 22.4 }),
  Object.freeze({ key: "trotter", name: "Trotter", basePts: 5, isSide: false, tilt: 0, kernPct: 8.8 }),
  Object.freeze({ key: "snouter", name: "Snouter", basePts: 10, isSide: false, tilt: -35, kernPct: 3.0 }),
  Object.freeze({ key: "jowler", name: "Leaning Jowler", basePts: 15, isSide: false, tilt: 55, kernPct: 0.6 }),
]);

export const PIG_POSE_KEYS = Object.freeze(PIG_POSES.map((p) => p.key));

const POSE_BY_KEY = Object.freeze(
  Object.assign(
    Object.create(null),
    Object.fromEntries(PIG_POSES.map((p) => [p.key, p]))
  )
);

/**
 * Total, symmetric scoring function for any pair of physical pig poses.
 * Returns null only if either pose key is not in PIG_POSE_KEYS.
 *
 * @param {string} poseA
 * @param {string} poseB
 * @returns {Readonly<{ outcome: "score" | "pig_out", category: "pig_out" | "sider" | "single" | "double" | "mixed", key: string, pts: number }> | null}
 */
export function scorePigPair(poseA, poseB) {
  if (typeof poseA !== "string" || typeof poseB !== "string") return null;
  const pa = Object.hasOwn(POSE_BY_KEY, poseA) ? POSE_BY_KEY[poseA] : null;
  const pb = Object.hasOwn(POSE_BY_KEY, poseB) ? POSE_BY_KEY[poseB] : null;
  if (!pa || !pb) return null;

  if (pa.isSide && pb.isSide) {
    if (pa.key === pb.key) {
      return Object.freeze({ outcome: "score", category: "sider", key: "sider", pts: 1 });
    }
    return Object.freeze({ outcome: "pig_out", category: "pig_out", key: "pig_out", pts: 0 });
  }

  if (!pa.isSide && !pb.isSide && pa.key === pb.key) {
    return Object.freeze({
      outcome: "score",
      category: "double",
      key: `dbl_${pa.key}`,
      pts: pa.basePts * 4,
    });
  }

  if (pa.isSide !== pb.isSide) {
    const nonSide = pa.isSide ? pb : pa;
    return Object.freeze({
      outcome: "score",
      category: "single",
      key: nonSide.key,
      pts: nonSide.basePts,
    });
  }

  return Object.freeze({
    outcome: "score",
    category: "mixed",
    key: "mixed",
    pts: pa.basePts + pb.basePts,
  });
}

export const SPECIAL_OUTCOMES = Object.freeze([
  Object.freeze({ key: "pig_out", name: "Pig Out", kind: "penalty" }),
  Object.freeze({ key: "oinker", name: "Oinker (Makin' Bacon)", kind: "penalty" }),
  Object.freeze({ key: "off_table", name: "Off the table", kind: "penalty" }),
  Object.freeze({ key: "piggyback", name: "Piggyback", kind: "penalty" }),
  Object.freeze({ key: "kissing", name: "Kissing Bacon", kind: "bonus", pts: 100 }),
]);

export const SPECIAL_OUTCOME_KEYS = Object.freeze(SPECIAL_OUTCOMES.map((s) => s.key));

/**
 * Pure rule evaluation for special non-pose / contact outcomes under a ruleset.
 *
 * @param {string} specialKey
 * @param {object} ruleset
 * @returns {Readonly<{ kind: "ignore" | "wipeTurn" | "wipeTotal" | "eliminate" | "score", pts: number, penalty: number }> | null}
 */
export function resolveSpecialEffect(specialKey, ruleset) {
  const R = ruleset || {};
  switch (specialKey) {
    case "pig_out": {
      if (R.pigOutPenalty === null) {
        return Object.freeze({ kind: "ignore", pts: 0, penalty: 0 });
      }
      const pen = typeof R.pigOutPenalty === "number" && Number.isFinite(R.pigOutPenalty) && R.pigOutPenalty > 0
        ? Math.floor(R.pigOutPenalty)
        : 0;
      return Object.freeze({ kind: "wipeTurn", pts: 0, penalty: pen });
    }
    case "oinker": {
      const kind = R.oinker === "wipeTurn" ? "wipeTurn" : "wipeTotal";
      return Object.freeze({ kind, pts: 0, penalty: 0 });
    }
    case "off_table": {
      if (R.offTable === "off") return Object.freeze({ kind: "ignore", pts: 0, penalty: 0 });
      const kind = R.offTable === "wipeTurn" ? "wipeTurn" : "wipeTotal";
      return Object.freeze({ kind, pts: 0, penalty: 0 });
    }
    case "piggyback": {
      if (R.piggyback === "off") return Object.freeze({ kind: "ignore", pts: 0, penalty: 0 });
      const kind = R.piggyback === "eliminate" ? "eliminate" : "wipeTotal";
      return Object.freeze({ kind, pts: 0, penalty: 0 });
    }
    case "kissing": {
      if (!R.kissingBacon) return Object.freeze({ kind: "ignore", pts: 0, penalty: 0 });
      return Object.freeze({ kind: "score", pts: 100, penalty: 0 });
    }
    default:
      return null;
  }
}

/* ---------- Derived UI & engine tables (guaranteed synced with scorePigPair) ---------- */
const NON_SIDE_POSES = PIG_POSES.filter((p) => !p.isSide);

export const SINGLES = Object.freeze([
  Object.freeze({
    key: "sider",
    name: "Sider",
    pts: scorePigPair("side_dot", "side_dot").pts,
    tilt: 90,
    glyph: "🐷",
  }),
  ...NON_SIDE_POSES.map((p) =>
    Object.freeze({
      key: p.key,
      name: p.name,
      pts: scorePigPair(p.key, "side_no_dot").pts,
      tilt: p.tilt,
      glyph: "🐷",
    })
  ),
]);

const DOUBLE_DISPLAY_NAMES = Object.freeze(
  Object.assign(Object.create(null), {
    razorback: "Double Razorback",
    trotter: "Double Trotter",
    snouter: "Double Snouter",
    jowler: "Double Jowler",
  })
);

export const DOUBLES = Object.freeze(
  NON_SIDE_POSES.map((p) => {
    const pair = scorePigPair(p.key, p.key);
    return Object.freeze({
      key: pair.key,
      name: DOUBLE_DISPLAY_NAMES[p.key],
      pts: pair.pts,
      tilt: p.tilt,
    });
  })
);

export const KISSING_BACON_PTS = 100;

export const PTS = Object.freeze(
  Object.assign(
    Object.create(null),
    Object.fromEntries(
      [...SINGLES, ...DOUBLES]
        .map((o) => [o.key, o.pts])
        .concat([["kissing", KISSING_BACON_PTS]])
    )
  )
);

export const VALID_HOG_CALL_KEYS = Object.freeze(
  new Set([...SINGLES.map((s) => s.key), ...DOUBLES.map((d) => d.key), "kissing"])
);
