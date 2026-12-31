/*
===========================================================================

jobwar.go - the job war Behemoth as a scripted monster reference

Port-only, not native (SRO_JOB_WAR, off by default). The job war's
Behemoth lives in the monster population (identity, interest, HP, the
strike pipeline) but is shown to clients as a trade transport (COS band
2) owned by nobody, so the client's own transport rules decide who may
attack it. Off, the template is unchanged.

The reference is flagged EventActor: no monster AI, no status, no
knockdown, no retaliation, no kill reward, no public monster row, the
transport presentation and the strike admission all read that flag.
Players' own transports are COS, never monster rows: nothing keyed on
EventActor reaches them.

The reference reuses the transport's own RefObjID (COS_T_BEHEMOTH), which
the monster loader never admits (monsterTidGate), so it cannot collide
with a monster row. Its stats are the transport's characterdata row; the
rest comes from the wooden Mangnyang base the training dummy also uses.

===========================================================================
*/
package monster

import (
	"fmt"
	"os"
	"strings"
)

// EnvJobWar turns the job war on ("on", "1", "true").
const EnvJobWar = "SRO_JOB_WAR"

const (
	// JobWarActorRef is COS_T_BEHEMOTH (characterdata, TID 1/2/3/2).
	JobWarActorRef uint32 = 22476
	// JobWarActorLevel, MaxHP, walk/run, scale and radius are the
	// transport's characterdata columns 57, 59, 46, 47, 48 and 50.
	JobWarActorLevel = 90
	jobWarActorMaxHP = 141295
	jobWarActorWalk  = 20
	// jobWarActorRun is the reference's default run speed; each spawn
	// carries the speed its route asks for (simulation SpawnJobWar).
	jobWarActorRun   = 35
	jobWarActorScale = 100
	// jobWarActorRadius is twice every caravan transport's body radius
	// (characterdata column 50: 12): the client draws each animal twice
	// as large.
	jobWarActorRadius = 24
	// jobWarActorDefense is the transport's defence columns (89).
	jobWarActorDefense = 89
	// jobWarBaseRefID is the wooden Mangnyang the training dummy also copies.
	jobWarBaseRefID = 1933
)

/*
================
JobWarActor

One animal the caravan may be: a native trade transport's reference
(characterdata, TID 1/2/3/2), its codename and name string, and the
short name the shard notices give it. Every animal walks and fights on
the Behemoth's numbers (level, HP, defence, speed: the event's balance);
only the model, the name and the body radius are its own.
================
*/
type JobWarActor struct {
	Ref       uint32
	Codename  string
	NameStrID string
	Name      string
	Radius    float64
}

// JobWarActors are the animals a run draws from (owner, 2026-12-01):
// the Behemoth, the Dark Lizard, and the level-120 White Elephant and
// Five Horned Rhinoceros (the 1.188 / 1.696 transports the build
// carries). The first is the Behemoth, the GM console's reference.
var JobWarActors = []JobWarActor{
	{Ref: JobWarActorRef, Codename: "COS_T_BEHEMOTH", NameStrID: "SN_COS_T_BEHEMOTH", Name: "Behemoth", Radius: jobWarActorRadius},
	{Ref: 22475, Codename: "COS_T_LIZARD", NameStrID: "SN_COS_T_LIZARD", Name: "Dark Lizard", Radius: jobWarActorRadius},
	{Ref: 23249, Codename: "COS_T_WHITEELEPHANT_120", NameStrID: "SN_COS_T_WHITEELEPHANT", Name: "White Elephant", Radius: jobWarActorRadius},
	{Ref: 23257, Codename: "COS_T_RHINOCEROS_120", NameStrID: "SN_COS_T_RHINOCEROS", Name: "Rhinoceros", Radius: jobWarActorRadius},
}

/*
================
JobWarActorName

The notice name of the animal ref; the Behemoth's for any other.
================
*/
func JobWarActorName(ref uint32) string {
	for _, actor := range JobWarActors {
		if actor.Ref == ref {
			return actor.Name
		}
	}
	return JobWarActors[0].Name
}

/*
================
JobWarEnabled
================
*/
func JobWarEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvJobWar))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
AppendJobWarActor

Adds every caravan animal's reference (JobWarActors) when enabled;
off, the template comes back unchanged. The reference table is copied, never written in place.
================
*/
func AppendJobWarActor(template Template, enabled bool) (Template, error) {
	if !enabled {
		return template, nil
	}
	base, ok := template.Refs[jobWarBaseRefID]
	if !ok {
		return Template{}, fmt.Errorf("job war: base reference %d missing", jobWarBaseRefID)
	}
	refs := make(map[uint32]MonsterRef, len(template.Refs)+len(JobWarActors))
	for id, ref := range template.Refs {
		refs[id] = ref
	}
	for _, actor := range JobWarActors {
		if _, exists := template.Refs[actor.Ref]; exists {
			return Template{}, fmt.Errorf("job war: reference %d already a monster", actor.Ref)
		}
		ref := base
		ref.RefObjID, ref.EventActor = actor.Ref, true
		ref.Codename, ref.OriginalCodename = actor.Codename, actor.Codename
		ref.Name, ref.NameStrID = actor.Name, actor.NameStrID
		ref.Level, ref.MaxHP, ref.ExpToGive, ref.MonsterType = JobWarActorLevel, jobWarActorMaxHP, 0, 0
		ref.WalkSpeed, ref.RunSpeed = jobWarActorWalk, jobWarActorRun
		ref.ScaleDenom, ref.BodyRadius = jobWarActorScale, actor.Radius
		ref.PhysicalDefense, ref.MagicalDefense = jobWarActorDefense, jobWarActorDefense
		// Only the run repairs cargo damage. Do not inherit the base monster's passive heal.
		ref.RecoveryHP = 0
		ref.CombatPinned = true
		ref.DefaultSkillIDs = [10]uint32{}
		refs[actor.Ref] = ref
	}
	result := template
	result.Refs = refs
	return result, nil
}

/*
================
MonsterRef.Scripted

A port-only target no native rule drives: a GM training dummy, an event
actor or a Treasure Rush chest (treasure_chest.go). None runs the
monster AI, takes a knockdown or a knockback, nor pays a native kill
reward (a chest pays its own, action/treasure_chest.go).
================
*/
func (r MonsterRef) Scripted() bool {
	return r.TrainingDummy || r.EventActor || r.TreasureChest != TreasureNone
}
