/*
===========================================================================

job_test.go - the job guilds, the job suit's dress timer and job mode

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
	"opensro.online/server/internal/game/world/simulation"
)

const (
	jobTestNpc      uint32 = 3001
	jobTestSuitSlot uint8  = 25
)

/*
================
jobFixture

The test character beside a selected trader guild NPC (NPC_CH_DOCTOR),
holding a trader suit in bag slot 25.
================
*/
func jobFixture(t *testing.T) (*Runtime, *fakeClock, *enterworld.Character) {
	t.Helper()
	c := testCharacter()
	items := testItems()
	suit := &enterworld.ItemRef{RefObjID: 9101, Codename: "ITEM_CH_M_TRADE_TRADER_04", Country: 3,
		TypeIDs: [4]int64{3, 1, 7, 1}, ReqQuadTypes: [4]int64{-1, -1, -1, -1}, RequiredSex: 2,
		Combat: &enterworld.ItemCombatRef{}}
	items[suit.Codename] = suit
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: int64(jobTestSuitSlot),
		RefObjID: suit.RefObjID, Codename: suit.Codename, TypeFlags: suit.TypeFlags(), StackCount: 1})
	rt, clock := newTestRuntime(c, items)
	rt.NpcRoster = []simulation.NpcDef{{ObjectID: jobTestNpc, RefObjID: 3011, Codename: "NPC_CH_DOCTOR", TalkFlags: 1,
		Services:      simulation.NpcServicesForCodename("NPC_CH_DOCTOR"),
		AuthoredSpawn: true, Spawn: simulation.SeedWorldState(c).Spawn}}
	rt.NpcSpawn.Enabled = true
	rt.Selected.Set(testDivision, c.Name, jobTestNpc)
	return rt, clock, c
}

/*
================
TestJobGuildJoinAliasAndWithdraw

Natively level 20 joins the trader guild at its NPC, once; the alias is
checked then taken; withdrawing frees a trader at once.
================
*/
func TestJobGuildJoinAliasAndWithdraw(t *testing.T) {
	rt, _, c := jobFixture(t)
	join := wire.NewWriter(5).U32(jobTestNpc).U8(domain.JobTrader).Payload()
	if out := rt.HandleJobJoin(testDivision, c, join); !bytes.Equal(out.Frames[0].Payload, []byte{2, jobErrLevel}) {
		t.Fatalf("level 1 joined: %x", out.Frames[0].Payload)
	}
	level := int64(20)
	c.Level = &level
	if out := rt.HandleJobJoin(testDivision, c, wire.NewWriter(5).U32(jobTestNpc).U8(domain.JobHunter).Payload()); !bytes.Equal(out.Frames[0].Payload, []byte{2, jobErrNotGuild}) {
		t.Fatalf("the trader guild took a hunter: %x", out.Frames[0].Payload)
	}
	out := rt.HandleJobJoin(testDivision, c, join)
	if !bytes.Equal(out.Frames[0].Payload, []byte{1, domain.JobTrader, 1, 0, 0, 0, 0}) || c.Job.Type != domain.JobTrader {
		t.Fatalf("join = %x, job %+v", out.Frames[0].Payload, c.Job)
	}
	if out := rt.HandleJobJoin(testDivision, c, join); !bytes.Equal(out.Frames[0].Payload, []byte{2, jobErrHasJob}) {
		t.Fatalf("a member joined twice: %x", out.Frames[0].Payload)
	}
	bad := rt.HandleJobAlias(testDivision, c, wire.NewWriter(9).U32(jobTestNpc).U8(jobAliasModeCreate).Str("a").Payload())
	if bad.Frames[0].Payload[0] != 2 || bad.Frames[0].Payload[1] != jobErrAliasRule {
		t.Fatalf("a one-letter alias passed: %x", bad.Frames[0].Payload)
	}
	check := rt.HandleJobAlias(testDivision, c, wire.NewWriter(10).U32(jobTestNpc).U8(jobAliasModeCheck).Str("Merchant").Payload())
	if check.Frames[0].Payload[0] != 1 || c.Job.Alias != "" {
		t.Fatalf("check = %x, alias %q", check.Frames[0].Payload, c.Job.Alias)
	}
	rt.HandleJobAlias(testDivision, c, wire.NewWriter(10).U32(jobTestNpc).U8(jobAliasModeCreate).Str("Merchant").Payload())
	if c.Job.Alias != "Merchant" {
		t.Fatalf("alias %q", c.Job.Alias)
	}
	withdraw := rt.HandleJobWithdraw(testDivision, c, wire.NewWriter(4).U32(jobTestNpc).Payload())
	if !bytes.Equal(withdraw.Frames[0].Payload, []byte{1}) || c.Job != (domain.CharacterJob{}) {
		t.Fatalf("withdraw = %x, job %+v", withdraw.Frames[0].Payload, c.Job)
	}
}

/*
================
TestJobAliasChangeCostsLevelTimesFiftyThousand

Natively a first alias is free; changing one costs level x 50,000 gold
(0xC350), tested before the name and answered 0x4807 short; the check mode
never charges, and a paid change sends the new balance.
================
*/
func TestJobAliasChangeCostsLevelTimesFiftyThousand(t *testing.T) {
	rt, _, c := jobFixture(t)
	level, gold := int64(40), int64(0)
	c.Level, c.Gold = &level, &gold
	c.Job = domain.CharacterJob{Type: domain.JobTrader, Grade: 1}
	alias := func(mode uint8, name string) OpResult {
		return rt.HandleJobAlias(testDivision, c, wire.NewWriter(5+len(name)).U32(jobTestNpc).U8(mode).Str(name).Payload())
	}
	if out := alias(jobAliasModeCreate, "Merchant"); out.Frames[0].Payload[0] != 1 || c.Job.Alias != "Merchant" ||
		len(out.Frames) != 1 || *c.Gold != 0 {
		t.Fatalf("the first alias was not free: %x frames=%d gold=%d", out.Frames[0].Payload, len(out.Frames), *c.Gold)
	}
	const fee = 40 * 50000
	gold = fee - 1
	if out := alias(jobAliasModeCreate, "Peddler"); !bytes.Equal(out.Frames[0].Payload[:2], []byte{2, jobErrNoGold}) ||
		c.Job.Alias != "Merchant" || *c.Gold != fee-1 {
		t.Fatalf("a change short of the fee: %x alias %q gold %d", out.Frames[0].Payload, c.Job.Alias, *c.Gold)
	}
	if out := alias(jobAliasModeCheck, "Peddler"); out.Frames[0].Payload[0] != 1 || *c.Gold != fee-1 {
		t.Fatalf("the check mode charged or refused: %x gold %d", out.Frames[0].Payload, *c.Gold)
	}
	gold = fee + 5
	out := alias(jobAliasModeCreate, "Peddler")
	if out.Frames[0].Payload[0] != 1 || c.Job.Alias != "Peddler" || *c.Gold != 5 {
		t.Fatalf("the paid change: %x alias %q gold %d", out.Frames[0].Payload, c.Job.Alias, *c.Gold)
	}
	if len(out.Frames) != 2 || out.Frames[1].Opcode != wire.OpPointsUpdate ||
		!bytes.Equal(out.Frames[1].Payload, wire.GoldRefresh{Balance: 5}.Encode()) {
		t.Fatalf("no gold refresh after the fee: %+v", out.Frames)
	}
}

/*
================
TestJobSuitDressesAfterTenSeconds

Natively the suit move answers nothing but the dress bar; ten seconds later
the move is carried out and answered. Without an alias it refuses at once.
================
*/
func TestJobSuitDressesAfterTenSeconds(t *testing.T) {
	rt, clock, c := jobFixture(t)
	wear := encodeMove(t, wire.ItemMoveRequest{MovementType: wire.MoveTypeInventory, SourceSlot: jobTestSuitSlot, DestSlot: jobSuitSlot, Quantity: 1})
	c.Job = domain.CharacterJob{Type: domain.JobTrader, Grade: 1}
	if out := rt.HandleItemMove(testDivision, c, wear); out.Frames[0].Opcode != wire.OpItemMoveResponse || out.Frames[0].Payload[1] != jobWearErrNoAlias {
		t.Fatalf("no alias: %+v", out.Frames)
	}
	c.Job.Alias = "Merchant"
	out := rt.HandleItemMove(testDivision, c, wear)
	if len(out.Frames) != 1 || out.Frames[0].Opcode != opJobDressBar || out.Frames[0].Payload[6] != jobDressSeconds {
		t.Fatalf("dress began with %+v", out.Frames)
	}
	if enterworld.DressedJob(c) != 0 {
		t.Fatal("the suit was worn before the timer ended")
	}
	var pushed []wire.Frame
	rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) { pushed = append(pushed, frames...) }
	clock.now = clock.now.Add(jobDressSeconds*time.Second - time.Millisecond)
	rt.advanceJobDresses(clock.NowMs())
	if len(pushed) != 0 {
		t.Fatal("the dress ended early")
	}
	clock.now = clock.now.Add(time.Millisecond)
	rt.advanceJobDresses(clock.NowMs())
	if enterworld.DressedJob(c) != domain.JobTrader || len(pushed) == 0 || pushed[0].Opcode != wire.OpItemMoveResponse || pushed[0].Payload[0] != 1 {
		t.Fatalf("after ten seconds: job %d frames %+v", enterworld.DressedJob(c), pushed)
	}
}

/*
================
TestJobSuitDressCancelsOnMove

A move accepted during the dress bar cancels it: every observer gets the
0x3514 bar clear, the wearer's held item move closes with the silent
refusal, the suit stays in the bag and the timer never fires.
================
*/
func TestJobSuitDressCancelsOnMove(t *testing.T) {
	rt, clock, c := jobFixture(t)
	c.Job = domain.CharacterJob{Type: domain.JobTrader, Grade: 1, Alias: "Merchant"}
	wear := encodeMove(t, wire.ItemMoveRequest{MovementType: wire.MoveTypeInventory, SourceSlot: jobTestSuitSlot, DestSlot: jobSuitSlot, Quantity: 1})
	if out := rt.HandleItemMove(testDivision, c, wear); len(out.Frames) != 1 || out.Frames[0].Opcode != opJobDressBar {
		t.Fatalf("dress began with %+v", out.Frames)
	}
	var own, peers []wire.Frame
	rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) { own = append(own, frames...) }
	rt.PushDivisionPeerFrames = func(_, _ string, frames []wire.Frame) { peers = append(peers, frames...) }
	rt.RetireMoveEffects(testDivision, c.Name, clock.NowMs())
	gid := wire.NewWriter(4).U32(enterworld.ObjectIDForCharacter(c)).Payload()
	if len(own) != 2 || own[0].Opcode != opJobDressCancel || !bytes.Equal(own[0].Payload, gid) ||
		own[1].Opcode != wire.OpItemMoveResponse || !bytes.Equal(own[1].Payload, wire.EncodeItemMoveError(jobDressErrCancelled)) {
		t.Fatalf("wearer got %+v", own)
	}
	if len(peers) != 1 || peers[0].Opcode != opJobDressCancel || !bytes.Equal(peers[0].Payload, gid) {
		t.Fatalf("observers got %+v", peers)
	}
	own, peers = nil, nil
	clock.now = clock.now.Add(jobDressSeconds * time.Second)
	rt.advanceJobDresses(clock.NowMs())
	rt.RetireMoveEffects(testDivision, c.Name, clock.NowMs())
	if enterworld.DressedJob(c) != 0 || len(own) != 0 || len(peers) != 0 {
		t.Fatalf("after the cancel: job %d frames %+v / %+v", enterworld.DressedJob(c), own, peers)
	}
	if _, ok := inventoryRowAt(c, jobTestSuitSlot); !ok {
		t.Fatal("the suit left its bag slot")
	}
}

/*
================
assertJobDressCancelled

Starts a wear on the fixture and hands back the frame captures: the
bar clear goes to the wearer and every observer, the wearer's held
item move closes with the silent refusal, and the suit stays put.
================
*/
func assertJobDressCancelled(t *testing.T, rt *Runtime, c *enterworld.Character, act func()) {
	t.Helper()
	wear := encodeMove(t, wire.ItemMoveRequest{MovementType: wire.MoveTypeInventory, SourceSlot: jobTestSuitSlot, DestSlot: jobSuitSlot, Quantity: 1})
	if out := rt.HandleItemMove(testDivision, c, wear); len(out.Frames) != 1 || out.Frames[0].Opcode != opJobDressBar {
		t.Fatalf("dress began with %+v", out.Frames)
	}
	var own, peers []wire.Frame
	rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) { own = append(own, frames...) }
	rt.PushDivisionPeerFrames = func(_, _ string, frames []wire.Frame) { peers = append(peers, frames...) }
	act()
	gid := wire.NewWriter(4).U32(enterworld.ObjectIDForCharacter(c)).Payload()
	if len(own) != 2 || own[0].Opcode != opJobDressCancel || !bytes.Equal(own[0].Payload, gid) ||
		own[1].Opcode != wire.OpItemMoveResponse || !bytes.Equal(own[1].Payload, wire.EncodeItemMoveError(jobDressErrCancelled)) {
		t.Fatalf("wearer got %+v", own)
	}
	if len(peers) != 1 || peers[0].Opcode != opJobDressCancel || !bytes.Equal(peers[0].Payload, gid) {
		t.Fatalf("observers got %+v", peers)
	}
	if _, ok := inventoryRowAt(c, jobTestSuitSlot); !ok {
		t.Fatal("the suit left its bag slot")
	}
}

/*
================
TestJobSuitDressCancelsOnBattleEntry

Entering battle - striking or being struck - gives up a suit move
still on its dress bar, and the timer never fires.
================
*/
func TestJobSuitDressCancelsOnBattleEntry(t *testing.T) {
	rt, clock, c := jobFixture(t)
	c.Job = domain.CharacterJob{Type: domain.JobTrader, Grade: 1, Alias: "Merchant"}
	assertJobDressCancelled(t, rt, c, func() {
		rt.enterBattleState(testDivision, c, clock.NowMs())
	})
	clock.now = clock.now.Add(jobDressSeconds * time.Second)
	rt.advanceJobDresses(clock.NowMs())
	if enterworld.DressedJob(c) != 0 {
		t.Fatal("the timer fired after the battle entry")
	}
}

/*
================
TestJobSuitDressCancelsOnSkillCommand

A skill command handled during the dress bar gives the suit move up,
whatever becomes of the cast.
================
*/
func TestJobSuitDressCancelsOnSkillCommand(t *testing.T) {
	rt, clock, c := jobFixture(t)
	c.Job = domain.CharacterJob{Type: domain.JobTrader, Grade: 1, Alias: "Merchant"}
	assertJobDressCancelled(t, rt, c, func() {
		rt.HandleTargetInteract(testDivision, c, wire.SkillAction{ActionId: 2}.Encode())
	})
	clock.now = clock.now.Add(jobDressSeconds * time.Second)
	rt.advanceJobDresses(clock.NowMs())
	if enterworld.DressedJob(c) != 0 {
		t.Fatal("the timer fired after the skill command")
	}
}

/*
================
TestJobSuitDressCancelsOnFriendlyHeal

A friend's heal landing on the wearer is a skill result on her: the
reference server's result application clears the suit change on every
player a result lands on, so the bar dies and the suit stays in the
bag even though nothing hostile happened. The heal row is built by
hand so the pin runs without shipped skill data.
================
*/
func TestJobSuitDressCancelsOnFriendlyHeal(t *testing.T) {
	rt, clock, c, _ := newCombatTestRuntime(t, 100000)
	skill := enterworld.SkillRow{
		ID:                  9100,
		Codename:            "TEST_FRIEND_HEAL",
		TargetRequired:      true,
		ActionRange:         150,
		RequiredWeaponKinds: [2]uint8{0xff, 0xff},
		Group:               9100,
		Consumption:         enterworld.SkillConsumption{Pinned: true},
		Heal:                enterworld.SkillHeal{Present: true, HP: 50},
		Targets:             enterworld.SkillTargets{Self: true, Ally: true, Party: true},
	}
	rt.deps.SkillData().(staticSkillSource)[skill.ID] = skill
	c.Skills = append(c.Skills, skill.ID)
	c.CurrentHP, c.CurrentMP = testInt64(40), testInt64(50000)

	suit := &enterworld.ItemRef{RefObjID: 9101, Codename: "ITEM_CH_M_TRADE_TRADER_04", Country: 3,
		TypeIDs: [4]int64{3, 1, 7, 1}, ReqQuadTypes: [4]int64{-1, -1, -1, -1}, RequiredSex: 2,
		Combat: &enterworld.ItemCombatRef{}}
	rt.deps.ItemReferences().(staticItemSource)[suit.Codename] = suit

	m := *c
	m.ID, m.Name = 4, "mate"
	m.CurrentHP, m.CurrentMP = testInt64(1), testInt64(50000)
	m.Job = domain.CharacterJob{Type: domain.JobTrader, Grade: 1, Alias: "Merchant"}
	m.Skills = nil
	m.MissionInventory = append(m.MissionInventory, enterworld.InventoryRow{Slot: int64(jobTestSuitSlot),
		RefObjID: suit.RefObjID, Codename: suit.Codename, TypeFlags: suit.TypeFlags(), StackCount: 1})
	world := *c.World
	spawn := *world.Spawn
	world.Spawn = &spawn
	m.World = &world
	deps := rt.deps.(*enterworld.Deps)
	fixtureCharacters(deps.Characters)[testDivision] = append(
		fixtureCharacters(deps.Characters)[testDivision], &m)
	origin := rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, clock.NowMs())
	rt.Worlds.Update(
		simulation.WorldKey(testDivision, m.Name),
		func() simulation.WorldState { return simulation.SeedWorldState(&m) },
		func(w *simulation.WorldState) { w.Spawn = origin; w.SpawnSet = true },
	)

	wear := encodeMove(t, wire.ItemMoveRequest{MovementType: wire.MoveTypeInventory, SourceSlot: jobTestSuitSlot, DestSlot: jobSuitSlot, Quantity: 1})
	if out := rt.HandleItemMove(testDivision, &m, wear); len(out.Frames) != 1 || out.Frames[0].Opcode != opJobDressBar {
		t.Fatalf("dress began with %+v", out.Frames)
	}
	var own, peers []wire.Frame
	rt.PushCharacterFrames = func(_, name string, frames []wire.Frame) {
		if name == m.Name {
			own = append(own, frames...)
		}
	}
	rt.PushDivisionPeerFrames = func(_, name string, frames []wire.Frame) {
		if name == m.Name {
			peers = append(peers, frames...)
		}
	}

	r := rt.HandleTargetInteract(testDivision, c, wire.SkillAction{
		ActionId: skill.ID, HasTarget: true, TargetGid: enterworld.ObjectIDForCharacter(&m),
	}.Encode())
	if r.DiagnosticRefusal != "" || len(r.Frames) == 0 || r.Frames[0].Payload[0] == 2 {
		t.Fatalf("friendly heal refused %q frames %+v", r.DiagnosticRefusal, r.Frames)
	}
	if *m.CurrentHP <= 1 {
		t.Fatalf("the heal never landed: hp %d", *m.CurrentHP)
	}
	gid := wire.NewWriter(4).U32(enterworld.ObjectIDForCharacter(&m)).Payload()
	if len(own) != 2 || own[0].Opcode != opJobDressCancel || !bytes.Equal(own[0].Payload, gid) ||
		own[1].Opcode != wire.OpItemMoveResponse || !bytes.Equal(own[1].Payload, wire.EncodeItemMoveError(jobDressErrCancelled)) {
		t.Fatalf("wearer got %+v", own)
	}
	if len(peers) != 1 || peers[0].Opcode != opJobDressCancel || !bytes.Equal(peers[0].Payload, gid) {
		t.Fatalf("observers got %+v", peers)
	}
	own, peers = nil, nil
	clock.now = clock.now.Add(jobDressSeconds * time.Second)
	rt.advanceJobDresses(clock.NowMs())
	if enterworld.DressedJob(&m) != 0 || len(own) != 0 || len(peers) != 0 {
		t.Fatalf("after the cancel: job %d frames %+v / %+v", enterworld.DressedJob(&m), own, peers)
	}
	if _, ok := inventoryRowAt(&m, jobTestSuitSlot); !ok {
		t.Fatal("the suit left its bag slot")
	}
}

/*
================
TestThiefDenScrollRefusesAnyoneButADressedThief

Natively THIEFDEN answers 0x186A to anyone not dressed as a thief.
================
*/
func TestThiefDenScrollRefusesAnyoneButADressedThief(t *testing.T) {
	c := testCharacter()
	scroll := &enterworld.ItemRef{RefObjID: 3790, Codename: "ITEM_ETC_SCROLL_RETURN_THIEFDEN_01", Country: 3,
		TypeIDs: [4]int64{3, 3, 3, 1}, ReqQuadTypes: [4]int64{-1, -1, -1, -1}, ReturnDestination: "THIEFDEN",
		ReturnTeleport: "STORE_TD_GATE", NativeFields: enterworld.NewNativeFields(map[string]float64{
			"canUse": 1, "maxStack": 10, "itemParam1_29c": 300000, "itemParam2_2a0": 0})}
	items := testItems()
	items[scroll.Codename] = scroll
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: 26, RefObjID: scroll.RefObjID,
		Codename: scroll.Codename, TypeFlags: scroll.TypeFlags(), StackCount: 1})
	rt, _ := newTestRuntime(c, items)
	assertItemUseRefusedUnchanged(t, rt, c, wire.NewWriter(3).U8(26).U16(scroll.TypeFlags()).Payload(), errCodeThievesOnly)
}

/*
================
TestJobSuitActivationHoldsTheSuit

Natively a suit just worn waits ten state ticks (+0x2178) before it is
active; until then it cannot come off (0x47), and a hit ends the wait.
================
*/
func TestJobSuitActivationHoldsTheSuit(t *testing.T) {
	rt, clock, c := jobFixture(t)
	c.Job = domain.CharacterJob{Type: domain.JobTrader, Grade: 1, Alias: "Merchant"}
	wear := encodeMove(t, wire.ItemMoveRequest{MovementType: wire.MoveTypeInventory, SourceSlot: jobTestSuitSlot, DestSlot: jobSuitSlot, Quantity: 1})
	rt.HandleItemMove(testDivision, c, wear)
	rt.PushCharacterFrames = func(_, _ string, _ []wire.Frame) {}
	clock.now = clock.now.Add(jobDressSeconds * time.Second)
	rt.advanceJobDresses(clock.NowMs())
	if enterworld.DressedJob(c) != domain.JobTrader || !rt.jobActivationPending(testDivision, c, clock.NowMs()) {
		t.Fatal("a freshly worn suit is active at once")
	}
	if code := rt.jobStripRefusal(testDivision, c, jobTestSuitSlot, clock.NowMs()); code != jobWearErrPending {
		t.Fatalf("strip during activation = %#x, want %#x", code, jobWearErrPending)
	}
	clock.now = clock.now.Add(jobActivationMs*time.Millisecond - time.Millisecond)
	if !rt.jobActivationPending(testDivision, c, clock.NowMs()) {
		t.Fatal("the activation ended early")
	}
	clock.now = clock.now.Add(time.Millisecond)
	if rt.jobActivationPending(testDivision, c, clock.NowMs()) {
		t.Fatal("the activation outlived its ten ticks")
	}
	rt.startJobActivation(testDivision, c, clock.NowMs())
	rt.endJobActivation(testDivision, c)
	if rt.jobActivationPending(testDivision, c, clock.NowMs()) {
		t.Fatal("a hit did not end the activation")
	}
}

/*
================
TestJobSuitStripOutsideTownAnswersAtOnce

Natively a worn suit comes off only where players
may not fight. Outside a town the move is refused at once with 0xA2,
which the client words as UIIT_MSG_JOBITEM_WEAR_ERR_NOPOSITION; in a town
the dress bar starts. Region 0x5F76 is the report's (thread "trader flag
cant out"), 0x61A8 is Zangan.
================
*/
func TestJobSuitStripOutsideTownAnswersAtOnce(t *testing.T) {
	const field, town = uint16(0x5F76), uint16(0x61A8)
	for _, region := range []uint16{field, town} {
		rt, _, c := jobFixture(t)
		c.Job = domain.CharacterJob{Type: domain.JobTrader, Grade: 1, Alias: "Merchant"}
		for i := range c.MissionInventory {
			if c.MissionInventory[i].Slot == int64(jobTestSuitSlot) {
				c.MissionInventory[i].Slot = int64(jobSuitSlot)
			}
		}
		rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(world *simulation.WorldState) {
			world.Spawn = simulation.Spawn{RegionID: region, X: 960, Y: 20, Z: 960}
		})
		strip := encodeMove(t, wire.ItemMoveRequest{MovementType: wire.MoveTypeInventory, SourceSlot: jobSuitSlot, DestSlot: jobTestSuitSlot, Quantity: 1})
		out := rt.HandleItemMove(testDivision, c, strip)
		if len(out.Frames) != 1 {
			t.Fatalf("region %#x: frames %+v", region, out.Frames)
		}
		frame := out.Frames[0]
		switch region {
		case field:
			if frame.Opcode != wire.OpItemMoveResponse || len(frame.Payload) != 2 || frame.Payload[0] != wire.ResultError || frame.Payload[1] != jobWearErrNoPosition {
				t.Fatalf("outside a town: %#x % x, want the 0xA2 refusal", frame.Opcode, frame.Payload)
			}
		case town:
			if frame.Opcode != opJobDressBar {
				t.Fatalf("in a town: %#x % x, want the dress bar", frame.Opcode, frame.Payload)
			}
		}
	}
}

/*
================
TestJobSuitWearOutsideTownAnswersAtOnce

Natively a suit goes on only where players may not fight too: the
wear rule tests the region after the alias and before the party,
so in the field the move is refused at once with 0xA2 and
in a town the dress bar starts.
================
*/
func TestJobSuitWearOutsideTownAnswersAtOnce(t *testing.T) {
	const field, town = uint16(0x5F76), uint16(0x61A8)
	for _, region := range []uint16{field, town} {
		rt, _, c := jobFixture(t)
		c.Job = domain.CharacterJob{Type: domain.JobTrader, Grade: 1, Alias: "Merchant"}
		rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(world *simulation.WorldState) {
			world.Spawn = simulation.Spawn{RegionID: region, X: 960, Y: 20, Z: 960}
		})
		wear := encodeMove(t, wire.ItemMoveRequest{MovementType: wire.MoveTypeInventory, SourceSlot: jobTestSuitSlot, DestSlot: jobSuitSlot, Quantity: 1})
		out := rt.HandleItemMove(testDivision, c, wear)
		if len(out.Frames) != 1 {
			t.Fatalf("region %#x: frames %+v", region, out.Frames)
		}
		frame := out.Frames[0]
		inField := frame.Opcode == wire.OpItemMoveResponse && len(frame.Payload) == 2 &&
			frame.Payload[0] == wire.ResultError && frame.Payload[1] == jobWearErrNoPosition
		if region == field && !inField {
			t.Fatalf("outside a town: %#x % x, want the 0xA2 refusal", frame.Opcode, frame.Payload)
		}
		if region == town && frame.Opcode != opJobDressBar {
			t.Fatalf("in a town: %#x % x, want the dress bar", frame.Opcode, frame.Payload)
		}
	}
}

/*
================
wearJobSuitCode

Asks to wear the fixture's suit and returns the refusal code, or 0 when
the dress bar starts.
================
*/
func wearJobSuitCode(t *testing.T, rt *Runtime, c *enterworld.Character) uint8 {
	t.Helper()
	wear := encodeMove(t, wire.ItemMoveRequest{MovementType: wire.MoveTypeInventory, SourceSlot: jobTestSuitSlot, DestSlot: jobSuitSlot, Quantity: 1})
	out := rt.HandleItemMove(testDivision, c, wear)
	if len(out.Frames) != 1 {
		t.Fatalf("frames %+v", out.Frames)
	}
	frame := out.Frames[0]
	if frame.Opcode == opJobDressBar {
		return 0
	}
	if frame.Opcode != wire.OpItemMoveResponse || len(frame.Payload) != 2 || frame.Payload[0] != wire.ResultError {
		t.Fatalf("answer %#x % x", frame.Opcode, frame.Payload)
	}
	return frame.Payload[1]
}

/*
================
TestJobSuitRefusesAPartyMatchingListing

Natively a posted party-matching listing refuses the suit like a party
(0xA0), both ways: the game rule and the unequip check each test the
player's listing (+0x1CD0) beside the party id.
================
*/
func TestJobSuitRefusesAPartyMatchingListing(t *testing.T) {
	for _, listed := range []bool{false, true} {
		rt, clock, c := jobFixture(t)
		c.Job = domain.CharacterJob{Type: domain.JobTrader, Grade: 1, Alias: "Merchant"}
		rt.PartyListingHeld = func(division, name string) bool {
			return listed && division == testDivision && name == c.Name
		}
		want := uint8(0)
		if listed {
			want = jobWearErrParty
		}
		if got := wearJobSuitCode(t, rt, c); got != want {
			t.Fatalf("listed=%v: wear code %#x, want %#x", listed, got, want)
		}
		if got := rt.jobStripRefusal(testDivision, c, jobTestSuitSlot+1, clock.Now().UnixMilli()); got != want {
			t.Fatalf("listed=%v: strip code %#x, want %#x", listed, got, want)
		}
	}
}

/*
================
TestJobSuitRequirementsRefuseInNativeOrder

The native equip step tests a suit's sex, country, level and then job
grade, so when two fail the first of those answers.
================
*/
func TestJobSuitRequirementsRefuseInNativeOrder(t *testing.T) {
	const tooHighLevel, tooHighGrade = 200, 5
	cases := []struct {
		name  string
		setup func(ref *enterworld.ItemRef, c *enterworld.Character)
		want  uint8
	}{
		{"sex before level", func(ref *enterworld.ItemRef, c *enterworld.Character) {
			ref.RequiredSex = int64(enterworld.NativeSexSelector1AC(c)) ^ 1
			ref.ReqQuadTypes[0], ref.ReqQuadValues[0] = 1, tooHighLevel
		}, wire.ErrCodeGenderMismatch},
		{"country before level", func(ref *enterworld.ItemRef, c *enterworld.Character) {
			ref.Country = int64(enterworld.NativeCountryByte9C(c)) ^ 1
			ref.ReqQuadTypes[0], ref.ReqQuadValues[0] = 1, tooHighLevel
		}, wire.ErrCodeCountryMismatch},
		{"level before grade", func(ref *enterworld.ItemRef, c *enterworld.Character) {
			ref.ReqQuadTypes[0], ref.ReqQuadValues[0] = 1, tooHighLevel
			ref.ReqQuadTypes[1], ref.ReqQuadValues[1] = 2, tooHighGrade
		}, wire.ErrCodeLevelRequired},
		{"grade alone", func(ref *enterworld.ItemRef, c *enterworld.Character) {
			ref.ReqQuadTypes[1], ref.ReqQuadValues[1] = 2, tooHighGrade
		}, jobWearErrGradeLimit},
	}
	for _, tc := range cases {
		rt, _, c := jobFixture(t)
		c.Job = domain.CharacterJob{Type: domain.JobTrader, Grade: 1, Alias: "Merchant"}
		ref, ok := rt.deps.ItemReferences().ItemRefByCodename("ITEM_CH_M_TRADE_TRADER_04")
		if !ok {
			t.Fatal("fixture suit missing")
		}
		tc.setup(ref, c)
		if got := wearJobSuitCode(t, rt, c); got != tc.want {
			t.Fatalf("%s: code %#x, want %#x", tc.name, got, tc.want)
		}
	}
}

/*
================
TestJobAliasRefusesACharacterName

An alias may not equal another character's name - any casing, and even
while that character is pending deletion: a suited player speaks under
the alias, so taking a real name would impersonate its owner. The
reference server's alias validity never consults character names; that
impersonation is a native bug we do not copy (owner, 2026-10-28), so
the refusal is unconditional. A name nobody owns still takes.
================
*/
func TestJobAliasRefusesACharacterName(t *testing.T) {
	rt, _, c := jobFixture(t)
	c.Job = domain.CharacterJob{Type: domain.JobTrader, Grade: 1}
	other := testCharacter()
	other.ID, other.Name = 44, "Berk"
	rt.deps.(*enterworld.Deps).Characters = enterworld.StaticCharacterSource{testDivision: {c, other}}
	alias := func(name string) OpResult {
		return rt.HandleJobAlias(testDivision, c, wire.NewWriter(5+len(name)).U32(jobTestNpc).U8(jobAliasModeCreate).Str(name).Payload())
	}
	if out := alias("berk"); !bytes.Equal(out.Frames[0].Payload[:2], []byte{2, jobErrAliasTaken}) || c.Job.Alias != "" {
		t.Fatalf("alias equal to a character name: %x alias %q", out.Frames[0].Payload, c.Job.Alias)
	}
	other.DeletePending = true
	if out := alias("Berk"); !bytes.Equal(out.Frames[0].Payload[:2], []byte{2, jobErrAliasTaken}) || c.Job.Alias != "" {
		t.Fatalf("alias equal to a deleted-pending name: %x alias %q", out.Frames[0].Payload, c.Job.Alias)
	}
	if out := alias("Merchant"); out.Frames[0].Payload[0] != 1 || c.Job.Alias != "Merchant" {
		t.Fatalf("a free alias refused: %x alias %q", out.Frames[0].Payload, c.Job.Alias)
	}
}

/*
================
withdrawnAt

The record of a thief or hunter who withdrew at ms (the native
seven-day wait, as HandleJobWithdraw writes it).
================
*/
func withdrawnAt(ms int64) domain.CharacterJob {
	return domain.CharacterJob{RejoinAtMs: ms + jobRejoinWaitMs}
}

/*
================
TestJobWarRejoinWaitIsThirtyMinutes

Natively a thief or hunter who withdrew waits seven days (0x24). With
the Job War on (port-only, owner 2026-11-30) the wait is 30 minutes
from the withdrawal, so players change sides between caravans; a wait
already on the record is read the same way. SRO_JOB_CHANGE_COOLDOWN
off lifts it for tests.
================
*/
func TestJobWarRejoinWaitIsThirtyMinutes(t *testing.T) {
	join := wire.NewWriter(5).U32(jobTestNpc).U8(domain.JobTrader).Payload()
	setup := func(sinceWithdraw time.Duration) (*Runtime, *enterworld.Character) {
		rt, clock, c := jobFixture(t)
		level := int64(20)
		c.Level = &level
		c.Job = withdrawnAt(clock.Now().Add(-sinceWithdraw).UnixMilli())
		return rt, c
	}
	rt, c := setup(30 * time.Minute)
	if out := rt.HandleJobJoin(testDivision, c, join); !bytes.Equal(out.Frames[0].Payload, []byte{2, jobErrRejoinWait}) {
		t.Fatalf("native: joined 30 min after withdrawing: %x", out.Frames[0].Payload)
	}
	rt, c = setup(29 * time.Minute)
	rt.JobWar = newFakeJobWarHooks()
	if out := rt.HandleJobJoin(testDivision, c, join); !bytes.Equal(out.Frames[0].Payload, []byte{2, jobErrRejoinWait}) {
		t.Fatalf("job war: joined 29 min after withdrawing: %x", out.Frames[0].Payload)
	}
	rt, c = setup(30 * time.Minute)
	rt.JobWar = newFakeJobWarHooks()
	if out := rt.HandleJobJoin(testDivision, c, join); out.Frames[0].Payload[0] != 1 || c.Job.Type != domain.JobTrader {
		t.Fatalf("job war: refused 30 min after withdrawing: %x", out.Frames[0].Payload)
	}
	rt, c = setup(time.Minute)
	rt.JobWar = newFakeJobWarHooks()
	rt.JobChangeCooldownOff = true
	if out := rt.HandleJobJoin(testDivision, c, join); out.Frames[0].Payload[0] != 1 || c.Job.Type != domain.JobTrader {
		t.Fatalf("cooldown off: refused a minute after withdrawing: %x", out.Frames[0].Payload)
	}
}

/*
================
TestJobWarKeepsExpAndAliasAcrossAChange

With the Job War on, withdrawing keeps the job's grade, experience and
alias; joining the same league again gives them back (the join answer
carries the grade and experience, and an alias answer the alias).
Natively a withdrawal forgets them.
================
*/
func TestJobWarKeepsExpAndAliasAcrossAChange(t *testing.T) {
	join := wire.NewWriter(5).U32(jobTestNpc).U8(domain.JobTrader).Payload()
	withdraw := wire.NewWriter(4).U32(jobTestNpc).Payload()
	held := domain.CharacterJob{Type: domain.JobTrader, Grade: 3, Exp: 500, Alias: "Merchant"}

	rt, _, c := jobFixture(t)
	level := int64(20)
	c.Level = &level
	c.Job = held
	rt.HandleJobWithdraw(testDivision, c, withdraw)
	rt.HandleJobJoin(testDivision, c, join)
	if c.Job.Grade != jobStartGrade || c.Job.Exp != 0 || c.Job.Alias != "" {
		t.Fatalf("native: rejoined with %+v, want a fresh member", c.Job)
	}

	rt, _, c = jobFixture(t)
	c.Level = &level
	c.Job = held
	rt.JobWar = newFakeJobWarHooks()
	rt.HandleJobWithdraw(testDivision, c, withdraw)
	if c.Job.Type != domain.JobNone || len(c.KeptJobs()) != 1 {
		t.Fatalf("job war: after withdrawing job %+v kept %+v", c.Job, c.KeptJobs())
	}
	out := rt.HandleJobJoin(testDivision, c, join)
	if c.Job.Type != domain.JobTrader || c.Job.Grade != 3 || c.Job.Exp != 500 || c.Job.Alias != "Merchant" {
		t.Fatalf("job war: rejoined with %+v, want grade 3, 500 exp, Merchant", c.Job)
	}
	if !bytes.Equal(out.Frames[0].Payload, []byte{1, domain.JobTrader, 3, 0xf4, 0x01, 0, 0}) {
		t.Fatalf("join answer = %x, want grade 3 and 500 exp", out.Frames[0].Payload)
	}
	if len(out.Frames) != 2 || out.Frames[1].Opcode != opJobAliasResponse ||
		!bytes.Equal(out.Frames[1].Payload, wire.NewWriter(12).U8(1).U8(jobAliasModeCreate).Str("Merchant").Payload()) {
		t.Fatalf("join frames = %+v, want the alias answer after the join", out.Frames)
	}
	if len(c.KeptJobs()) != 0 {
		t.Fatalf("the kept job stayed after the return: %+v", c.KeptJobs())
	}
}

/*
================
TestJobWarKeptAliasStaysTaken

An alias waiting for its owner's return is still taken: another
character may not claim it meanwhile.
================
*/
func TestJobWarKeptAliasStaysTaken(t *testing.T) {
	rt, _, c := jobFixture(t)
	c.Job = domain.CharacterJob{Type: domain.JobTrader, Grade: 1}
	away := testCharacter()
	away.ID, away.Name = 44, "Berk"
	away.KeepJob(domain.KeptJob{Type: domain.JobHunter, Grade: 2, Alias: "Shadow"})
	rt.deps.(*enterworld.Deps).Characters = enterworld.StaticCharacterSource{testDivision: {c, away}}
	out := rt.HandleJobAlias(testDivision, c, wire.NewWriter(11).U32(jobTestNpc).U8(jobAliasModeCreate).Str("shadow").Payload())
	if !bytes.Equal(out.Frames[0].Payload[:2], []byte{2, jobErrAliasTaken}) || c.Job.Alias != "" {
		t.Fatalf("a kept alias was taken: %x alias %q", out.Frames[0].Payload, c.Job.Alias)
	}
}
