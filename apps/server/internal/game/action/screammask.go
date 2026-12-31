/*
===========================================================================

screammask.go - the Warlock's Scream Mask stuns whoever strikes the masked
member

Scream Mask (SKILL_EU_WARLOCK_SOULA_STUNLINK_A) links the Warlock to a party
member: lnks dura abnb {range} st {..} reqi. The buff modifier install
puts the recipient half in the member's ParamKeeper+200
(statuseffect.ScreamLink). On every hit the member takes,
the reference server's damage-effect pass checks that slot: an
attacker on the member's plane strictly inside abnb's range rolls the
row's status blocks through the abnormal status roll with
the member as caster (ESI: its level and getv modifiers) and the attacker
as target (ECX), against the attacker's current cast's wall context
(+C0C -> RefSkill+2B4); the damage-effect queue applies the records to the attacker's own
state (+A30). No hit record is sent: the attacker's status frames are the
whole publication.

INFERENCE: the roll runs once per attack that lands on the member, after
the attack's door, as damage return's attacker half does (the check sits once
in the hit's damage-effect pass, after the fence and quota shares).

The weakness socket stone (#3911) carries the same abnb and its own status
blocks in the wearer's own passive. It takes the same path with the wearer as
caster and masked member, but only for a hit that did damage, as its text
says. A live Scream Mask holds the one native slot, so the stone waits.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
struckStatusSkill

The weakness stone's skill for the impacts defender took, or 0 when they did
no damage. The committed impacts decide: a shield, a fence or an MP redirect
can take a whole hit after its formula.
================
*/
func struckStatusSkill(defender combat.Stats, impacts []wire.SkillCastTargetImpact) uint32 {
	if impactDamage(impacts) == 0 {
		return 0
	}
	return defender.StruckStatusSkill
}

/*
================
struckStatusRow

The row whose statuses the member answers with, and its range: the live
Scream Mask's, else the stone's.
================
*/
func (rt *Runtime) struckStatusRow(division, member string, stone uint32, now int64) (enterworld.SkillRow, uint32, bool) {
	link, linked := rt.effects.ScreamLink(division, member, now)
	if !linked && stone == 0 {
		return enterworld.SkillRow{}, 0, false
	}
	id := stone
	if linked {
		id = link.SkillID
	}
	row, known := rt.deps.SkillData().SkillByID(id)
	if !known || !row.Abnormal.Present() {
		return enterworld.SkillRow{}, 0, false
	}
	if linked {
		return row, link.ScreamRange, true
	}
	return row, row.PassiveParameters.StruckStatus.Range, true
}

/*
================
screamMaskSource

The member's snapshot and the row of its live Scream Mask or, without one, of
its stone (0: none), when the attacker at to stands strictly inside the range
on the member's plane.
================
*/
func (rt *Runtime) screamMaskSource(division string, member *enterworld.Character, stone uint32, to monster.Pose, now int64) (*enterworld.Character, enterworld.SkillRow, bool) {
	// Every refusal below weighs the member's name, its live link and
	// its live pose - none of them the detached record - so the record
	// is copied only once the source is admitted (#1943). The link and
	// skill lookups stay outside the copy's door, as before.
	if member == nil || rt.effects == nil || rt.deps.SkillData() == nil {
		return nil, enterworld.SkillRow{}, false
	}
	row, reach, ok := rt.struckStatusRow(division, member.Name, stone, now)
	if !ok {
		return nil, enterworld.SkillRow{}, false
	}
	at := rt.liveSpawn(simulation.WorldKey(division, member.Name), member, now)
	if !worldgeom.SamePlane(at.RegionID, to.RegionID) {
		return nil, enterworld.SkillRow{}, false
	}
	from := monster.Pose{RegionID: at.RegionID, X: at.X, Y: at.Y, Z: at.Z}
	if float64(monster.NativeActorDistance(from, to)) >= float64(reach) {
		return nil, enterworld.SkillRow{}, false
	}
	// The roll reads the member's level, getv modifiers and identity
	// off the copy - nothing from the bag (#2209).
	snapshot := rt.characterSnapshotCombat(division, member)
	if snapshot == nil {
		return nil, enterworld.SkillRow{}, false
	}
	return snapshot, row, true
}

/*
================
screamMaskMonster

The monster branch: the records land on the attacking monster through a
zero-damage, uncredited plan that carries only them; a monster casts
behind no wall.
================
*/
func (rt *Runtime) screamMaskMonster(division string, member *enterworld.Character, stone uint32, attacker monster.Instance, attackerPose monster.Pose, now int64) OpResult {
	snapshot, row, ok := rt.screamMaskSource(division, member, stone, attackerPose, now)
	if !ok {
		return OpResult{}
	}
	live, exists := rt.Monsters.Get(division, attacker.Gid)
	if !exists || live.CurrentHP == 0 {
		return OpResult{}
	}
	// The masked member's statuses are the member's own: a build-locked
	// unique refuses a member of the other build (uniquevariant.go).
	if uniqueVariantRefused(member, live) {
		return OpResult{}
	}
	records, err := rt.rollPlayerOnMonster(division, snapshot, &row.Abnormal, live)
	if err != nil || len(records) == 0 {
		return OpResult{}
	}
	plan := simulation.MonsterDamagePlan{GID: live.Gid, ExpectedHP: live.CurrentHP, Abnormal: records,
		AbnormalSources: rt.Monsters.PrepareAbnormalSources(division, records)}
	results, applied := rt.Monsters.ApplyDamageBatch(division, []simulation.MonsterDamagePlan{plan})
	if !applied {
		return OpResult{}
	}
	return OpResult{Broadcast: rt.monsterImpactAbnormalFrames(division, live.Gid, results)}
}

/*
================
screamMaskPlayer

The player branch: the records land on the attacking player through a
zero-damage strike in its door, with the member as the killer of record;
the attacker's standing wall is its current cast's (the status roll's wall
argument). The strike is a linked one, so the attacker's own links do not
run on it.
================
*/
func (rt *Runtime) screamMaskPlayer(division string, member *enterworld.Character, stone uint32, attacker *enterworld.Character, now int64, doors characterDoors) OpResult {
	// The attacker's record feeds its defender stats and the status
	// roll, but only while it lives: a dead attacker never pays for
	// its detached copy (#1943).
	// The admitted view feeds the attacker's spawn lookup, defender
	// stats and the victim side of the status roll - the bag stays
	// behind (#2209).
	view := rt.characterSnapshotCombatAdmitted(division, attacker, func(live *enterworld.Character) bool {
		return enterworld.CharacterAlive(live)
	})
	if view == nil {
		return OpResult{}
	}
	at := rt.liveSpawn(simulation.WorldKey(division, view.Name), view, now)
	snapshot, row, ok := rt.screamMaskSource(division, member, stone, monster.Pose{RegionID: at.RegionID, X: at.X, Y: at.Y, Z: at.Z}, now)
	if !ok {
		return OpResult{}
	}
	casterStats, _, err := rt.playerCombatStats(division, snapshot)
	if err != nil {
		return OpResult{}
	}
	defender, _, err := rt.playerCombatStats(division, view)
	if err != nil {
		return OpResult{}
	}
	strikeRow := row
	strikeRow.StatusCast = true
	strike := playerStrike{division: division, victim: attacker, killer: deathKiller{player: snapshot}, skill: strikeRow,
		impacts: 1, linkedShare: true, now: now}
	if !rt.planPlayerStrike(&strike,
		func(*enterworld.SkillWall) (combat.WallOutcome, error) {
			return combat.WallOutcome{Defender: combat.Result{ResultFlags: 1}}, nil
		},
		func(wall *enterworld.SkillWall, _ combat.Result) ([]abnormal.Record, error) {
			return rt.rollPlayerOnPlayer(division, snapshot, casterStats, &row.Abnormal, view, defender, wall)
		}) || len(strike.records) == 0 {
		return OpResult{}
	}
	var struck playerStruck
	if !doors.update(attacker, "scream-mask", func() bool {
		if attacker.DeletePending || !enterworld.CharacterAlive(attacker) {
			return false
		}
		struck = rt.strikePlayerInDoor(strike)
		return len(struck.impacts) > 0
	}) {
		return OpResult{}
	}
	public, private := rt.playerStruckFrames(division, attacker, struck, now)
	result := OpResult{Broadcast: public}
	if len(private) != 0 {
		result.Recipients = []RecipientFrames{{CharacterID: attacker.ID, Frames: private}}
	}
	return result
}
