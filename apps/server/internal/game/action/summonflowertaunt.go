/*
===========================================================================

summonflowertaunt.go - the Magic POP taunt flower draws monsters onto itself

The Evil Scented Flower (STRUCTURE_SUMMON_FLOWER_01) stands its kind
skill's field like the other four flowers (summonflower.go). Every puls
the field adds its tant aggression, from the flower, to the nearest live
monsters inside it, through the hostility door a Warrior's taunt uses
(commitAggression). The opponent ledger then turns them on the flower;
they chase and strike it like any monster target (monsterFightAdmitted),
and it dies when its HP runs out,
taking its field with it.

The flower stays scenery to players: no victim scan finds it and its
protected body mode refuses a direct attack (monster.Instance.TauntScenery).
A taunt is a hit record, not a standing status, so the field tracks no
recipients and nothing is undone when a monster leaves.

Port-only, later-native (v1.696): v1.150 has neither the item nor the
kind. The amounts are the row's own (SKILL_SUMMON_FLOWER_01: dura 600000,
puls 2000, efr 3/1/200/8/0/16, tant 1000 0).

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/skillobject"
)

/*
================
advanceTauntField

One pass of the taunt field. The field is scanned on the shared skill
object period; the taunt lands only on a pass that crosses one of the
row's puls boundaries since the field stood (tauntPulseDue).
================
*/
func (rt *Runtime) advanceTauntField(object skillobject.Object, skill enterworld.SkillRow, nowMs int64) {
	if rt.Monsters == nil || object.AnchorGID == 0 {
		return
	}
	// Advance returns the deadline scheduled by the previous pass. The
	// current tick can be late, so counting back from now can skip a pulse.
	previousMs := object.NextScanMs - int64(object.Program.ScanMs)
	if !tauntPulseDue(object.CreatedMs, previousMs, nowMs, int64(skill.TimedEffect.Field.PulseMs)) {
		return
	}
	field := skill.TimedEffect.Field
	victims := rt.Monsters.CombatCandidatesInPopulation(object.Division, object.Population, fieldCenter(object),
		float64(field.Radius), nowMs, true)
	event := simulation.HostilityEvent{Attacker: object.AnchorGID, Aggression: int32(skill.TimedEffect.FieldTaunt)}
	for i, victim := range victims {
		if field.MaxTargets != 0 && i >= int(field.MaxTargets) {
			break
		}
		rt.commitAggression(object.Division, victim.Gid, event, nowMs)
	}
}

/*
================
tauntPulseDue

Compare the actual scan times against the field's fixed pulse clock.
Even a stall across several boundaries earns only one taunt.
================
*/
func tauntPulseDue(createdMs, previousMs, nowMs, pulseMs int64) bool {
	if pulseMs <= 0 || previousMs < createdMs || nowMs <= previousMs {
		return false
	}
	return (nowMs-createdMs)/pulseMs > (previousMs-createdMs)/pulseMs
}

/*
================
tauntFlowerOpponentCandidate

The taunt flower resolves as an eligible opponent of a monster in its own
population, so the opponent ledger can choose it.
================
*/
func (rt *Runtime) tauntFlowerOpponentCandidate(division string, struck monster.Instance, gid uint32, from simulation.Spawn, now int64) (monster.OpponentCandidate, bool) {
	flower, ok := rt.Monsters.Get(division, gid)
	if !ok || !flower.TauntScenery() {
		return monster.OpponentCandidate{}, false
	}
	lease, ok := rt.Monsters.ObjectPopulation(division, struck.Gid)
	if other, same := rt.Monsters.ObjectPopulation(division, gid); !ok || !same || other != lease {
		return monster.OpponentCandidate{}, false
	}
	return rt.monsterOpponentCandidate(division, gid, from, now)
}
