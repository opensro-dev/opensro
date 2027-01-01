/*
===========================================================================

petcombat_test.go - an attack pet fights the monster its owner orders

The owner's COS attack order (tag 2) puts an attack pet into BATTLE: it
closes in, strikes through the shared monster HP door under its own GID,
and the kill is the owner's. The follow order leaves BATTLE.

===========================================================================
*/

package action

import (
	"bytes"
	"encoding/binary"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
newPetCombatRuntime

The combat fixture's owner and Mangnyang with a summoned attack pet whose
only authored action is the fixture's instant attack (skill 2).
================
*/
func newPetCombatRuntime(t *testing.T, monsterHP uint32, band uint16) (*Runtime, *fakeClock, *enterworld.Character, monster.Instance) {
	t.Helper()
	rt, clock, c, m := newCombatTestRuntime(t, monsterHP)
	readyCombatTestPet(t, rt, clock, c, band)
	return rt, clock, c, m
}

/*
================
readyCombatTestPet

Gives the combat fixture's owner a bound companion of band whose one attack
is the fixture's skill 2.
================
*/
func readyCombatTestPet(t *testing.T, rt *Runtime, clock *fakeClock, c *enterworld.Character, band uint16) {
	t.Helper()
	ref := equipCombatTestPet(t, rt, c, band)
	ref.Parameters.DefaultSkillIDs[0] = 2
	ref.Parameters.HitRate = 10_000
	skills := rt.deps.SkillData().(staticSkillSource)
	skill := skills[2]
	skill.Attack.Min, skill.Attack.Max, skill.Attack.Percent = 40, 40, 100
	skills[2] = skill
	rt.Now = clock.Now
	rt.CombatRoll = func() (uint32, error) { return 0, nil }
	rt.CompanionSurfaceHeight = func(_ uint16, _ float64, y float64, _ float64) (float64, bool) { return y, true }
	rt.ConstrainMovement = func(_ string, _, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) { return to, nil }
	rt.BindPetSession(testDivision, c, 1)
	rt.TickHook()(clock.NowMs())
}

/*
================
petAttackOrder
================
*/
func petAttackOrder(cosGID, target uint32) []byte {
	return wire.NewWriter(9).U32(cosGID).U8(wire.CosCommandAttackTag).U32(target).Payload()
}

/*
================
tickPetCombat

Advance the action tick in 100 ms steps until done reports true, collecting
every frame, so approach and strike happen on the pet's own tick.
================
*/
func tickPetCombat(t *testing.T, rt *Runtime, clock *fakeClock, steps int, done func() bool) []simulation.Frame {
	t.Helper()
	var frames []simulation.Frame
	for range steps {
		clock.now = clock.now.Add(100 * time.Millisecond)
		for _, batch := range rt.TickHook()(clock.NowMs()) {
			// The owner's view: a pet's public batch skips its owner (#804).
			if batch.ExceptCharacterID == 0 {
				frames = append(frames, batch.Frames...)
			}
		}
		if done() {
			return frames
		}
	}
	t.Fatal("pet combat did not finish")
	return nil
}

/*
================
TestAttackPetKillsOrderedMonsterForItsOwner
================
*/
func TestAttackPetKillsOrderedMonsterForItsOwner(t *testing.T) {
	rt, clock, c, m := newPetCombatRuntime(t, 100, attackPetBand)
	petGID := c.ActiveCOS.GID
	var credited []string
	rt.UpdateExperience = func(recipient *enterworld.Character, exp, sexp int64, source uint32) ([]wire.Frame, bool) {
		credited = append(credited, recipient.Name)
		return nil, true
	}
	quested := 0
	rt.UpdateQuestKill = func(*enterworld.Character, string, uint8) ([]wire.Frame, bool) {
		quested++
		return nil, true
	}
	if result := rt.HandleCosCommand(testDivision, c, petAttackOrder(petGID, m.Gid)); len(result.Frames) != 0 {
		t.Fatalf("the order itself answers nothing: %+v", result.Frames)
	}
	frames := tickPetCombat(t, rt, clock, 100, func() bool {
		live, ok := rt.Monsters.Get(testDivision, m.Gid)
		return !ok || live.CurrentHP == 0
	})
	struck := 0
	for _, frame := range frames {
		if frame.Opcode == wire.OpSkillCastResult && len(frame.Payload) >= 10 && frame.Payload[0] == 1 &&
			binary.LittleEndian.Uint32(frame.Payload[6:]) == petGID {
			struck++
		}
	}
	if struck == 0 {
		t.Fatal("no cast was published under the pet's GID")
	}
	if len(credited) != 1 || credited[0] != c.Name {
		t.Fatalf("the kill credited %v, want the owner %q", credited, c.Name)
	}
	// The original raises the quest kill event only for a player's blow: a
	// pet's fatal hit pays its owner but counts for no quest.
	if quested != 0 {
		t.Fatalf("a pet's kill credited %d quest kills, want none", quested)
	}
	state := rt.petSessionFor(testDivision, c.Name, petGID)
	if state == nil || state.combat != nil {
		t.Fatal("the pet stayed in BATTLE after its target died")
	}
}

/*
================
TestPetKillCreditsTheQuestsOfANamedMonster

A pet's killing blow credits its owner's quests on the monsters PetKillCounts
names, once.
================
*/
func TestPetKillCreditsTheQuestsOfANamedMonster(t *testing.T) {
	rt, clock, c, m := newPetCombatRuntime(t, 100, attackPetBand)
	rt.PetKillCounts = func(codename string) bool { return codename == m.Ref.Codename }
	var quested []string
	rt.UpdateQuestKill = func(owner *enterworld.Character, codename string, _ uint8) ([]wire.Frame, bool) {
		quested = append(quested, owner.Name+" "+codename)
		return nil, true
	}
	rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, m.Gid))
	tickPetCombat(t, rt, clock, 100, func() bool {
		live, ok := rt.Monsters.Get(testDivision, m.Gid)
		return !ok || live.CurrentHP == 0
	})
	if want := c.Name + " " + m.Ref.Codename; len(quested) != 1 || quested[0] != want {
		t.Fatalf("the pet's kill credited %q, want %q once", quested, want)
	}
}

/*
================
TestAttackPetResumesItsFightAfterAStunExpires

The pet's strikes stop while the stun holds, but the fight is only
paused: the intent stays on the monster and, once the stun expires,
the pet strikes again with no new order from the owner (#4214).
================
*/
func TestAttackPetResumesItsFightAfterAStunExpires(t *testing.T) {
	rt, clock, c, m := newPetCombatRuntime(t, 100000, attackPetBand)
	petGID := c.ActiveCOS.GID
	state := rt.petSessionFor(testDivision, c.Name, petGID)
	if state == nil {
		t.Fatal("fixture pet has no session")
	}
	rt.HandleCosCommand(testDivision, c, petAttackOrder(petGID, m.Gid))
	hp := func() uint32 {
		live, _ := rt.Monsters.Get(testDivision, m.Gid)
		return live.CurrentHP
	}
	tickPetCombat(t, rt, clock, 100, func() bool { return hp() < 100000 })

	stunnedAt := clock.NowMs()
	owner := rt.newCosAbnormalOwnerForPet(testDivision, c, c.ActiveCOS, stunnedAt)
	record := abnormal.Record{Status: abnormal.Stun, Level: 1, DurationMs: 2000, SourceGID: m.Gid}
	owner.sources = rt.captureAbnormalSources(testDivision, owner.block, []abnormal.Record{record})
	if !owner.block.Apply(owner, record, stunnedAt) {
		t.Fatal("the stun did not install on the pet")
	}
	owner.commit()

	frozenHP := hp()
	for i := 0; i < 10; i++ {
		clock.now = clock.now.Add(100 * time.Millisecond)
		rt.TickHook()(clock.NowMs())
		if hp() != frozenHP {
			t.Fatalf("the pet struck through its stun: HP %d -> %d", frozenHP, hp())
		}
		if state.combat == nil || state.combat.target != m.Gid {
			t.Fatal("the stun ended the pet's fight instead of pausing it")
		}
	}
	resumed := false
	for i := 0; i < 100 && !resumed; i++ {
		clock.now = clock.now.Add(100 * time.Millisecond)
		rt.TickHook()(clock.NowMs())
		resumed = hp() < frozenHP
	}
	if !resumed {
		t.Fatal("the pet never struck again after the stun expired")
	}
}

/*
================
TestAttackPetOrdersAgainAfterStunExpires

#4222: after a stun the owner can order the pet onto a (possibly new)
monster and the pet strikes. The resume-without-order path is covered
by TestAttackPetResumesItsFightAfterAStunExpires; this one proves a
fresh order after the stun still admits and casts.
================
*/
func TestAttackPetOrdersAgainAfterStunExpires(t *testing.T) {
	rt, clock, c, m := newPetCombatRuntime(t, 100000, attackPetBand)
	petGID := c.ActiveCOS.GID
	state := rt.petSessionFor(testDivision, c.Name, petGID)
	if state == nil {
		t.Fatal("fixture pet has no session")
	}
	rt.HandleCosCommand(testDivision, c, petAttackOrder(petGID, m.Gid))
	hp := func() uint32 {
		live, _ := rt.Monsters.Get(testDivision, m.Gid)
		return live.CurrentHP
	}
	tickPetCombat(t, rt, clock, 100, func() bool { return hp() < 100000 })

	stunnedAt := clock.NowMs()
	owner := rt.newCosAbnormalOwnerForPet(testDivision, c, c.ActiveCOS, stunnedAt)
	record := abnormal.Record{Status: abnormal.Stun, Level: 1, DurationMs: 2000, SourceGID: m.Gid}
	owner.sources = rt.captureAbnormalSources(testDivision, owner.block, []abnormal.Record{record})
	if !owner.block.Apply(owner, record, stunnedAt) {
		t.Fatal("the stun did not install on the pet")
	}
	owner.commit()

	frozenHP := hp()
	for i := 0; i < 10; i++ {
		clock.now = clock.now.Add(100 * time.Millisecond)
		rt.TickHook()(clock.NowMs())
		if hp() != frozenHP {
			t.Fatalf("the pet struck through its stun: HP %d -> %d", frozenHP, hp())
		}
	}
	// Past the 2 s stun; cancel any lingering intent so the fresh order
	// is the one that restarts the fight (the resume-without-order path
	// is covered elsewhere).
	for i := 0; i < 30; i++ {
		clock.now = clock.now.Add(100 * time.Millisecond)
		rt.TickHook()(clock.NowMs())
	}
	rt.cancelPetCombat(petOwnerKey{division: testDivision, name: strings.ToLower(c.Name), gid: petGID}, state, clock.NowMs())
	if state.combat != nil {
		t.Fatal("cancel left the pet in BATTLE")
	}
	// A fresh order after the stun: must admit and strike (#4222).
	rt.HandleCosCommand(testDivision, c, petAttackOrder(petGID, m.Gid))
	if state.combat == nil || state.combat.target != m.Gid {
		t.Fatal("the fresh order after stun did not put the pet into BATTLE")
	}
	orderedHP := hp()
	struck := false
	for i := 0; i < 100 && !struck; i++ {
		clock.now = clock.now.Add(100 * time.Millisecond)
		rt.TickHook()(clock.NowMs())
		struck = hp() < orderedHP
	}
	if !struck {
		t.Fatal("the pet never struck after the fresh post-stun order")
	}
}

/*
================
TestAttackPetKillOfACOSBooksMurderForItsOwner

A pet's fatal hit on another player's COS books the kill for the pet's
owner against the COS's owner (reference server), then eases the owner's
penalty by the COS gap: the pet is never booked itself.
================
*/
func TestAttackPetKillOfACOSBooksMurderForItsOwner(t *testing.T) {
	rt, _, c, _ := newPetCombatRuntime(t, 100, attackPetBand)
	petGID := c.ActiveCOS.GID
	victim := *c
	victim.ID, victim.Name, victim.ActiveCOS = c.ID+1, "victim", nil
	ref := equipCombatTestPet(t, rt, &victim, cosBandTransport)
	transport := victim.ActiveCOS
	transport.Level = uint8(rewardLevel(c)) + 4
	transport.CurrentHP = 1
	attackerRef, ok := rt.cosReference(c.ActiveCOS, nil)
	if !ok {
		t.Fatal("the attack pet has no reference")
	}
	state := rt.petSessionFor(testDivision, c.Name, petGID)
	if state == nil || state.character != c {
		t.Fatal("the pet session does not hold its owner")
	}
	step := petCombatStep{key: petOwnerKey{division: testDivision, name: c.Name, gid: petGID},
		state: state, snapshot: c, pet: c.ActiveCOS, ref: attackerRef, percent: fullAreaPercent}
	target := petCombatTarget{
		combatTarget: combatTarget{gid: transport.GID, player: &victim, snapshot: &victim},
		cos:          transport, cosRef: ref,
	}
	skill := rt.deps.SkillData().(staticSkillSource)[2]
	result, committed := rt.petStrikeCOS(step, target, skill)
	if !committed || !result.fatal {
		t.Fatalf("the pet's hit on the COS did not commit fatally: %+v", result)
	}
	if c.PK == nil || c.PK.TotalCount != 1 || c.PK.DailyCount != 1 {
		t.Fatalf("owner book %+v, want one murder booked against the COS's owner", c.PK)
	}
	if c.PK.Penalty != 1190 {
		t.Fatalf("owner penalty %d, want 1190 (1200 murder booked, then 10 relieved by the COS gap)", c.PK.Penalty)
	}
	if victim.PK != nil && victim.PK.TotalCount != 0 {
		t.Fatalf("victim book %+v, want untouched", victim.PK)
	}
}

/*
================
TestFollowOrderLeavesBattle
================
*/
func TestFollowOrderLeavesBattle(t *testing.T) {
	rt, _, c, m := newPetCombatRuntime(t, 1_000_000, attackPetBand)
	petGID := c.ActiveCOS.GID
	rt.HandleCosCommand(testDivision, c, petAttackOrder(petGID, m.Gid))
	if state := rt.petSessionFor(testDivision, c.Name, petGID); state == nil || state.combat == nil || state.combat.target != m.Gid {
		t.Fatal("the attack order did not enter BATTLE")
	}
	follow := wire.NewWriter(5).U32(petGID).U8(wire.CosCommandFollowTag).Payload()
	rt.HandleCosCommand(testDivision, c, follow)
	if state := rt.petSessionFor(testDivision, c.Name, petGID); state.combat != nil {
		t.Fatal("the follow order did not leave BATTLE")
	}
}

/*
================
TestOnlyAttackPetsTakeTheAttackOrder

A pickup pet (band 4) has no BATTLE; an unknown target is dropped.
================
*/
func TestOnlyAttackPetsTakeTheAttackOrder(t *testing.T) {
	rt, _, c, m := newPetCombatRuntime(t, 1_000_000, 4)
	petGID := c.ActiveCOS.GID
	rt.HandleCosCommand(testDivision, c, petAttackOrder(petGID, m.Gid))
	if state := rt.petSessionFor(testDivision, c.Name, petGID); state != nil && state.combat != nil {
		t.Fatal("a pickup pet entered BATTLE")
	}
	rt, _, c, _ = newPetCombatRuntime(t, 1_000_000, attackPetBand)
	rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, 0x7fff_fff0))
	if state := rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID); state != nil && state.combat != nil {
		t.Fatal("an order naming no monster entered BATTLE")
	}
}

/*
================
TestUnsummonedPetLeavesBattle
================
*/
func TestUnsummonedPetLeavesBattle(t *testing.T) {
	rt, clock, c, m := newPetCombatRuntime(t, 1_000_000, attackPetBand)
	petGID := c.ActiveCOS.GID
	rt.HandleCosCommand(testDivision, c, petAttackOrder(petGID, m.Gid))
	c.ActiveCOS.Summoned = false
	clock.now = clock.now.Add(100 * time.Millisecond)
	rt.TickHook()(clock.NowMs())
	if state := rt.petSessionFor(testDivision, c.Name, petGID); state != nil && state.combat != nil {
		t.Fatal("an unsummoned pet kept its BATTLE target")
	}
}

/*
================
TestCompanionPreparedAttackRetainsTokenAndDefersDamage
================
*/
func TestCompanionPreparedAttackRetainsTokenAndDefersDamage(t *testing.T) {
	rt, clock, c, m := newPetCombatRuntime(t, 1000000, attackPetBand)
	skills := rt.deps.SkillData().(staticSkillSource)
	skill := skills[2]
	skill.ActionCastingTimeMs, skill.ActionCastingTimePinned = 500, true
	skill.ActionRange = 1000
	skills[2] = skill
	gid := c.ActiveCOS.GID
	rt.HandleCosCommand(testDivision, c, petAttackOrder(gid, m.Gid))
	state := rt.petSessionFor(testDivision, c.Name, gid)
	frames := tickPetCombat(t, rt, clock, 30, func() bool { return state.combat != nil && state.combat.castToken != 0 })
	token := state.combat.castToken
	nextAttack := state.combat.nextAttackMs
	if nextAttack != clock.NowMs()+int64(state.combat.intervalMs) {
		t.Fatal("strategy timer not armed at preparation")
	}
	opened := 0
	for _, f := range frames {
		if f.Opcode == wire.OpSkillCastResult && len(f.Payload) >= 18 && binary.LittleEndian.Uint32(f.Payload[6:]) == gid {
			opened++
			if binary.LittleEndian.Uint32(f.Payload[10:]) != token {
				t.Fatal("preparation token mismatch")
			}
		}
	}
	if opened != 1 {
		t.Fatalf("preparation count %d", opened)
	}
	before, _ := rt.Monsters.Get(testDivision, m.Gid)
	for range 5 {
		clock.now = clock.now.Add(100 * time.Millisecond)
		rt.TickHook()(clock.NowMs())
		live, _ := rt.Monsters.Get(testDivision, m.Gid)
		if live.CurrentHP != before.CurrentHP {
			t.Fatal("damage before casting time elapsed")
		}
	}
	frames = tickPetCombat(t, rt, clock, 2, func() bool {
		live, _ := rt.Monsters.Get(testDivision, m.Gid)
		return live.CurrentHP < before.CurrentHP
	})
	released := 0
	for _, f := range frames {
		if f.Opcode == wire.OpSkillEffectControl && len(f.Payload) > 10 && f.Payload[0] == 1 {
			if binary.LittleEndian.Uint32(f.Payload[1:]) != token {
				t.Fatal("release changed token")
			}
			released++
		}
	}
	if released != 1 {
		t.Fatalf("release count %d", released)
	}
	if state.combat == nil || state.combat.nextAttackMs != nextAttack {
		t.Fatal("release restarted the strategy timer")
	}
}

/*
================
TestFollowCancelsPreparedCompanionAttack
================
*/
func TestFollowCancelsPreparedCompanionAttack(t *testing.T) {
	rt, clock, c, m := newPetCombatRuntime(t, 1000000, attackPetBand)
	skills := rt.deps.SkillData().(staticSkillSource)
	skill := skills[2]
	skill.ActionCastingTimeMs, skill.ActionCastingTimePinned = 500, true
	skill.ActionRange = 1000
	skills[2] = skill
	gid := c.ActiveCOS.GID
	rt.HandleCosCommand(testDivision, c, petAttackOrder(gid, m.Gid))
	state := rt.petSessionFor(testDivision, c.Name, gid)
	tickPetCombat(t, rt, clock, 30, func() bool { return state.combat != nil && state.combat.castToken != 0 })
	token := state.combat.castToken
	before, _ := rt.Monsters.Get(testDivision, m.Gid)
	rt.HandleCosCommand(testDivision, c, wire.NewWriter(5).U32(gid).U8(wire.CosCommandFollowTag).Payload())
	closed := 0
	for range 15 {
		clock.now = clock.now.Add(100 * time.Millisecond)
		for _, batch := range rt.TickHook()(clock.NowMs()) {
			for _, f := range batch.Frames {
				if f.Opcode != wire.OpSkillEffectControl {
					continue
				}
				if len(f.Payload) >= 5 && f.Payload[0] == 1 && binary.LittleEndian.Uint32(f.Payload[1:]) == token {
					t.Fatal("cancelled cast released")
				}
				if bytes.Equal(f.Payload, wire.SkillCastFinalizeFrame(token).Payload) {
					closed++
				}
			}
		}
	}
	after, _ := rt.Monsters.Get(testDivision, m.Gid)
	if closed != 1 || after.CurrentHP != before.CurrentHP {
		t.Fatalf("cancel closes=%d hp=%d/%d", closed, before.CurrentHP, after.CurrentHP)
	}
}

/*
================
TestPetStrikeBuildsTheRewardRosterOnlyForAKill

#2030 strike gate, pet site: a pet strike whose planned damage cannot
kill doors the owner alone and builds no reward roster; a killing
strike builds it and pays its owner. Presence queries
witness the build, as in the skill lane's pin.
================
*/
func TestPetStrikeBuildsTheRewardRosterOnlyForAKill(t *testing.T) {
	rt, clock, c, m := newPetCombatRuntime(t, 10000, attackPetBand)
	presence := 0
	rt.RewardActorPresent = func(division, name string) bool {
		presence++
		return true
	}
	if result := rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, m.Gid)); len(result.Frames) != 0 {
		t.Fatalf("the order itself answers nothing: %+v", result.Frames)
	}
	tickPetCombat(t, rt, clock, 100, func() bool {
		live, ok := rt.Monsters.Get(testDivision, m.Gid)
		return !ok || live.CurrentHP < m.CurrentHP
	})
	if presence != 0 {
		t.Fatalf("a pet strike that cannot kill built the reward roster (%d presence queries)", presence)
	}
	if got := rt.surpriseFatalCount.Load(); got != 0 {
		t.Fatalf("a plain pet strike counted %d surprise fatals", got)
	}

	rt2, clock2, c2, m2 := newPetCombatRuntime(t, 100, attackPetBand)
	presence2 := 0
	rt2.RewardActorPresent = func(division, name string) bool {
		presence2++
		return true
	}
	var credited []string
	rt2.UpdateExperience = func(recipient *enterworld.Character, exp, sexp int64, source uint32) ([]wire.Frame, bool) {
		credited = append(credited, recipient.Name)
		return nil, true
	}
	rt2.HandleCosCommand(testDivision, c2, petAttackOrder(c2.ActiveCOS.GID, m2.Gid))
	tickPetCombat(t, rt2, clock2, 100, func() bool {
		live, ok := rt2.Monsters.Get(testDivision, m2.Gid)
		return !ok || live.CurrentHP == 0
	})
	if presence2 == 0 {
		t.Fatal("a pet's killing strike never built the reward roster")
	}
	if len(credited) != 1 || credited[0] != c2.Name {
		t.Fatalf("the pet's kill credited %v, want the owner %q", credited, c2.Name)
	}
	if got := rt2.surpriseFatalCount.Load(); got != 0 {
		t.Fatalf("a pet's killing strike counted %d surprise fatals", got)
	}
}
