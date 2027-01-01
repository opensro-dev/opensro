/*
===========================================================================

petwolftick.go - what a wolf's tick judges, read without a copy of its owner

Two steps of every pet tick ask whether the wolf may still fight beside its
owner and which wolf skills it has slotted: the execute counter's reset and
the kit's stacks. Each tick copied the owner with all companions for that, 5%
of everything the live game world allocated (2027-01-01). The facts the tick
already reads behind the door (elementalWalkFacts) hold the answers.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/companion"
)

const (
	wolfKind = "Wolf"
	// wolfSweepOption is the Execute book that counts hits toward a sweep.
	wolfSweepOption = 3
	// wolfReach is how far the wolf may stand from its owner.
	wolfReach = 20 * petAreaPerMeter
)

/*
================
wolfPassives

The slotted wolf skills the tick asks for. A book of 0 is not slotted.
================
*/
type wolfPassives struct {
	attackPet  bool
	hunting    bool
	sweepBook  uint8
	bloodscent uint8
}

/*
================
readWolfPassives

Reads the pet's record: the caller holds the read door, or a copy.
================
*/
func (rt *Runtime) readWolfPassives(pet *domain.CharacterCOS) wolfPassives {
	mods := companion.ModifiersFor(pet)
	ref, valid := rt.cosReferenceVerdict(pet)
	out := wolfPassives{attackPet: valid && ref.TidWord>>11 == attackPetBand}
	if execute, _, ok := companion.Passive(pet, "Execute", mods); ok && execute.Option == wolfSweepOption {
		out.sweepBook = execute.ID
	}
	if scent, _, ok := companion.Passive(pet, "Bloodscent", mods); ok {
		out.bloodscent = scent.ID
	}
	_, _, out.hunting = companion.Passive(pet, "Blood Hunt", mods)
	return out
}

/*
================
wolfTick

Whether this wolf is eligible now (wolfCompanion) and its slotted skills. The
armed facts answer when they can; without them the owner is copied as before.
================
*/
func (rt *Runtime) wolfTick(key petOwnerKey, state *petSession, now int64) (wolfPassives, bool) {
	if passives, eligible, answered := rt.wolfTickOnFacts(key, state, now); answered {
		return passives, eligible
	}
	step, ok := rt.wolfCompanion(key.division, state.character, key.gid, now)
	if !ok {
		return wolfPassives{}, false
	}
	return rt.readWolfPassives(step.pet), true
}

/*
================
wolfTickOnFacts

elementalSelect's gates for the one wolf, on values: the facts hold the
owner's half and the pet's record, the session holds where the wolf stands.
answered is false when the facts cannot decide.
================
*/
func (rt *Runtime) wolfTickOnFacts(key petOwnerKey, state *petSession, now int64) (passives wolfPassives, eligible, answered bool) {
	facts, armed := rt.armedElementalFacts(key.division, state.character, now)
	if !armed {
		return passives, false, false
	}
	refused, answered := facts.walkRefused(elementalQuery{gid: key.gid, kind: wolfKind})
	if !answered || refused {
		return passives, false, answered
	}
	pet := facts.wolf(key.gid)
	if pet == nil || !pet.wolf.attackPet || !state.ready || state.mover.AnyFollower() == nil {
		return passives, false, true
	}
	from := state.mover.AnyFollower().Position(now)
	if !samePlaneAdjacent(from, facts.at) || areaDistance(from, facts.at) > wolfReach || townRegion(from.RegionID) {
		return passives, false, true
	}
	return pet.wolf, true, true
}

/*
================
elementalWalkFacts.wolf

This wolf's captured row, or nil.
================
*/
func (f *elementalWalkFacts) wolf(gid uint32) *elementalPetFacts {
	for i := range f.pets {
		if f.pets[i].gid == gid && f.pets[i].kind == wolfKind {
			return &f.pets[i]
		}
	}
	return nil
}

/*
================
resetWolfExecution

Book changes, separation, death, unsummon and eligibility loss clear progress.
================
*/
func (rt *Runtime) resetWolfExecution(key petOwnerKey, now int64) {
	rt.resetWolfExecutionSession(key, rt.petSessionFor(key.division, key.name, key.gid), now)
}

/*
================
resetWolfExecutionSession
================
*/
func (rt *Runtime) resetWolfExecutionSession(key petOwnerKey, state *petSession, now int64) {
	if state == nil {
		return
	}
	passives, eligible := rt.wolfTick(key, state, now)
	if eligible && passives.sweepBook != 0 && passives.sweepBook == state.wolfBook {
		return
	}
	state.wolfHits = [2]uint8{}
	state.wolfBook = passives.sweepBook
}
