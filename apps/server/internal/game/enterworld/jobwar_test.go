/*
===========================================================================

jobwar_test.go - the job war Behemoth is published as a transport only

Port-only, not native (SRO_JOB_WAR).

===========================================================================
*/
package enterworld

import (
	"testing"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestJobWarHasNoPublicMonsterRow

The client decodes a spawn by its reference's kind: a monster row for the
Behemoth would shadow its transport row and break its transport spawn.
The base monster it was copied from keeps its row.
================
*/
func TestJobWarHasNoPublicMonsterRow(t *testing.T) {
	template, err := monster.AppendJobWarActor(monster.TemplateFromParts(
		map[uint32]monster.MonsterRef{1933: {RefObjID: 1933, MaxHP: 54, WalkSpeed: 8, RunSpeed: 22, ScaleDenom: 100}}, nil), true)
	if err != nil {
		t.Fatal(err)
	}
	base := false
	for _, row := range PublicMonsterRefObjRows(simulation.NewMonsterState(template)) {
		if row.RefObjID == monster.JobWarActorRef {
			t.Fatalf("the Behemoth has a public %s row", row.Kind)
		}
		base = base || row.RefObjID == 1933
	}
	if !base {
		t.Fatal("the base monster lost its row")
	}
}
