/*
===========================================================================

jobmonster.go - the thief and hunter monsters of the job system

A job wearer killed by an opposing job monster dies a job death (the
reference server's PvP kill relation, kind 1), and a thief monster halves
an ordinary death's EXP cap. The server tests the TypeID word: its
thief-monster predicate is 1/2/1/2, its hunter-monster predicate 1/2/1/3.
A job monster never strikes its own side (JobTargetRefused).

===========================================================================
*/

package monster

const (
	// thiefMonsterTypeWord and hunterMonsterTypeWord are the regular word
	// with TID4 2 and 3 (NativeTypeWord bits 11-15).
	thiefMonsterTypeWord  = 0x10c6
	hunterMonsterTypeWord = 0x18c6
)

// The job states the reference server's job-state getter returns: the
// dressed job, or 4 outside job mode (its load-time PvP/job-state init sets
// 4 first, then 1..3 only for a worn suit; enterworld.NoJobClass).
const (
	jobStateTrader  = 1
	jobStateThief   = 2
	jobStateHunter  = 3
	jobStateSpecial = 4
)

/*
================
TradeAppearance

A thief or hunter reference has no model of its own (characterdata names
"xxx"): CICMonster_DeserializeSpawnPacket (861B00) reads its trade
variant and CICMonster_InitializeTradeEquipmentAndSkill (861720) dresses
a character body from the trade equipment table. The model bake skips
these; their look is the job appearance's, not a BSR's.
================
*/
func (r MonsterRef) TradeAppearance() bool {
	return r.JobMonster()
}

/*
================
Instance.JobMonster

A thief or hunter monster: the job system's own NPCs (the trade-run
ambushers the port-only job rules scale, jobmonsterspeed.go and
jobmonsteraggression.go).
================
*/
func (i Instance) JobMonster() bool {
	return i.Ref.JobMonster()
}

/*
================
MonsterRef.JobMonster

The type-word half of Instance.JobMonster: the thief or hunter word
(TID4 2 or 3), without the instance. A caller that holds the interned
reference and not the instance - the caravan threat walk's type filter
before hotFill - asks the reference (#4587).
================
*/
func (r MonsterRef) JobMonster() bool {
	word := NativeTypeWord(r) & typeWordFlagMask
	return word == thiefMonsterTypeWord || word == hunterMonsterTypeWord
}

/*
================
ThiefMonster
================
*/
func (i Instance) ThiefMonster() bool {
	return NativeTypeWord(i.Ref)&typeWordFlagMask == thiefMonsterTypeWord
}

/*
================
HunterMonster
================
*/
func (i Instance) HunterMonster() bool {
	return NativeTypeWord(i.Ref)&typeWordFlagMask == hunterMonsterTypeWord
}

/*
================
Instance.JobTargetRefused

The reference server's attack-target validation, which every attack
reaches through the world context's attack-permission check: a hunter
monster refuses a target whose job state is 1, 3 or 4 (the job-state set
test at vtable +0x544), a thief monster one in 2 or 4 (+0x548). State 4 is
a player outside job mode, so neither job monster strikes an ordinary
player. Every other monster passes. A COS answers both with its owner's
state (the owner's forwarded virtuals +0x544/+0x548), so a companion is
tested with its owner's. job is the native state: callers map "no suit"
to 4.
================
*/
func (i Instance) JobTargetRefused(job uint8) bool {
	switch {
	case i.HunterMonster():
		return job == jobStateTrader || job == jobStateHunter || job == jobStateSpecial
	case i.ThiefMonster():
		return job == jobStateThief || job == jobStateSpecial
	}
	return false
}

/*
================
Instance.JobAttackerRefused

The same validation from the attacker's side, its monster
branch: the attacker's job state picks the refusal - a thief monster
refuses a thief (2) or an unsuited (4) attacker, a hunter monster
everyone but a thief. A job wearer therefore strikes only the opposing
side's bandits, and a player outside job mode strikes neither. job is
the native state, as JobTargetRefused.
================
*/
func (i Instance) JobAttackerRefused(job uint8) bool {
	switch {
	case i.Ref.EventActor:
		// Job war (jobwar.go): only a dressed thief may strike the Behemoth.
		return job != jobStateThief
	case i.HunterMonster():
		return job != jobStateThief
	case i.ThiefMonster():
		return job == jobStateThief || job == jobStateSpecial
	}
	return false
}
