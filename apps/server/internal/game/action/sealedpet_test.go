/*
===========================================================================

sealedpet_test.go - a sealed helmet inside a pet at the doors

The helmet seal closes the pet bag itself while it is on (the transfer
refuses, halloween_seal_test.go), so a sealed helmet can only ride in a
pet that was loaded while the seal was off - the stock the door
judgments exist for. The trade doors refuse that pet by the trade rule
(#4491); the guild warehouse judged only the forge's bound mark, so
the same pet deposited and another member withdrew it, seal or not.
This file holds all three doors to the one answer: with the seal on,
the loaded pet stays where it is; with the seal off, the whole chain
works and the refusal is the seal alone.

===========================================================================
*/

package action

import (
	"bytes"
	"path/filepath"
	"testing"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/social/guild"
	"opensro.online/server/internal/game/world/simulation"
)

// sealedPetHelmetCodename is one of the eight sealed event helmets:
// natively tradeable (canTrade 1), refused by the seal alone.
const sealedPetHelmetCodename = "ITEM_ETC_E071030_M_EGHEAD"

/*
================
sealedPetGuildFixture

A store-backed pair of guild members at a guild manager: the master
holds a pickup-pet summoner and a sealed event helmet.
================
*/
func sealedPetGuildFixture(t *testing.T) (*Runtime, *enterworld.Character, *enterworld.Character, cosTestItemSource) {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "authority")
	authority, err := store.Open(dir, store.Options{DefaultSkills: doorSkillSeeder})
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(authority.Close)

	refs := testCosSource(testItems())
	refs.staticItemSource["SUMMON_PICKUP"] = &enterworld.ItemRef{
		Codename: "SUMMON_PICKUP", RefObjID: 901, TypeIDs: [4]int64{3, 2, 1, 2}, Country: 3,
		AssociatedCharacterCodename: "PICKUP",
		NativeFields: enterworld.NewNativeFields(map[string]float64{
			"canUse": 1, "canTrade": 1, "itemParam1_29c": 60, "canBorrow": 255, "keepingFee": 0}),
	}
	refs.characters["PICKUP"] = &enterworld.CharacterRef{
		Codename: "PICKUP", RefObjID: 951, TidWord: 0x1c6 | 4<<11,
		Level: 1, MaxHP: 100, RunSpeed: 60, WalkSpeed: 20, Scale: 100, InventoryCapacity: 28,
	}
	refs.staticItemSource[sealedPetHelmetCodename] = &enterworld.ItemRef{
		Codename: sealedPetHelmetCodename, RefObjID: 23455, TypeIDs: [4]int64{3, 1, 13, 0},
		NativeFields: enterworld.NewNativeFields(map[string]float64{
			"maxStack": 1, "canTrade": 1, "canSell": 1, "canBorrow": 255}),
	}

	master := testCharacter()
	level := int64(5)
	master.Level, master.MaxLevel = &level, &level
	master.MissionInventory = []enterworld.InventoryRow{
		{Slot: 20, RefObjID: 23455, Codename: sealedPetHelmetCodename,
			TypeFlags: wire.PackTypeFlags(3, 1, 13, 0), StackCount: 1},
		{Slot: 23, RefObjID: 901, Codename: "SUMMON_PICKUP",
			TypeFlags: refs.staticItemSource["SUMMON_PICKUP"].TypeFlags(), StackCount: 1},
	}
	member := testCharacter()
	member.ID, member.Name, member.MissionInventory = 4, "Member", nil
	member.Level, member.MaxLevel = &level, &level
	if err := authority.CreateCharacter(testDivision, "master-account", master); err != nil {
		t.Fatalf("CreateCharacter(master): %v", err)
	}
	if err := authority.CreateCharacter(testDivision, "member-account", member); err != nil {
		t.Fatalf("CreateCharacter(member): %v", err)
	}
	var a, b *enterworld.Character
	for _, c := range authority.Characters().CharactersForDivision(testDivision) {
		switch c.Name {
		case master.Name:
			a = c
		case member.Name:
			b = c
		}
	}
	if a == nil || b == nil {
		t.Fatal("fixture characters not in the authority")
	}

	skills := staticSkillSource{}
	for _, id := range []uint32{1, 2, 40, 70, 7127, 7128, 7129, 7909, 7910, 8454, 9069, 9606, 9970} {
		skills[id] = enterworld.SkillRow{ID: id}
	}
	deps := &enterworld.Deps{
		Characters: authority.Characters(),
		Items:      refs,
		Skills:     skills,
		Guilds:     authority.Guilds(),
	}
	deps.MutateCharacter = func(c *enterworld.Character, label string, fn func()) {
		authority.MutateCharacter(c, label, fn)
	}
	deps.MutateCharacters = authority.MutateCharacters
	deps.UpdateCharacters = authority.UpdateCharacters
	rt := NewRuntime(deps, nil)
	clock := &fakeClock{now: time.UnixMilli(1_000_000)}
	rt.Now = clock.Now
	authority.AttachGround(rt.Ground)
	rt.Ground.Restore(authority.GroundSnapshotForRestore())
	rt.PushCharacterFrames = func(string, string, []wire.Frame) {}
	rt.PushDivisionPeerFrames = func(string, string, []wire.Frame) {}

	guilds := authority.Guilds()
	if _, err := guilds.CreateGuild(testDivision, enterworld.GuildRecord{Name: "Sealedpet", Level: 5, GP: 6000},
		enterworld.GuildMemberRecord{CharID: a.ID, JID: 1, Name: a.Name, Grade: 0, PermMask: 0xffffffff,
			FortressRole: guild.FortressRoleCommander}, a); err != nil {
		t.Fatalf("CreateGuild: %v", err)
	}
	guildID, _ := guilds.GuildOfCharacter(testDivision, a.ID)
	if _, refusal := guilds.AddGuildMemberAs(testDivision, guildID, a.ID, 0, enterworld.GuildMemberRecord{
		CharID: b.ID, JID: 2, Name: b.Name, Grade: guild.JoinerGrade, PermMask: 0xffffffff}); refusal.Refused() {
		t.Fatalf("fixture join: %v", refusal)
	}

	manager := simulation.NpcDef{ObjectID: guildManagerGid, RefObjID: 7600, Codename: "NPC_EU_GUILD",
		AuthoredSpawn: true, Spawn: simulation.SeedWorldState(a).Spawn}
	manager.Services = simulation.ResolveNpcServices(manager)
	rt.NpcRoster = []simulation.NpcDef{manager}
	rt.NpcSpawn.Enabled = true
	rt.BindPetSession(testDivision, a, 101)
	rt.BindPetSession(testDivision, b, 102)
	return rt, a, b, refs
}

/*
================
sealPetDoorOn

Turn the helmet seal on at the fixture runtime, as its own switch
does on a live shard.
================
*/
func sealPetDoorOn(t *testing.T, rt *Runtime) {
	t.Helper()
	t.Setenv(progression.EnvHalloweenHelmetSeal, "on")
	rt.HalloweenHelmetSeal = progression.HalloweenHelmetSealFromEnv()
	if !rt.HalloweenHelmetSeal.Enabled() {
		t.Fatal("the seal did not turn on")
	}
}

/*
================
loadSealedPetAndDismiss

With the seal off the helmet rides into the pet's bag over the wire
and the pet is dismissed: the legacy stock every door below judges.
================
*/
func loadSealedPetAndDismiss(t *testing.T, rt *Runtime, c *enterworld.Character, refs cosTestItemSource) {
	t.Helper()
	loadPetAndDismiss(t, rt, c, refs, 20)
	row := bagRowByCodename(c, "SUMMON_PICKUP")
	if row == nil || row.Summon == nil || row.Summon.Container == nil ||
		len(row.Summon.Container.Rows) != 1 || row.Summon.Container.Rows[0].Codename != sealedPetHelmetCodename {
		t.Fatalf("the dismissed pet carries %+v", row)
	}
}

/*
================
TestSealedHelmetInsideAPetStaysOffTheExchangeTable
================
*/
func TestSealedHelmetInsideAPetStaysOffTheExchangeTable(t *testing.T) {
	rt, a, b, refs := sealedPetGuildFixture(t)

	loadSealedPetAndDismiss(t, rt, a, refs)

	// The seal on: the table refuses the loaded pet, though the
	// helmet's own row is natively tradeable.
	sealPetDoorOn(t, rt)
	openTradeExchange(t, rt, a, b)
	put := rt.HandleItemMove(testDivision, a, []byte{wire.MoveTypeExchangePut, 23})
	if len(put.Frames) != 1 || !bytes.Equal(put.Frames[0].Payload, []byte{2, wire.ExchangeErrCannotTrade}) {
		t.Fatalf("exchange put of a sealed-loaded pet = %+v, want the cannot-trade refusal", put.Frames)
	}
	if bagRowByCodename(a, "SUMMON_PICKUP") == nil {
		t.Fatal("the refused put took the pet off the seller")
	}
	if bagRowByCodename(b, "SUMMON_PICKUP") != nil {
		t.Fatal("the buyer holds the pet after the refusal")
	}

	// The seal off: the same pet crosses and the buyer takes the
	// helmet out, so the refusal above is the seal alone.
	rt.HalloweenHelmetSeal = progression.HalloweenHelmetSeal{}
	put = rt.HandleItemMove(testDivision, a, []byte{wire.MoveTypeExchangePut, 23})
	if len(put.Frames) != 1 || put.Frames[0].Payload[0] != 1 {
		t.Fatalf("exchange put of the unsealed-loaded pet = %+v", put.Frames)
	}
	rt.HandleExchangeConfirm(testDivision, a, nil)
	rt.HandleExchangeConfirm(testDivision, b, nil)
	rt.HandleExchangeApprove(testDivision, a, nil)
	rt.HandleExchangeApprove(testDivision, b, nil)
	pet := bagRowByCodename(b, "SUMMON_PICKUP")
	if pet == nil {
		t.Fatalf("the buyer holds no pet after the swap: %+v", b.MissionInventory)
	}
	useSummonerFixture(t, rt, b, uint8(pet.Slot), refs.staticItemSource["SUMMON_PICKUP"])
	r := trade(t, rt, b, wire.ItemMoveRequest{
		MovementType: wire.MoveTypeCosToPlayer, CosGID: summonedPetGID(t, b), SourceSlot: 0, DestSlot: 20})
	if len(r.Frames) == 0 || r.Frames[0].Payload[0] != 1 {
		t.Fatalf("buyer taking the helmet out of the pet = %+v", r.Frames)
	}
	if bagRowByCodename(b, sealedPetHelmetCodename) == nil {
		t.Fatalf("the buyer's bag holds %+v", b.MissionInventory)
	}
}

/*
================
TestSealedHelmetInsideAPetNeverReachesTheGuildWarehouse
================
*/
func TestSealedHelmetInsideAPetNeverReachesTheGuildWarehouse(t *testing.T) {
	rt, a, b, refs := sealedPetGuildFixture(t)

	loadSealedPetAndDismiss(t, rt, a, refs)

	// The seal on: the guild door refuses the loaded pet with the
	// bound row's own code, and nothing reaches the chest.
	sealPetDoorOn(t, rt)
	openBoundPetGuildWarehouse(t, rt, a)
	res := rt.applyGuildStorageMove(testDivision, a, wire.ItemMoveRequest{
		MovementType: wire.MoveTypeGuildStorageDeposit, SourceSlot: 23, DestSlot: 0, NpcGID: guildManagerGid})
	if len(res.Frames) != 1 || !bytes.Equal(res.Frames[0].Payload, []byte{2, errCodeInvalidStorageTarget}) {
		t.Fatalf("guild deposit of a sealed-loaded pet = %+v, want the storage-target refusal", res.Frames)
	}
	if bagRowByCodename(a, "SUMMON_PICKUP") == nil {
		t.Fatal("the refused deposit took the pet out of the master's bag")
	}
	list := rt.HandleGuildStorageList(testDivision, a, wire.NewWriter(4).U32(guildManagerGid).Payload())
	for _, frame := range list.Frames {
		if frame.Opcode == wire.OpGuildStorageList && (len(frame.Payload) < 2 || frame.Payload[1] != 0) {
			t.Fatalf("the guild chest holds rows after the refusal: %x", frame.Payload)
		}
	}

	// The seal off: the same pet deposits, another member withdraws
	// it and takes the helmet out.
	rt.HalloweenHelmetSeal = progression.HalloweenHelmetSeal{}
	res = rt.applyGuildStorageMove(testDivision, a, wire.ItemMoveRequest{
		MovementType: wire.MoveTypeGuildStorageDeposit, SourceSlot: 23, DestSlot: 0, NpcGID: guildManagerGid})
	if len(res.Frames) == 0 || res.Frames[0].Payload[0] != 1 {
		t.Fatalf("guild deposit of the unsealed-loaded pet = %+v", res.Frames)
	}
	if bagRowByCodename(a, "SUMMON_PICKUP") != nil {
		t.Fatal("the admitted deposit left the pet in the master's bag")
	}
	rt.HandleGuildStorageClose(testDivision, a, wire.NewWriter(4).U32(guildManagerGid).Payload())
	openBoundPetGuildWarehouse(t, rt, b)
	res = rt.applyGuildStorageMove(testDivision, b, wire.ItemMoveRequest{
		MovementType: wire.MoveTypeGuildStorageWithdraw, SourceSlot: 0, DestSlot: 20, NpcGID: guildManagerGid})
	if len(res.Frames) == 0 || res.Frames[0].Payload[0] != 1 {
		t.Fatalf("member withdraw of the pet = %+v", res.Frames)
	}
	useSummonerFixture(t, rt, b, 20, refs.staticItemSource["SUMMON_PICKUP"])
	r := trade(t, rt, b, wire.ItemMoveRequest{
		MovementType: wire.MoveTypeCosToPlayer, CosGID: summonedPetGID(t, b), SourceSlot: 0, DestSlot: 21})
	if len(r.Frames) == 0 || r.Frames[0].Payload[0] != 1 {
		t.Fatalf("member taking the helmet out of the pet = %+v", r.Frames)
	}
	if bagRowByCodename(b, sealedPetHelmetCodename) == nil {
		t.Fatalf("the member's bag holds %+v", b.MissionInventory)
	}
}

/*
================
TestSealedHelmetInsideASummonedPetNeverReachesTheGuildWarehouse

The pet stays summoned: its live companion record holds the helmet,
and the guild door still refuses its summoner row.
================
*/
func TestSealedHelmetInsideASummonedPetNeverReachesTheGuildWarehouse(t *testing.T) {
	rt, a, _, refs := sealedPetGuildFixture(t)
	useSummonerFixture(t, rt, a, 23, refs.staticItemSource["SUMMON_PICKUP"])
	r := trade(t, rt, a, wire.ItemMoveRequest{
		MovementType: wire.MoveTypePlayerToCos, CosGID: summonedPetGID(t, a), SourceSlot: 20, DestSlot: 0})
	if len(r.Frames) == 0 || r.Frames[0].Payload[0] != 1 {
		t.Fatalf("bag-to-pet move refused: %+v", r.Frames)
	}
	sealPetDoorOn(t, rt)
	openBoundPetGuildWarehouse(t, rt, a)
	res := rt.applyGuildStorageMove(testDivision, a, wire.ItemMoveRequest{
		MovementType: wire.MoveTypeGuildStorageDeposit, SourceSlot: 23, DestSlot: 0, NpcGID: guildManagerGid})
	if len(res.Frames) != 1 || !bytes.Equal(res.Frames[0].Payload, []byte{2, errCodeInvalidStorageTarget}) {
		t.Fatalf("guild deposit of a summoned sealed-loaded pet = %+v, want the storage-target refusal", res.Frames)
	}
	if bagRowByCodename(a, "SUMMON_PICKUP") == nil {
		t.Fatal("the refused deposit took the summoner row out of the master's bag")
	}
}

/*
================
TestSealedLoadedPetStaysInTheGuildChest

A pet deposited while the seal was off is refused on the way out once
the seal is on: the withdraw judges the load as it stands, and the
row stays the guild's until the seal lifts.
================
*/
func TestSealedLoadedPetStaysInTheGuildChest(t *testing.T) {
	rt, a, b, refs := sealedPetGuildFixture(t)

	loadSealedPetAndDismiss(t, rt, a, refs)
	openBoundPetGuildWarehouse(t, rt, a)
	res := rt.applyGuildStorageMove(testDivision, a, wire.ItemMoveRequest{
		MovementType: wire.MoveTypeGuildStorageDeposit, SourceSlot: 23, DestSlot: 0, NpcGID: guildManagerGid})
	if len(res.Frames) == 0 || res.Frames[0].Payload[0] != 1 {
		t.Fatalf("guild deposit while the seal is off = %+v", res.Frames)
	}
	rt.HandleGuildStorageClose(testDivision, a, wire.NewWriter(4).U32(guildManagerGid).Payload())

	// The seal turns on with the pet already in the chest: a member
	// asking for it is refused, and nothing moves.
	sealPetDoorOn(t, rt)
	openBoundPetGuildWarehouse(t, rt, b)
	res = rt.applyGuildStorageMove(testDivision, b, wire.ItemMoveRequest{
		MovementType: wire.MoveTypeGuildStorageWithdraw, SourceSlot: 0, DestSlot: 20, NpcGID: guildManagerGid})
	if len(res.Frames) != 1 || !bytes.Equal(res.Frames[0].Payload, []byte{2, errCodeInvalidStorageTarget}) {
		t.Fatalf("guild withdraw of a sealed-loaded pet = %+v, want the storage-target refusal", res.Frames)
	}
	if bagRowByCodename(b, "SUMMON_PICKUP") != nil {
		t.Fatal("the refused withdraw took the pet out of the chest")
	}

	// The seal off again: the same pet withdraws as always.
	rt.HalloweenHelmetSeal = progression.HalloweenHelmetSeal{}
	res = rt.applyGuildStorageMove(testDivision, b, wire.ItemMoveRequest{
		MovementType: wire.MoveTypeGuildStorageWithdraw, SourceSlot: 0, DestSlot: 20, NpcGID: guildManagerGid})
	if len(res.Frames) == 0 || res.Frames[0].Payload[0] != 1 {
		t.Fatalf("guild withdraw once the seal lifts = %+v", res.Frames)
	}
	if bagRowByCodename(b, "SUMMON_PICKUP") == nil {
		t.Fatal("the admitted withdraw left the pet in the chest")
	}
}
