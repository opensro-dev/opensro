package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/skillobject"
	"testing"
)

// BenchmarkFieldCandidates measures a single scan in a populated division.
func BenchmarkFieldCandidates(b *testing.B) {
	fight := newTickZoneFight(b)
	owner := fight.characters[0]
	object := skillobject.Object{Division: testDivision, OwnerGID: enterworld.ObjectIDForCharacter(owner),
		Program: skillobject.Program{Select: enterworld.SelectCaster | enterworld.SelectParty, Radius: 10},
		Spawn:   wire.SkillObjectSpawn{Region: 0x62A8, X: 960, Y: 20, Z: 458}}
	b.ReportAllocs()
	for b.Loop() {
		if got := fight.rt.fieldCandidates(object, owner, fight.now); len(got) != 1 || got[0] != owner {
			b.Fatalf("lost caster, got %d", len(got))
		}
	}
}
