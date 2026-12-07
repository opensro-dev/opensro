/*
===========================================================================

fortress_services_test.go - the visible-service filter over the wire

The tax fixture's holding guild beside fortress NPCs of each service:
staff services refuse the holder until hired and refuse everyone else
even then; the manager's doorless reads serve the holder and its
allies only while the fortress is held (#5316).

===========================================================================
*/
package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
seedFortressStaff

Stands the given hired-staff bits on the stored fortress row and
restores the runtime authority from the store, as a hire would leave
them.
================
*/
func seedFortressStaff(t *testing.T, d *doorRuntime, bits uint8) {
	t.Helper()
	store := d.authority.Fortresses()
	rows, _, err := store.FortressState(testDivision)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, row := range rows {
		if row.FortressID != fortressTaxTestID {
			continue
		}
		row.StaffFlags = bits
		if err := store.SaveFortress(testDivision, row); err != nil {
			t.Fatal(err)
		}
		found = true
	}
	if !found {
		t.Fatalf("no stored fortress %d", fortressTaxTestID)
	}
	if err := d.rt.Fortresses.Restore(testDivision, store); err != nil {
		t.Fatal(err)
	}
}

/*
================
fortressServiceFixture

The tax fixture with the NPC offering the given services instead of
the manager's.
================
*/
func fortressServiceFixture(t *testing.T, services ...uint8) *doorRuntime {
	t.Helper()
	d := fortressTaxFixture(t)
	d.rt.NpcRoster[0].Services = simulation.NpcServices(0)
	for _, service := range services {
		d.rt.NpcRoster[0].Services = d.rt.NpcRoster[0].Services.With(service)
	}
	return d
}

/*
================
fortressServiceRequest

One fortress interaction request against the fixture NPC.
================
*/
func fortressServiceRequest(action uint8, withFortress bool) []byte {
	w := wire.NewWriter(9).U32(fortressTaxTestNPC).U8(action)
	if withFortress {
		w.U32(fortressTaxTestID)
	}
	return w.Payload()
}

/*
================
standInFortressWorld

Stands the viewer in the Jangan fortress world, whose definition the
catalogue binds to fortress 1, so a request naming no fortress
resolves its record.
================
*/
func standInFortressWorld(c *enterworld.Character) {
	packed := uint32(instance.Pack(2, 1))
	c.World = &domain.CharacterWorld{PackedInstance: &packed}
}

/*
================
assertFortressRefused
================
*/
func assertFortressRefused(t *testing.T, out OpResult, action uint8) {
	t.Helper()
	want := []byte{action, 2, fortressErrInvalid}
	if len(out.Frames) != 1 || out.Frames[0].Opcode != opFortressInteractionResult || !bytes.Equal(out.Frames[0].Payload, want) {
		t.Fatalf("action %d reply = %+v, want refusal %x", action, out.Frames, want)
	}
}

/*
================
assertFortressServed
================
*/
func assertFortressServed(t *testing.T, out OpResult, action uint8) {
	t.Helper()
	reply := forgeReply(t, out)
	if len(reply) < 2 || reply[0] != action || reply[1] != 1 {
		t.Fatalf("action %d reply = %x, want a success answer", action, reply)
	}
}

/*
================
TestFortressStaffServicesRefuseTheUnhiredHolder
================
*/
func TestFortressStaffServicesRefuseTheUnhiredHolder(t *testing.T) {
	d := fortressServiceFixture(t, simulation.NpcServiceFortressSmith, simulation.NpcServiceFortressTrainer)
	for _, action := range []uint8{siege.ActionSmithQuery, siege.ActionTrainerQuery} {
		out := d.rt.HandleFortressInteraction(testDivision, d.character, fortressServiceRequest(action, true))
		assertFortressRefused(t, out, action)
	}
}

/*
================
TestFortressStaffServicesServeTheHiredHolder
================
*/
func TestFortressStaffServicesServeTheHiredHolder(t *testing.T) {
	d := fortressServiceFixture(t, simulation.NpcServiceFortressSmith, simulation.NpcServiceFortressTrainer)
	seedFortressStaff(t, d, fortressStaffSmithBit|fortressStaffTrainerBit)
	for _, action := range []uint8{siege.ActionSmithQuery, siege.ActionTrainerQuery} {
		out := d.rt.HandleFortressInteraction(testDivision, d.character, fortressServiceRequest(action, true))
		assertFortressServed(t, out, action)
	}
}

/*
================
TestFortressStaffServicesRefuseNonHolders

Hired staff serve the holding guild alone: a foreign guild's member
and a guildless viewer are refused with the same frame.
================
*/
func TestFortressStaffServicesRefuseNonHolders(t *testing.T) {
	for _, membership := range []string{"foreign", "guildless"} {
		t.Run(membership, func(t *testing.T) {
			d := fortressServiceFixture(t, simulation.NpcServiceFortressSmith, simulation.NpcServiceFortressTrainer)
			seedFortressStaff(t, d, fortressStaffSmithBit|fortressStaffTrainerBit)
			viewer := fortressTaxGuest(t, d, membership)
			out := d.rt.HandleFortressInteraction(testDivision, viewer, fortressServiceRequest(siege.ActionSmithQuery, true))
			assertFortressRefused(t, out, siege.ActionSmithQuery)
		})
	}
}

/*
================
TestFortressManagerReadsServeHolderAndAlly

The tax query, the war schedule and the staff panel are the manager
reads without a membership door of their own: while the fortress is
held they serve the holder and, once allied, its union; a foreign
viewer is refused.
================
*/
func TestFortressManagerReadsServeHolderAndAlly(t *testing.T) {
	d := fortressServiceFixture(t, simulation.NpcServiceFortressManager)
	rt := d.rt
	rt.FortressWarDates = func(int64) (time.Time, time.Time) { return time.Time{}, time.Time{} }
	reads := []uint8{siege.ActionTaxQuery, siege.ActionSchedule, siege.ActionStaffQuery}
	for _, action := range reads {
		out := rt.HandleFortressInteraction(testDivision, d.character, fortressServiceRequest(action, true))
		assertFortressServed(t, out, action)
	}
	foreign := fortressTaxGuest(t, d, "foreign")
	for _, action := range reads {
		out := rt.HandleFortressInteraction(testDivision, foreign, fortressServiceRequest(action, true))
		assertFortressRefused(t, out, action)
	}
	holder, _ := rt.Fortresses.Get(testDivision, fortressTaxTestID)
	ally, member := rt.Guilds.GuildOfCharacter(testDivision, foreign.ID)
	if !member {
		t.Fatal("the foreign viewer holds no guild to ally")
	}
	rt.Unions = union.New()
	if _, err := rt.Unions.Join(testDivision, holder.GuildID, ally); err != nil {
		t.Fatal(err)
	}
	for _, action := range reads {
		out := rt.HandleFortressInteraction(testDivision, foreign, fortressServiceRequest(action, true))
		assertFortressServed(t, out, action)
	}
}

/*
================
TestFortressAideEntryServesOnlyTheHiredHolder

The aide entry names no fortress, so the viewer's fortress world
resolves the record: unhired the holder is refused, hired it enters
(the admitted no-op), and a hired fortress still refuses a foreign
viewer standing in the same world.
================
*/
func TestFortressAideEntryServesOnlyTheHiredHolder(t *testing.T) {
	d := fortressServiceFixture(t, simulation.NpcServiceFortressAide)
	rt := d.rt
	rt.Fortresses = fortress.New([]fortress.Catalog{{ID: fortressTaxTestID, CodeName: "FORTRESS_JANGAN"}})
	if err := rt.Fortresses.Restore(testDivision, d.authority.Fortresses()); err != nil {
		t.Fatal(err)
	}
	aide := rt.NpcRoster[0].ObjectID
	standInFortressWorld(d.character)
	standTestNpc(rt, d.character, func(npc simulation.NpcDef) bool { return npc.ObjectID == aide })
	request := fortressServiceRequest(siege.ActionAide, false)
	out := rt.HandleFortressInteraction(testDivision, d.character, request)
	assertFortressRefused(t, out, siege.ActionAide)
	seedFortressStaff(t, d, fortressStaffAideBit)
	if out = rt.HandleFortressInteraction(testDivision, d.character, request); len(out.Frames) != 0 {
		t.Fatalf("the hired holder's aide entry answered: %+v", out.Frames)
	}
	foreign := fortressTaxGuest(t, d, "foreign")
	standInFortressWorld(foreign)
	out = rt.HandleFortressInteraction(testDivision, foreign, request)
	assertFortressRefused(t, out, siege.ActionAide)
}

/*
================
TestFortressOfferedServicesFollowTheFilter

The select answer's talk word follows the reference server's filter:
the first fortress service an NPC carries (manager, aide, smith,
trainer) judges the viewer, and a viewer it does not admit is offered
no service at all - the whole set is cleared, the aide's shop and the
smith's repair with it - so the client opens no talk window. An
admitted viewer keeps the word whole.
================
*/
func TestFortressOfferedServicesFollowTheFilter(t *testing.T) {
	d := fortressServiceFixture(t, simulation.NpcServiceFortressManager)
	rt := d.rt
	rt.Fortresses = fortress.New([]fortress.Catalog{{ID: fortressTaxTestID, CodeName: "FORTRESS_JANGAN"}})
	if err := rt.Fortresses.Restore(testDivision, d.authority.Fortresses()); err != nil {
		t.Fatal(err)
	}
	standInFortressWorld(d.character)
	foreign := fortressTaxGuest(t, d, "foreign")
	standInFortressWorld(foreign)
	manager := simulation.NpcDef{TalkFlags: simulation.NpcTalkFlagFortressManager}
	aide := simulation.NpcDef{TalkFlags: simulation.NpcTalkFlagShop | simulation.NpcTalkFlagFortressAide}
	smith := simulation.NpcDef{TalkFlags: simulation.NpcTalkFlagFortressSmith | simulation.NpcTalkFlagRepair}
	trainer := simulation.NpcDef{TalkFlags: simulation.NpcTalkFlagFortressTrainer}
	official := simulation.NpcDef{TalkFlags: simulation.NpcTalkFlagFortressOfficial}
	cases := []struct {
		name   string
		viewer *enterworld.Character
		npc    simulation.NpcDef
		want   uint32
	}{
		{"holder at the manager", d.character, manager, manager.TalkFlags},
		{"unhired aide", d.character, aide, 0},
		{"unhired smith", d.character, smith, 0},
		{"unhired trainer", d.character, trainer, 0},
		{"foreign at the manager", foreign, manager, 0},
		{"foreign at the official", foreign, official, official.TalkFlags},
	}
	for _, c := range cases {
		if got := rt.fortressOfferedFlags(testDivision, c.viewer, c.npc); got != c.want {
			t.Fatalf("%s offered %#x, want %#x", c.name, got, c.want)
		}
	}
	seedFortressStaff(t, d, fortressStaffAideBit|fortressStaffSmithBit|fortressStaffTrainerBit)
	for _, npc := range []simulation.NpcDef{aide, smith, trainer} {
		if got := rt.fortressOfferedFlags(testDivision, d.character, npc); got != npc.TalkFlags {
			t.Fatalf("hired holder offered %#x, want %#x", got, npc.TalkFlags)
		}
		if got := rt.fortressOfferedFlags(testDivision, foreign, npc); got != 0 {
			t.Fatalf("foreign viewer offered %#x at a hired NPC, want 0", got)
		}
	}
}
