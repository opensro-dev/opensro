/*
===========================================================================

skillsequence.go - admission of complete offensive skill graphs

Column nine links skill records, not impact rows. Every stage must be
executable before the root can own a resource debit or a cast token.

===========================================================================
*/

package enterworld

const maximumSkillStages = 32

type skillPlanner interface {
	ExecutionPlan(uint32) SkillExecutionPlan
}

/*
================
offensivePlan

Only a complete offensive graph has an executable first stage.
================
*/
func offensivePlan(source skillPlanner, rootID uint32) (SkillExecutionPlan, bool) {
	plan := source.ExecutionPlan(rootID)
	return plan, plan.Kind() == SkillExecutionOffense && plan.Len() > 0
}

/*
================
OffensiveRoot

Read just the first stage of a validated graph. An uncompiled source must
still validate every link before the root may spend resources.
================
*/
func OffensiveRoot(source SkillDataSource, rootID uint32) (SkillRow, bool) {
	if compiled, ok := source.(skillPlanner); ok {
		plan, admitted := offensivePlan(compiled, rootID)
		if !admitted {
			return SkillRow{}, false
		}
		return plan.Stage(0), true
	}
	rows, ok := validateOffensiveSequence(source, rootID)
	if !ok {
		return SkillRow{}, false
	}
	return rows[0], true
}

/*
================
OffensiveSequence

Detach all stages for callers that need to walk the chain.
================
*/
func OffensiveSequence(source SkillDataSource, rootID uint32) ([]SkillRow, bool) {
	compiled, ok := source.(skillPlanner)
	if !ok {
		return validateOffensiveSequence(source, rootID)
	}
	plan, admitted := offensivePlan(compiled, rootID)
	if !admitted {
		return nil, false
	}
	rows := make([]SkillRow, plan.Len())
	for i := range rows {
		rows[i] = plan.Stage(i)
	}
	return rows, true
}

/*
================
validateOffensiveSequence

Missing links, cycles, foreign groups and unsupported effects refuse the whole
cast. Guided charges have an arrival-owned lifetime rather than a timed close.
================
*/
func validateOffensiveSequence(source SkillDataSource, rootID uint32) ([]SkillRow, bool) {
	if source == nil {
		return nil, false
	}
	root, ok := source.SkillByID(rootID)
	if !ok || root.ChainSub {
		return nil, false
	}
	seen := map[uint32]bool{}
	var sequence []SkillRow
	row := root
	for len(sequence) < maximumSkillStages {
		if seen[row.ID] || row.Group != root.Group || row.Level != root.Level ||
			(!row.OffensiveStagePinned && !(row.DirectOffensePinned && row.ChainNext == 0)) {
			return nil, false
		}
		lifetime, valid := row.ActionLifecycleMs()
		// A damage-free status cast may author no action time: its release
		// ends the action at once, targeted (the fortress shock bomb) as
		// untargeted (Frost Nova D, skillstatuscast.go).
		if !valid || lifetime == 0 && !row.PositionEffect.Charge && !row.StatusCast {
			return nil, false
		}
		// The server resolves the next row and returns to state 2;
		// its resource check validates its resources and its instant action prepares its own charge.
		// A linked stage need not repeat the root's resource amounts.
		if len(sequence) > 0 && (!row.ChainSub || !row.Consumption.Pinned) {
			return nil, false
		}

		seen[row.ID] = true
		sequence = append(sequence, row)
		if row.ChainNext == 0 {
			return sequence, true
		}
		row, ok = source.SkillByID(row.ChainNext)
		if !ok {
			return nil, false
		}
	}
	return nil, false
}
