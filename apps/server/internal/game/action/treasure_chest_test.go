/*
===========================================================================

treasure_chest_test.go - a Treasure Rush chest's destruction

Port-only, custom (SRO_SERVER_MISSIONS). A destroyed chest pays its
contents, once, to the player credited with the final hit, reserved to
that player alone (no item-share member takes them, the pickup rotation
never hands them on); it pays nothing native (no experience, no loot
table). A destruction no player landed, or a second answer for one
chest, pays nothing; an item the drop rules refuse is dropped from the
chest. The chest's Activity Honor goes to the winner after the door.
The event's table is checked against the same rules.

===========================================================================
*/
package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/social/party"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// treasureTestReservation is the event's nominal reservation.
const treasureTestReservation = 60 * time.Second

/*
================
TestTreasureChestPaysItsWinnerOnceAndNothingNative
================
*/
func TestTreasureChestPaysItsWinnerOnceAndNothingNative(t *testing.T) {
	rt, clock, killer, mob := newCombatTestRuntime(t, 100)
	mob.Ref.TreasureChest = monster.TreasureGolden
	rt.deps.ItemReferences().(staticItemSource)["ITEM_ETC_HP_POTION_01"] = testItems()["ITEM_ETC_HP_POTION_01"]
	gid := enterworld.ObjectIDForCharacter(killer)
	impact := simulation.MonsterDamageResult{Fatal: true, Instance: mob,
		Contributions: []simulation.MonsterContribution{{CreditGID: gid, Damage: mob.EffectiveMaxHP()}}}
	var granted int64
	rt.UpdateExperience = func(character *enterworld.Character, exp, skillExp int64, _ uint32) ([]wire.Frame, bool) {
		granted += exp + skillExp
		return nil, true
	}
	var kills []TreasureChestKill
	rt.TreasureChestDestroyed = func(kill TreasureChestKill) TreasureChestReward {
		kills = append(kills, kill)
		if len(kills) > 1 {
			return TreasureChestReward{}
		}
		return TreasureChestReward{Reservation: treasureTestReservation, Items: []loot.DropItem{
			{Codename: "ITEM_ETC_HP_POTION_01", Count: 3, Assigned: true},
			{Codename: "ITEM_NOT_IN_THE_CATALOG", Count: 1, Assigned: true},
		}}
	}
	roster := rt.monsterRewardRoster(testDivision, killer, clock.NowMs())
	result := rt.settleMonsterInsideDoor(testDivision, killer, roster, impact, monster.Pose{}, clock.NowMs())
	if granted != 0 {
		t.Fatalf("a chest granted %d experience", granted)
	}
	if len(kills) != 1 || kills[0].Winner != killer.Name || kills[0].Gid != mob.Gid {
		t.Fatalf("the event was told %+v", kills)
	}
	if len(result.drops) != 1 {
		t.Fatalf("drops = %+v, want the one valid potion stack", result.drops)
	}
	drop := result.drops[0]
	if drop.Codename != "ITEM_ETC_HP_POTION_01" || drop.StackCount != 3 || drop.OwnerJID != gid || !drop.OwnerExclusive ||
		!drop.OwnerUntil.Equal(clock.Now().Add(treasureTestReservation)) {
		t.Fatalf("drop = %+v", drop)
	}
	again := rt.settleMonsterInsideDoor(testDivision, killer, roster, impact, monster.Pose{}, clock.NowMs())
	if len(again.drops) != 0 || len(kills) != 2 {
		t.Fatalf("a second answer paid %+v", again.drops)
	}
	nobody := rt.settleMonsterInsideDoor(testDivision, nil, roster, impact, monster.Pose{}, clock.NowMs())
	if len(nobody.drops) != 0 || kills[2].Winner != "" {
		t.Fatalf("a destruction no player landed paid %+v (told %+v)", nobody.drops, kills[2])
	}
}

/*
================
TestTreasureChestPaysItsWinnersHonorAfterTheDoor

The chest's Activity Honor is planned inside the door, under the server
mission source and the chest's own reference, and credited after it to
the winner alone; a chest with no honor, or no winner, credits nothing.
================
*/
func TestTreasureChestPaysItsWinnersHonorAfterTheDoor(t *testing.T) {
	rt, clock, killer, mob := newCombatTestRuntime(t, 100)
	mob.Ref.TreasureChest = monster.TreasureBronze
	awards := &fakeHonorAwards{}
	rt.HonorAwards = awards
	gid := enterworld.ObjectIDForCharacter(killer)
	impact := simulation.MonsterDamageResult{Fatal: true, Instance: mob,
		Contributions: []simulation.MonsterContribution{{CreditGID: gid, Damage: mob.EffectiveMaxHP()}}}
	reward := TreasureChestReward{Honor: 1, HonorRef: "treasure-rush:tr7:3"}
	rt.TreasureChestDestroyed = func(TreasureChestKill) TreasureChestReward { return reward }
	roster := rt.monsterRewardRoster(testDivision, killer, clock.NowMs())
	settle := func(actor *enterworld.Character) {
		result := rt.settleMonsterInsideDoor(testDivision, actor, roster, impact, monster.Pose{}, clock.NowMs())
		if len(awards.awards) != 0 {
			t.Fatalf("honor credited inside the door: %+v", awards.awards)
		}
		rt.payNasrunUniqueHonor(actor, &result, clock.NowMs())
	}
	settle(killer)
	want := honor.Award{CharacterID: killer.ID, Source: honor.SourceServerMission, Ref: "treasure-rush:tr7:3", Points: 1, Unranked: true}
	if len(awards.awards) != 1 || awards.awards[0] != want {
		t.Fatalf("awards = %+v, want %+v", awards.awards, want)
	}
	awards.awards = nil
	settle(nil)
	reward.Honor = 0
	settle(killer)
	if len(awards.awards) != 0 {
		t.Fatalf("no winner or no honor credited %+v", awards.awards)
	}
}

/*
================
exclusiveGoldAt

A drop reserved to owner alone, as a chest's are.
================
*/
func exclusiveGoldAt(rt *Runtime, clock *fakeClock, character *enterworld.Character, owner uint32) grounditem.Item {
	spawn := simulation.SeedWorldState(character).Spawn
	drop := PlanGoldDrop(GoldHeapRef{RefObjID: 62, Codename: "ITEM_ETC_GOLD_02", Tid1: 3, Tid2: 3, Tid3: 5, Tid4: 2},
		777, spawn, "chest", clock.Now())
	drop.OwnerJID, drop.OwnerUntil, drop.OwnerExclusive = owner, clock.Now().Add(treasureTestReservation), true
	return rt.Ground.Add(testDivision, drop)
}

/*
================
TestTreasureChestDropsRefuseThePartyShare

An item-share member may take a member's ordinary reserved drop, never
a chest's; the winner takes it, and once the reservation ends anyone
does.
================
*/
func TestTreasureChestDropsRefuseThePartyShare(t *testing.T) {
	character := testCharacter()
	rt, clock := newTestRuntime(character, testItems())
	rt.CanPickupOwnedDrop = itemSharePartyWith(t, character, 100099).CanPickupOwnedDrop
	drop := exclusiveGoldAt(rt, clock, character, 100099)
	result := rt.HandleTargetInteract(testDivision, character, wire.TargetInteract{Gid: drop.Gid}.Encode())
	if want := wire.EncodeItemMoveError(wire.ErrCodeLockedByOther); len(result.Frames) == 0 || !bytes.Equal(result.Frames[0].Payload, want) {
		t.Fatalf("a party member took the winner's chest drop: %+v", result.Frames)
	}
	if rt.Ground.Count(testDivision) != 1 {
		t.Fatal("the refused pickup removed the drop")
	}
	rt.TickHook()(clock.At(treasureTestReservation).UnixMilli())
	result = rt.HandleTargetInteract(testDivision, character, wire.TargetInteract{Gid: drop.Gid}.Encode())
	assertOpcodes(t, result.Frames, wire.OpPickupAnim,
		wire.OpItemMoveResponse, wire.OpPointsUpdate, wire.OpObjectDespawn, wire.OpActionState)
}

/*
================
TestTreasureChestDropsStayWithTheirPicker

The item-share rotation never hands a chest's drop to another member.
================
*/
func TestTreasureChestDropsStayWithTheirPicker(t *testing.T) {
	rt, _, picker, _, _ := sharedPickupFixture(t)
	potion := grounditem.Item{Codename: "ITEM_ETC_HP_POTION_01", TypeFlags: wire.PackTypeFlags(3, 3, 1, 1), StackCount: 1,
		OwnerJID: enterworld.ObjectIDForCharacter(picker), OwnerExclusive: true}
	for range 4 {
		if got := rt.partyPickupRecipient(testDivision, picker, potion, rt.Now().UnixMilli()); got != picker {
			t.Fatalf("the rotation handed the chest's drop to %s", got.Name)
		}
	}
}

/*
================
TestTreasureItemCheck

The event's table meets the drop rules: an unknown item, a quantity over
the piles one pick may land, and an item the rules refuse are each
refused.
================
*/
func TestTreasureItemCheck(t *testing.T) {
	rt, _ := newTestRuntime(testCharacter(), testItems())
	if err := rt.CheckTreasureItem("ITEM_ETC_HP_POTION_01", 50); err != nil {
		t.Fatalf("a full stack of potions: %v", err)
	}
	if err := rt.CheckTreasureItem("ITEM_ETC_HP_POTION_01", 50*TreasurePilesMax); err != nil {
		t.Fatalf("a quantity that lands as %d stacks: %v", TreasurePilesMax, err)
	}
	if err := rt.CheckTreasureItem("ITEM_ETC_HP_POTION_01", 50*TreasurePilesMax+1); err == nil {
		t.Fatal("a quantity over the piles a pick may land was accepted")
	}
	if err := rt.CheckTreasureItem("ITEM_NOT_IN_THE_CATALOG", 1); err == nil {
		t.Fatal("an unknown item was accepted")
	}
	elixir := "ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_B"
	rt.deps.ItemReferences().(staticItemSource)[elixir] = &enterworld.ItemRef{RefObjID: 9001, Codename: elixir,
		TypeIDs: [4]int64{3, 3, 10, 1}, NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": 50})}
	if err := rt.CheckTreasureItem(elixir, 1); err != nil {
		t.Fatalf("an elixir while elixir drops are on: %v", err)
	}
	t.Setenv(progression.EnvElixirDropsOff, "on")
	rt.ElixirDrops = progression.ElixirDropsFromEnv()
	if err := rt.CheckTreasureItem(elixir, 1); err == nil {
		t.Fatal("an elixir was accepted while the shard keeps elixirs out of drops")
	}
}

/*
================
TestTreasureChestDropsRefuseAMembersPet

A party member's grab pet never takes the winner's chest drop, even with
item share on; the winner's own pet takes it.
================
*/
func TestTreasureChestDropsRefuseAMembersPet(t *testing.T) {
	rt, picker, peer, _ := topDamagerPetFixture(t, party.PartyOptionItemShare)
	gid, _ := enterworld.CosObjectIDForCharacter(picker)
	pose := rt.PetPresentation(testDivision, picker.Name).World.Spawn
	potion := picker.MissionInventory[0]
	drop := func(owner *enterworld.Character) grounditem.Item {
		return rt.Ground.Add(testDivision, grounditem.Item{RefObjID: potion.RefObjID, Codename: potion.Codename,
			TypeFlags: potion.TypeFlags, StackCount: 1, OwnerJID: enterworld.ObjectIDForCharacter(owner), DroppedAt: rt.Now(),
			OwnerUntil: rt.Now().Add(treasureTestReservation), OwnerExclusive: true,
			Position: grounditem.Point{RegionID: pose.RegionID, X: float32(pose.X), Z: float32(pose.Z)}, Y: float32(pose.Y)})
	}
	pick := func(item grounditem.Item) {
		payload, err := wire.ItemMoveRequest{MovementType: wire.MoveTypeCosPickup, CosGID: gid, GroundGID: item.Gid}.Encode()
		if err != nil {
			t.Fatal(err)
		}
		rt.HandleItemMove(testDivision, picker, payload)
	}
	theirs := drop(peer)
	pick(theirs)
	if _, still := rt.Ground.Get(testDivision, theirs.Gid); !still {
		t.Fatal("a member's pet took the winner's chest drop")
	}
	mine := drop(picker)
	pick(mine)
	if _, still := rt.Ground.Get(testDivision, mine.Gid); still {
		t.Fatal("the winner's own pet did not take the winner's chest drop")
	}
}

/*
================
treasureSingleItem

A non-stackable reward (maxStack 1), as a Draco, a Unicorn or a Gacha
Card.
================
*/
func treasureSingleItem(codename string, canPick float64) *enterworld.ItemRef {
	return &enterworld.ItemRef{RefObjID: 92001, Codename: codename, TypeIDs: [4]int64{3, 3, 21, 1},
		NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": 1, "canPick": canPick})}
}

/*
================
TestTreasureChestSplitsAPickOverItsStack

A pick over its item's stack lands as several ground rows, each within
the stack and each under the same exclusive reservation (owner,
2026-12-22: two Dracos are two items).
================
*/
func TestTreasureChestSplitsAPickOverItsStack(t *testing.T) {
	rt, clock, killer, mob := newCombatTestRuntime(t, 100)
	mob.Ref.TreasureChest = monster.TreasureGolden
	rt.deps.ItemReferences().(staticItemSource)["ITEM_TEST_SINGLE"] = treasureSingleItem("ITEM_TEST_SINGLE", 1)
	gid := enterworld.ObjectIDForCharacter(killer)
	impact := simulation.MonsterDamageResult{Fatal: true, Instance: mob,
		Contributions: []simulation.MonsterContribution{{CreditGID: gid, Damage: mob.EffectiveMaxHP()}}}
	rt.TreasureChestDestroyed = func(TreasureChestKill) TreasureChestReward {
		return TreasureChestReward{Reservation: treasureTestReservation, Items: []loot.DropItem{
			{Codename: "ITEM_TEST_SINGLE", Count: 2, Assigned: true},
		}}
	}
	roster := rt.monsterRewardRoster(testDivision, killer, clock.NowMs())
	result := rt.settleMonsterInsideDoor(testDivision, killer, roster, impact, monster.Pose{}, clock.NowMs())
	if len(result.drops) != 2 {
		t.Fatalf("drops = %+v, want two single items", result.drops)
	}
	for _, drop := range result.drops {
		if drop.Codename != "ITEM_TEST_SINGLE" || drop.StackCount != 1 || drop.OwnerJID != gid || !drop.OwnerExclusive ||
			!drop.OwnerUntil.Equal(clock.Now().Add(treasureTestReservation)) {
			t.Fatalf("drop = %+v", drop)
		}
	}
}

/*
================
TestTreasureItemCheckRefusesWhatNobodyPicks

An item authored canPick 0 would lie on the ground for nobody, so the
table refuses it; the Gacha Card is such an item, pickable only while
SRO_UNIQUE_POP_TICKET puts cards on the ground (groundItemPickable).
================
*/
func TestTreasureItemCheckRefusesWhatNobodyPicks(t *testing.T) {
	rt, _ := newTestRuntime(testCharacter(), testItems())
	items := rt.deps.ItemReferences().(staticItemSource)
	items["ITEM_TEST_UNPICKABLE"] = treasureSingleItem("ITEM_TEST_UNPICKABLE", 0)
	items[gacha.CardCodename] = treasureSingleItem(gacha.CardCodename, 0)
	if err := rt.CheckTreasureItem("ITEM_TEST_UNPICKABLE", 1); err == nil {
		t.Fatal("an item nobody may pick up was accepted")
	}
	if err := rt.CheckTreasureItem(gacha.CardCodename, 2); err == nil {
		t.Fatal("a Gacha Card was accepted while no card may be picked up")
	}
	rt.UniqueRules = progression.UniqueRules{PopTicket: true}
	if err := rt.CheckTreasureItem(gacha.CardCodename, 2); err != nil {
		t.Fatalf("two Gacha Cards while cards may be picked up: %v", err)
	}
}

/*
================
TestTreasureChestCardsBindToTheirPicker

A chest's Gacha Card goes the way of every ground card: the winner and
the winner's pet take it, and it binds to the character at receipt
while SRO_GACHA_EARN_SOURCES runs (pickupItem).
================
*/
func TestTreasureChestCardsBindToTheirPicker(t *testing.T) {
	rt, picker, _, _ := topDamagerPetFixture(t, party.PartyOptionItemShare)
	rt.UniqueRules = progression.UniqueRules{PopTicket: true}
	rt.GachaEarnSources = true
	card := treasureSingleItem(gacha.CardCodename, 0)
	rt.deps.ItemReferences().(cosTestItemSource).staticItemSource[gacha.CardCodename] = card
	gid, _ := enterworld.CosObjectIDForCharacter(picker)
	pose := rt.PetPresentation(testDivision, picker.Name).World.Spawn
	drop := rt.Ground.Add(testDivision, grounditem.Item{RefObjID: card.RefObjID, Codename: card.Codename,
		TypeFlags: card.TypeFlags(), StackCount: 1, OwnerJID: enterworld.ObjectIDForCharacter(picker), DroppedAt: rt.Now(),
		OwnerUntil: rt.Now().Add(treasureTestReservation), OwnerExclusive: true,
		Position: grounditem.Point{RegionID: pose.RegionID, X: float32(pose.X), Z: float32(pose.Z)}, Y: float32(pose.Y)})
	payload, err := wire.ItemMoveRequest{MovementType: wire.MoveTypeCosPickup, CosGID: gid, GroundGID: drop.Gid}.Encode()
	if err != nil {
		t.Fatal(err)
	}
	rt.HandleItemMove(testDivision, picker, payload)
	if _, still := rt.Ground.Get(testDivision, drop.Gid); still {
		t.Fatal("the winner's pet did not take the chest's card")
	}
	for _, row := range picker.ActiveCOS.Container.Rows {
		if row.Codename == gacha.CardCodename && !row.CharacterBound {
			t.Fatalf("the chest's card reached the pet bag unbound: %+v", row)
		}
	}
	if !treasureCardHeld(picker) {
		t.Fatal("the chest's card is in no bag")
	}
}

/*
================
treasureCardHeld

Whether a Gacha Card sits in the character's or its pet's bag.
================
*/
func treasureCardHeld(c *enterworld.Character) bool {
	for _, row := range c.ActiveCOS.Container.Rows {
		if row.Codename == gacha.CardCodename {
			return true
		}
	}
	for _, row := range c.MissionInventory {
		if row.Codename == gacha.CardCodename {
			return true
		}
	}
	return false
}
