/*
===========================================================================

fortress_dungeon_exit_test.go - leaving the Cave of Discipline, and its end

The cave's exit NPC stands beside the landing. Its request takes the
player back to where they entered from and off the cave's inside count, as
every other way out does. After twenty minutes the cave ends by itself.

===========================================================================
*/
package action

import (
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/siegedungeon"
	"opensro.online/server/internal/game/world/simulation"
)

const caveExitTestGID uint32 = 245000

/*
================
caveExitFixture

A member who paid and stands in the cave, with the exit NPC two metres
beside the landing.
================
*/
func caveExitFixture(t *testing.T) *doorRuntime {
	t.Helper()
	t.Setenv(siegedungeon.Env, "on")
	d := dungeonManagerFixture(t, 1)
	fundDungeonEntry(t, d, 1_200_000, 6_000)
	dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID)
	admitDungeonEntrant(t, d)
	spawn := dungeonEntrySpawn
	spawn.X += 20
	d.rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true}
	d.rt.worldNpcs = append(d.rt.worldNpcs, simulation.WorldNpc{
		World: instance.DefinitionID(siegedungeon.WorldID),
		Npc: simulation.NpcDef{ObjectID: caveExitTestGID, RefObjID: 36031, TidWord: 0x0146,
			Codename: "NPC_SIEGE_DUNGEON_TELEPORT", AuthoredSpawn: true, Spawn: spawn,
			Services: simulation.NpcServices(0).With(simulation.NpcServiceSiegeTeleport)},
	})
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); len(got) != 2 || got[1] != 1 {
		t.Fatalf("enter = %x", got)
	}
	return d
}

/*
================
askCaveExit

The result code of one exit request; 0 is success.
================
*/
func askCaveExit(t *testing.T, d *doorRuntime) uint16 {
	t.Helper()
	result := d.rt.HandleTempleAttendantExit(testDivision, d.character, wire.NewWriter(4).U32(caveExitTestGID).Payload())
	return templeResultCode(t, templeResultPayload(t, result, opTempleAttendantExitResult))
}

/*
================
TestCaveExitReturnsThePlayer
================
*/
func TestCaveExitReturnsThePlayer(t *testing.T) {
	d := caveExitFixture(t)
	if code := askCaveExit(t, d); code != 0 {
		t.Fatalf("exit = %04x, want success", code)
	}
	if world := domain.CharacterWorldInstance(d.character); world != domain.DefaultWorldInstance {
		t.Fatalf("after the exit the character stands in world %d", world)
	}
	if snapshot, _ := d.rt.Fortresses.Dungeon(testDivision, fortressTaxTestID); !snapshot.Open || dungeonInside(d) != 0 {
		t.Fatalf("after the exit the cave is %+v with %d inside, want open and empty", snapshot, dungeonInside(d))
	}
}

/*
================
TestCaveExitFollowsItsSwitch

With both instance switches off the request is refused and nobody moves.
================
*/
func TestCaveExitFollowsItsSwitch(t *testing.T) {
	d := caveExitFixture(t)
	t.Setenv(siegedungeon.Env, "off")
	t.Setenv("SRO_FORGOTTEN_WORLD_ENTRY", "off")
	if code := askCaveExit(t, d); code != templeRecallGeneric {
		t.Fatalf("exit with the switch off = %04x", code)
	}
	if world := domain.CharacterWorldInstance(d.character); world == domain.DefaultWorldInstance {
		t.Fatal("a refused exit moved the character")
	}
}

/*
================
TestCaveCountsOnlyWhoIsInside

A return scroll never passes the exit, and still takes its reader off the
count.
================
*/
func TestCaveCountsOnlyWhoIsInside(t *testing.T) {
	d := caveExitFixture(t)
	if got := dungeonInside(d); got != 1 {
		t.Fatalf("inside after the entry = %d", got)
	}
	town := travelPoint{spawn: simulation.ChinaStartProfile(), world: instance.ID(domain.DefaultWorldInstance)}
	if !d.rt.relocateCharacter(testDivision, d.character, "return-scroll", func() (travelPoint, bool) { return town, true }) {
		t.Fatal("the return scroll did not land")
	}
	if got := dungeonInside(d); got != 0 {
		t.Fatalf("inside after the return scroll = %d", got)
	}
}

/*
================
TestCaveEndsAfterTwentyMinutes

The players inside hear the three notices, then go back to where they
entered from, and the holder may create the day's second cave.
================
*/
func TestCaveEndsAfterTwentyMinutes(t *testing.T) {
	d := caveExitFixture(t)
	var notices [][]byte
	d.rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) {
		for _, frame := range frames {
			if frame.Opcode == wire.OpEventNotice {
				notices = append(notices, frame.Payload)
			}
		}
	}
	opened := dungeonTestNow.UnixMilli()
	for left := siegedungeon.DurationMs; left > 0; left -= instanceCloseWarningMinuteMs {
		d.rt.tickInstanceWorlds(opened + siegedungeon.DurationMs - left)
	}
	want := [][]byte{wire.EncodeInstanceCloseNotice(10), wire.EncodeInstanceCloseNotice(5), wire.EncodeInstanceCloseNotice(1)}
	if !reflect.DeepEqual(notices, want) {
		t.Fatalf("notices = %x, want %x", notices, want)
	}
	if dungeonInside(d) != 1 {
		t.Fatal("the cave let its player go before its time")
	}
	d.rt.tickInstanceWorlds(opened + siegedungeon.DurationMs)
	if world := domain.CharacterWorldInstance(d.character); world != domain.DefaultWorldInstance {
		t.Fatalf("after the cave's end the character stands in world %d", world)
	}
	if snapshot, _ := d.rt.Fortresses.Dungeon(testDivision, fortressTaxTestID); snapshot.Open {
		t.Fatal("the ended cave still reads open")
	}
	d.rt.Selected.Set(testDivision, d.character.Name, fortressTaxTestNPC)
	if got := dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID); len(got) != 3 || got[1] != 1 {
		t.Fatalf("second creation = %x, want accepted", got)
	}
}
