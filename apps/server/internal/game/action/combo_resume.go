/*
===========================================================================

combo_resume.go - optional basic attack continuity after knockdown (#6476)

===========================================================================
*/
package action

import "opensro.online/server/internal/game/world/simulation"

const EnvComboResume = "SRO_BETA_COMBO_RESUME"

/*
================
ComboResumeFromEnv
================
*/
func ComboResumeFromEnv() bool { return transportSwitch(EnvComboResume) }

/*
================
basicTarget

A trace, skill cast, support or pending press is not a repeating attack.
================
*/
func (i basicAttackIntent) basicTarget() uint32 {
	if i.SingleCast || i.SupportCast || i.CaptureCast || i.ItemSkill || i.FollowTarget || i.FollowCaravan || i.Deferred != nil || i.SkillID == 0 {
		return 0
	}
	return i.TargetGid
}

/*
================
rememberBasic

Run after admission for both immediate and queue-promoted skills.
================
*/
func (rt *Runtime) rememberBasic(division, name string, target uint32) {
	if target == 0 || !rt.ComboResume {
		return
	}
	key := simulation.WorldKey(division, name)
	rt.basicAttackIntentsMu.Lock()
	defer rt.basicAttackIntentsMu.Unlock()
	current := rt.basicAttackIntents[key]
	if !current.SingleCast || current.TargetGid != target || current.ItemSkill || current.Deferred != nil {
		return
	}
	current.PriorBasic = target
	rt.basicAttackIntents[key] = current
}

/*
================
comboDecision

Other failures also use 0x3006. Only the motion check qualifies.
================
*/
func (rt *Runtime) comboDecision(target *admitTarget, root uint32, release *pendingProjectileCast) skillCastDecision {
	if rt.ComboResume && target.downedRefusal && root != 0 && release == nil {
		return skillCastChainDown
	}
	return skillCastRefused
}

/*
================
closeInterruptedCombo

Never overwrite a stop or a newer order. The ordinary attack path rechecks
weapon, range, hostility, posture and cooldown before another swing.
================
*/
func (rt *Runtime) closeInterruptedCombo(i basicAttackIntent, now int64) {
	key := simulation.WorldKey(i.DivisionID, i.CharacterName)
	rt.basicAttackIntentsMu.Lock()
	defer rt.basicAttackIntentsMu.Unlock()
	if current, ok := rt.basicAttackIntents[key]; !ok || current != i {
		return
	}
	if i.PriorBasic == 0 || i.PriorBasic != i.TargetGid || i.ComboRootID == 0 || !i.SingleCast {
		delete(rt.basicAttackIntents, key)
		return
	}
	i.ResumeBasic = true
	i.NextActionMs = now
	i.PriorBasic = 0
	rt.basicAttackIntents[key] = i
}
