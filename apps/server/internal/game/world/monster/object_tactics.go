/*
===========================================================================

object_tactics.go - the tactics row a replaced spawn's own monster carries

A spawn the replace table takes is created with no tactics row of its
nest (WithoutTactics). The v1.188 shard database still authors a
Tab_RefTactics row for the winter Snow Slave itself: row 40000, whose
ObjectID is the Snow Slave's _RefObjCommon id (28811 there). Its numbers
are those of a monster that never aggroes on sight yet fights back:
AggressType 1, a 500 trace boundary, no flight.

Inference, recorded here instead of an open question: the reference
server authors a row for an object only to have that object run it, so
a replaced Snow Slave takes its own row where the nest's was dropped.
The hatch's zeroed creation argument (5607B0, store at 560BD2) is read
as "no nest tactics", not "no tactics at all"; how the factory finds the
object's row was not traced (owner decision, 2026-12-07: ship the
row-40000 behaviour without further RE). Only the Snow Slave has a row
here, so every other replaced monster stays tactics-less.

===========================================================================
*/

package monster

// The rows below were read from the shard backup caravan.go pins (the
// Eternity Databases v5.0 SRO_VT_SHARD.bak, sha256
// 9b9179e598f303f3293df1771ed7a9339a5e9c9de0dd2401884db2817d5dd9a4).
const (
	// snowSlaveCodename is the winter event's hunted Snow Slave.
	snowSlaveCodename = "MOB_EV_WINTER_SNOWMAN"
	// snowSlaveTacticsID is its Tab_RefTactics row.
	snowSlaveTacticsID = 40000
	// snowSlaveSourceObjectID is the row's ObjectID in that backup; the
	// port's own reference id differs (the v1.696 row the winter import
	// adds), so the row is keyed by codename.
	snowSlaveSourceObjectID = 28811
)

// objectTactics are the Tab_RefTactics rows keyed by the monster they
// name, read column for column from the pinned backup
// (scripts/build/import_caravan_evidence.py TACTICS_COLUMNS layout).
var objectTactics = map[string]TacticsControls{
	snowSlaveCodename: {
		ID: snowSlaveTacticsID, ObjectID: snowSlaveSourceObjectID,
		AIQoS: 0, MaxStamina: 100, StaminaVariance: 50, SightRange: 130,
		AggressType: 1, AggressData: 0,
		ChangeTarget: 2, HelpRequest: 2, HelpResponse: 2,
		BattleStyle: 0, BattleStyleData: 0,
		DiversionBasis: 5, DiversionBasisData: [8]int32{0, 0, 0, 0, 0, 30, 0, 0},
		DiversionKeepBasis: 4, DiversionKeepBasisData: [8]int32{},
		KeepDistance: 0, KeepDistanceData: 0,
		TraceType: 0, TraceBoundary: 1, TraceData: 500,
		HomingType: 0, HomingData: 0, AggressOnHoming: 1, FleeType: 0,
		ChampionID: 0, Flags: 0,
	},
}

/*
==================
ObjectTactics

The tactics row authored for the monster codename names, if any.
==================
*/
func ObjectTactics(codename string) (TacticsControls, bool) {
	controls, ok := objectTactics[codename]
	return controls, ok
}

/*
==================
WithObjectTactics

The nest copy a replaced monster with its own tactics row is created
with: the same projection the summon and caravan factories make of a
row (ChangeTarget is the target policy, AdditionOptionFlag the native
flags), so sight, retaliation, pursuit and homing all run the shared
tactics machinery. The copy is no longer tactics-less.
==================
*/
func (nest NestRow) WithObjectTactics(controls TacticsControls) NestRow {
	nest.Controls, nest.HasControls = controls, true
	nest.ConditionalSkills = nestConditionalSkills(controls.ID)
	nest.TargetPolicy = controls.ChangeTarget
	nest.SightRange = float64(controls.SightRange)
	nest.Aggressive = SightAggressive(controls, nil)
	nest.NativeTacticsFlags = controls.Flags
	nest.Tacticsless = false
	return nest
}

/*
==================
DummyAttacks

True when the monster's dummy attack skill is its attack: a cast at its
target that strikes nobody (the Snow Slave, action/monsterdummyattack.go).
A method on the codename, not a reference field: every Instance copies
its Ref into the per-tick snapshot, so a field would tax every monster.
==================
*/
func (r MonsterRef) DummyAttacks() bool {
	return r.Codename == snowSlaveCodename
}
