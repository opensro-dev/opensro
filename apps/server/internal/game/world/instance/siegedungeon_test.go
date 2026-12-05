/*
===========================================================================

siegedungeon_test.go - the Cave of Discipline world's catalogue shape

===========================================================================
*/
package instance

import (
	"testing"

	"opensro.online/server/internal/game/world/siegedungeon"
)

/*
================
TestSiegeDungeonDefinitionShape

World 61 as its later-client row authors it: instanced (type 1),
eight layers, thirty residents a layer. Registered, it resolves by
id and by the row's own identity; unregistered, the shipped
catalogue has never heard of it.
================
*/
func TestSiegeDungeonDefinitionShape(t *testing.T) {
	if _, ok := lookupShipped(DefinitionID(siegedungeon.WorldID)); ok {
		t.Fatal("the shipped catalogue already carries the dungeon world")
	}
	definitions := SiegeDungeonDefinitions()
	if len(definitions) != 1 {
		t.Fatalf("definitions = %+v, want the one dungeon world", definitions)
	}
	definition := definitions[0]
	if definition.ID != DefinitionID(siegedungeon.WorldID) || definition.CodeName != siegedungeon.WorldCodeName {
		t.Fatalf("identity = %d %q, want %d %q", definition.ID, definition.CodeName,
			siegedungeon.WorldID, siegedungeon.WorldCodeName)
	}
	if definition.NativeType != 1 || definition.LayerLimit != 8 || definition.PlayerLimit != 30 {
		t.Fatalf("shape = type %d, layers %d, limit %d; want the authored 1/8/30",
			definition.NativeType, definition.LayerLimit, definition.PlayerLimit)
	}
	if err := RegisterPortOnly(definitions); err != nil {
		t.Fatal(err)
	}
	got, ok := Lookup(DefinitionID(siegedungeon.WorldID))
	if !ok || got != definition {
		t.Fatalf("lookup = %+v, %v", got, ok)
	}
}
