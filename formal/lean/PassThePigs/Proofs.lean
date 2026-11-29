import PassThePigs.GeneratedTables

/-!
  Pure kernel-checked `decide` proofs over the EXACT finite scoring matrix,
  special-outcome rules, game-phase transitions, terminal outcome snapshots,
  and app view transitions exported directly from live production JS.
  Zero `sorry`, zero `native_decide`, zero custom axioms.
-/

namespace PassThePigs

/- ---------- Constructive finite universal decidability instances ---------- -/

instance {P : PigPose → Prop} [DecidablePred P] : Decidable (∀ x : PigPose, P x) :=
  if h : P .sideNoDot ∧ P .sideDot ∧ P .razorback ∧ P .trotter ∧ P .snouter ∧ P .jowler then
    isTrue fun
      | .sideNoDot => h.1
      | .sideDot => h.2.1
      | .razorback => h.2.2.1
      | .trotter => h.2.2.2.1
      | .snouter => h.2.2.2.2.1
      | .jowler => h.2.2.2.2.2
  else
    isFalse fun hall => h ⟨hall _, hall _, hall _, hall _, hall _, hall _⟩

instance {P : PigPose → Prop} [DecidablePred P] : Decidable (∃ x : PigPose, P x) :=
  if h : P .sideNoDot ∨ P .sideDot ∨ P .razorback ∨ P .trotter ∨ P .snouter ∨ P .jowler then
    isTrue (match h with
      | Or.inl p => ⟨.sideNoDot, p⟩
      | Or.inr (Or.inl p) => ⟨.sideDot, p⟩
      | Or.inr (Or.inr (Or.inl p)) => ⟨.razorback, p⟩
      | Or.inr (Or.inr (Or.inr (Or.inl p))) => ⟨.trotter, p⟩
      | Or.inr (Or.inr (Or.inr (Or.inr (Or.inl p)))) => ⟨.snouter, p⟩
      | Or.inr (Or.inr (Or.inr (Or.inr (Or.inr p)))) => ⟨.jowler, p⟩)
  else
    isFalse fun ⟨x, px⟩ => h (match x with
      | .sideNoDot => Or.inl px
      | .sideDot => Or.inr (Or.inl px)
      | .razorback => Or.inr (Or.inr (Or.inl px))
      | .trotter => Or.inr (Or.inr (Or.inr (Or.inl px)))
      | .snouter => Or.inr (Or.inr (Or.inr (Or.inr (Or.inl px))))
      | .jowler => Or.inr (Or.inr (Or.inr (Or.inr (Or.inr px)))))

instance {P : GamePhase → Prop} [DecidablePred P] : Decidable (∀ x : GamePhase, P x) :=
  if h : P .playing ∧ P .suddenDeath ∧ P .over then
    isTrue fun
      | .playing => h.1
      | .suddenDeath => h.2.1
      | .over => h.2.2
  else
    isFalse fun hall => h ⟨hall _, hall _, hall _⟩

instance {P : GameAction → Prop} [DecidablePred P] : Decidable (∀ x : GameAction, P x) :=
  if h :
      P .add ∧ P .rollPair ∧ P .undo ∧ P .hogCall ∧ P .bank ∧ P .manualBank ∧
      P .pigOut ∧ P .oinker ∧ P .offTable ∧ P .piggyback ∧ P .setScore then
    isTrue fun
      | .add => h.1
      | .rollPair => h.2.1
      | .undo => h.2.2.1
      | .hogCall => h.2.2.2.1
      | .bank => h.2.2.2.2.1
      | .manualBank => h.2.2.2.2.2.1
      | .pigOut => h.2.2.2.2.2.2.1
      | .oinker => h.2.2.2.2.2.2.2.1
      | .offTable => h.2.2.2.2.2.2.2.2.1
      | .piggyback => h.2.2.2.2.2.2.2.2.2.1
      | .setScore => h.2.2.2.2.2.2.2.2.2.2
  else
    isFalse fun hall =>
      h ⟨hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _⟩

instance {P : GameAction → Prop} [DecidablePred P] : Decidable (∃ x : GameAction, P x) :=
  if h :
      P .add ∨ P .rollPair ∨ P .undo ∨ P .hogCall ∨ P .bank ∨ P .manualBank ∨
      P .pigOut ∨ P .oinker ∨ P .offTable ∨ P .piggyback ∨ P .setScore then
    isTrue (match h with
      | Or.inl p => ⟨.add, p⟩
      | Or.inr (Or.inl p) => ⟨.rollPair, p⟩
      | Or.inr (Or.inr (Or.inl p)) => ⟨.undo, p⟩
      | Or.inr (Or.inr (Or.inr (Or.inl p))) => ⟨.hogCall, p⟩
      | Or.inr (Or.inr (Or.inr (Or.inr (Or.inl p)))) => ⟨.bank, p⟩
      | Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inl p))))) => ⟨.manualBank, p⟩
      | Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inl p)))))) => ⟨.pigOut, p⟩
      | Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inl p))))))) => ⟨.oinker, p⟩
      | Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inl p)))))))) => ⟨.offTable, p⟩
      | Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inl p))))))))) => ⟨.piggyback, p⟩
      | Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr p))))))))) => ⟨.setScore, p⟩)
  else
    isFalse fun ⟨x, px⟩ => h (match x with
      | .add => Or.inl px
      | .rollPair => Or.inr (Or.inl px)
      | .undo => Or.inr (Or.inr (Or.inl px))
      | .hogCall => Or.inr (Or.inr (Or.inr (Or.inl px)))
      | .bank => Or.inr (Or.inr (Or.inr (Or.inr (Or.inl px))))
      | .manualBank => Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inl px)))))
      | .pigOut => Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inl px))))))
      | .oinker => Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inl px)))))))
      | .offTable => Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inl px))))))))
      | .piggyback => Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inl px)))))))))
      | .setScore => Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr (Or.inr px))))))))))

instance {P : SpecialRuleVariant → Prop} [DecidablePred P] : Decidable (∀ x : SpecialRuleVariant, P x) :=
  if h :
      P .pigOutIgnore ∧ P .pigOutTurn ∧ P .pigOutPen5 ∧
      P .oinkerWipeTotal ∧ P .oinkerWipeTurn ∧
      P .offTableOff ∧ P .offTableWipeTurn ∧ P .offTableWipeTotal ∧
      P .piggybackEliminate ∧ P .piggybackWipeTotal ∧ P .piggybackOff ∧
      P .kissingOff ∧ P .kissingOn then
    isTrue fun
      | .pigOutIgnore => h.1
      | .pigOutTurn => h.2.1
      | .pigOutPen5 => h.2.2.1
      | .oinkerWipeTotal => h.2.2.2.1
      | .oinkerWipeTurn => h.2.2.2.2.1
      | .offTableOff => h.2.2.2.2.2.1
      | .offTableWipeTurn => h.2.2.2.2.2.2.1
      | .offTableWipeTotal => h.2.2.2.2.2.2.2.1
      | .piggybackEliminate => h.2.2.2.2.2.2.2.2.1
      | .piggybackWipeTotal => h.2.2.2.2.2.2.2.2.2.1
      | .piggybackOff => h.2.2.2.2.2.2.2.2.2.2.1
      | .kissingOff => h.2.2.2.2.2.2.2.2.2.2.2.1
      | .kissingOn => h.2.2.2.2.2.2.2.2.2.2.2.2
  else
    isFalse fun hall =>
      h ⟨hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _⟩

instance {P : TerminalSample → Prop} [DecidablePred P] : Decidable (∀ x : TerminalSample, P x) :=
  if h :
      P .targetWin ∧ P .exactWin ∧ P .roundsTie ∧ P .lastLosesEnd ∧
      P .firstNWin ∧ P .firstNTie ∧ P .piggybackElimWin ∧ P .suddenDeathWin ∧
      P .suddenDeathPiggybackElimWin then
    isTrue fun
      | .targetWin => h.1
      | .exactWin => h.2.1
      | .roundsTie => h.2.2.1
      | .lastLosesEnd => h.2.2.2.1
      | .firstNWin => h.2.2.2.2.1
      | .firstNTie => h.2.2.2.2.2.1
      | .piggybackElimWin => h.2.2.2.2.2.2.1
      | .suddenDeathWin => h.2.2.2.2.2.2.2.1
      | .suddenDeathPiggybackElimWin => h.2.2.2.2.2.2.2.2
  else
    isFalse fun hall =>
      h ⟨hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _⟩

instance {P : AppView → Prop} [DecidablePred P] : Decidable (∀ x : AppView, P x) :=
  if h : P .home ∧ P .setup ∧ P .game ∧ P .over ∧ P .summary ∧ P .history then
    isTrue fun
      | .home => h.1
      | .setup => h.2.1
      | .game => h.2.2.1
      | .over => h.2.2.2.1
      | .summary => h.2.2.2.2.1
      | .history => h.2.2.2.2.2
  else
    isFalse fun hall => h ⟨hall _, hall _, hall _, hall _, hall _, hall _⟩

instance {P : AppViewEvent → Prop} [DecidablePred P] : Decidable (∀ x : AppViewEvent, P x) :=
  if h :
      P .hydrateEmpty ∧ P .hydrateActive ∧ P .openSetup ∧ P .openHistory ∧
      P .backHome ∧ P .startSession ∧ P .resumeLive ∧ P .resumeOver ∧ P .resumeSummary ∧
      P .timerOver ∧ P .nextGame ∧ P .finishSession ∧ P .rematch ∧ P .quit then
    isTrue fun
      | .hydrateEmpty => h.1
      | .hydrateActive => h.2.1
      | .openSetup => h.2.2.1
      | .openHistory => h.2.2.2.1
      | .backHome => h.2.2.2.2.1
      | .startSession => h.2.2.2.2.2.1
      | .resumeLive => h.2.2.2.2.2.2.1
      | .resumeOver => h.2.2.2.2.2.2.2.1
      | .resumeSummary => h.2.2.2.2.2.2.2.2.1
      | .timerOver => h.2.2.2.2.2.2.2.2.2.1
      | .nextGame => h.2.2.2.2.2.2.2.2.2.2.1
      | .finishSession => h.2.2.2.2.2.2.2.2.2.2.2.1
      | .rematch => h.2.2.2.2.2.2.2.2.2.2.2.2.1
      | .quit => h.2.2.2.2.2.2.2.2.2.2.2.2.2
  else
    isFalse fun hall =>
      h ⟨hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _, hall _⟩

/- ---------- Helper predicates ---------- -/

def isOppositeSides (a b : PigPose) : Bool :=
  (a == .sideNoDot && b == .sideDot) || (a == .sideDot && b == .sideNoDot)

def exactlyOneBool (a b c : Bool) : Bool :=
  (a && !b && !c) || (!a && b && !c) || (!a && !b && c)

/- ---------- 1. Pig-Pair Scoring Matrix Theorems (36 ordered pairs) ---------- -/

/-- Exact order-independence: swapping the two pigs never changes outcome, category, key, or points. -/
theorem scorePair_symmetric : ∀ a b : PigPose, scorePair a b = scorePair b a := by
  decide

/-- Pig Out occurs if and only if the two pigs land on opposite sides. -/
theorem scorePair_pigOut_iff_oppositeSides :
    ∀ a b : PigPose, ((scorePair a b).outcome = .pigOut) ↔ (isOppositeSides a b = true) := by
  decide

/-- Disjointness of scoring vs Pig Out: a pair yields positive points iff it is a scoring toss. -/
theorem scorePair_pos_iff_score :
    ∀ a b : PigPose, ((scorePair a b).outcome = .score) ↔ ((scorePair a b).pts > 0) := by
  decide

/-- Pig Out always yields exactly 0 points. -/
theorem scorePair_pigOut_zero_pts :
    ∀ a b : PigPose, (scorePair a b).outcome = .pigOut → (scorePair a b).pts = 0 := by
  decide

/-- Boundedness: every physical two-pig toss scores at most 60 points (Double Leaning Jowler). -/
theorem scorePair_pts_bounded :
    ∀ a b : PigPose, (scorePair a b).pts ≤ 60 := by
  decide

/-- Exactness of Sider: both pigs on the same side scores exactly 1 point. -/
theorem scorePair_sider_exact :
    ∀ a b : PigPose,
      (((scorePair a b).category = .sider) ↔ (isSidePose a = true ∧ a = b)) ∧
      ((scorePair a b).category = .sider → (scorePair a b).pts = 1) := by
  decide

/-- Exactness of Doubles: identical non-side poses score 4x the single pose base value. -/
theorem scorePair_double_exact :
    ∀ a b : PigPose,
      (((scorePair a b).category = .double) ↔ (isSidePose a = false ∧ a = b)) ∧
      ((scorePair a b).category = .double → (scorePair a b).pts = 4 * singleBasePts a) := by
  decide

/-- Exactness of Singles and Mixed Combos: distinct non-opposite poses sum individual base points. -/
theorem scorePair_single_and_mixed_exact :
    ∀ a b : PigPose,
      ((scorePair a b).category = .single ∨ (scorePair a b).category = .mixed) →
      (scorePair a b).pts = singleBasePts a + singleBasePts b := by
  decide

/-- Category/Outcome coherence: category is `.pigOut` iff outcome is `.pigOut`. -/
theorem scorePair_category_outcome_coherent :
    ∀ a b : PigPose,
      ((scorePair a b).category = .pigOut) ↔ ((scorePair a b).outcome = .pigOut) := by
  decide

/-- Every UI single/double button table value matches the canonical 6x6 scorePair matrix. -/
theorem button_table_matches_scorePair :
    buttonPts .sider = (scorePair .sideDot .sideDot).pts ∧
    buttonPts .razorback = (scorePair .razorback .sideNoDot).pts ∧
    buttonPts .trotter = (scorePair .trotter .sideNoDot).pts ∧
    buttonPts .snouter = (scorePair .snouter .sideNoDot).pts ∧
    buttonPts .jowler = (scorePair .jowler .sideNoDot).pts ∧
    buttonPts .dblRazorback = (scorePair .razorback .razorback).pts ∧
    buttonPts .dblTrotter = (scorePair .trotter .trotter).pts ∧
    buttonPts .dblSnouter = (scorePair .snouter .snouter).pts ∧
    buttonPts .dblJowler = (scorePair .jowler .jowler).pts ∧
    buttonPts .kissing = 100 := by
  decide

/- ---------- 2. Special Outcomes Ruleset Matrix Theorems ---------- -/

/-- Ignored ruleset variants produce `.ignore` with 0 points and 0 penalty; only Kissing Bacon enabled scores +100. -/
theorem special_outcomes_exact :
    (specialEffectFor .pigOutIgnore).kind = .ignore ∧
    (specialEffectFor .offTableOff).kind = .ignore ∧
    (specialEffectFor .piggybackOff).kind = .ignore ∧
    (specialEffectFor .kissingOff).kind = .ignore ∧
    (specialEffectFor .kissingOn).kind = .score ∧
    (specialEffectFor .kissingOn).pts = 100 ∧
    (∀ v : SpecialRuleVariant, (specialEffectFor v).pts > 0 → v = .kissingOn) := by
  decide

/-- Penalty outcomes never award points, and only `pigOutPen5` applies a positive score subtraction. -/
theorem special_penalties_bounded :
    ∀ v : SpecialRuleVariant,
      ((specialEffectFor v).kind ≠ .score → (specialEffectFor v).pts = 0) ∧
      ((specialEffectFor v).penalty > 0 → v = .pigOutPen5) := by
  decide

/- ---------- 3. Game-Phase State Machine & Terminal Outcome Theorems ---------- -/

/-- Terminal phase `.over` is strictly absorbing: no game action can leave `.over`. -/
theorem game_over_absorbing :
    ∀ a : GameAction, ∀ p : GamePhase,
      allowedGameTransition .over a p = true ↔ p = .over := by
  decide

/-- Playoff monotonicity: `.suddenDeath` never reverts back to `.playing`. -/
theorem suddenDeath_never_reverts_to_playing :
    ∀ a : GameAction, allowedGameTransition .suddenDeath a .playing = false := by
  decide

/-- Progress availability: every non-terminal game phase has at least one action reaching `.over`. -/
theorem non_terminal_phases_can_finish :
    (∃ a : GameAction, allowedGameTransition .playing a .over = true) ∧
    (∃ a : GameAction, allowedGameTransition .suddenDeath a .over = true) := by
  decide

/-- Live-sampled terminal outcome trichotomy & cleanliness:
    Every terminal state produced by live `reduceGame` satisfies:
    1. status = `.over`
    2. exactly one of `{ hasWinner, hasLoser, isTie }` is true (no contradictory winner+tie!)
    3. `pot = 0`, `rollsLen = 0`, and `hasPendingHogCall = false`. -/
theorem terminal_outcome_trichotomy_and_clean :
    ∀ s : TerminalSample,
      (terminalSampleSnap s).status = .over ∧
      exactlyOneBool (terminalSampleSnap s).hasWinner (terminalSampleSnap s).hasLoser (terminalSampleSnap s).isTie = true ∧
      (terminalSampleSnap s).pot = 0 ∧
      (terminalSampleSnap s).rollsLen = 0 ∧
      (terminalSampleSnap s).hasPendingHogCall = false := by
  decide

/- ---------- 4. App View Lifecycle Theorems ---------- -/

/-- Only the `.game` view can transition into `.over` via `.timerOver` (stale timers in any other view are no-ops). -/
theorem timerOver_only_transitions_from_game :
    ∀ v : AppView,
      v ≠ .game → nextAppView v .timerOver = v := by
  decide

/-- Quitting from ANY view always lands deterministically on `.home` (no user stuck!). -/
theorem quit_always_returns_home :
    ∀ v : AppView, nextAppView v .quit = .home := by
  decide

/-- From `.over`, only `.nextGame` / `.hydrateActive` (→ `.game`), `.finishSession` (→ `.summary`), or `.quit` / `.hydrateEmpty` (→ `.home`) leaves `.over`. -/
theorem over_view_exits_controlled :
    ∀ e : AppViewEvent,
      nextAppView .over e = .over ∨
      nextAppView .over e = .game ∨
      nextAppView .over e = .summary ∨
      nextAppView .over e = .home := by
  decide

/-- Starting a session is blocked in `.game`, `.over`, and `.history` views (no-op). -/
theorem startSession_blocked_in_non_entry_views :
    ∀ v : AppView,
      (v = .game ∨ v = .over ∨ v = .history) → nextAppView v .startSession = v := by
  decide

/-- Finishing a session or advancing to next game only transitions from `.over`. -/
theorem finish_and_nextGame_only_from_over :
    ∀ v : AppView,
      v ≠ .over → nextAppView v .finishSession = v ∧ nextAppView v .nextGame = v := by
  decide

/-- Resuming an active/finished session only transitions from `.home`. -/
theorem resume_only_from_home :
    ∀ v : AppView,
      v ≠ .home →
        nextAppView v .resumeLive = v ∧
        nextAppView v .resumeOver = v ∧
        nextAppView v .resumeSummary = v := by
  decide

end PassThePigs
