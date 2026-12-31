/*
===========================================================================

siege_dungeon_exit_test.go - the Cave of Discipline's way out

===========================================================================
*/
package simulation

import (
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/siegedungeon"
)

const caveExitTestRef = 36031

/*
================
TestLoadSiegeDungeonExit

One NPC in the cave's world, carrying the siege teleport service. Off
reads nothing; on without the kind refuses.
================
*/
func TestLoadSiegeDungeonExit(t *testing.T) {
	dir := t.TempDir()
	if npcs, err := LoadSiegeDungeonExit(dir, false); err != nil || npcs != nil {
		t.Fatalf("off loaded %v, %v", npcs, err)
	}
	if _, err := LoadSiegeDungeonExit(dir, true); err == nil {
		t.Fatal("a build without the exit was accepted")
	}
	row := attendantCharacterRow(caveExitTestRef, siegeDungeonExitCodename) + "\n"
	if err := os.WriteFile(filepath.Join(dir, "characterdata_450000.txt"), []byte(row), 0o644); err != nil {
		t.Fatal(err)
	}
	npcs, err := LoadSiegeDungeonExit(dir, true)
	if err != nil || len(npcs) != 1 {
		t.Fatalf("on loaded %v, %v", npcs, err)
	}
	exit := npcs[0]
	if exit.World != instance.DefinitionID(siegedungeon.WorldID) || exit.Npc.RefObjID != caveExitTestRef ||
		exit.Npc.Spawn.RegionID != siegedungeon.Region || !exit.Npc.Services.Has(NpcServiceSiegeTeleport) {
		t.Fatalf("exit = %+v", exit)
	}
}
