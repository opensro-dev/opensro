/*
===========================================================================

premiumfamily_test.go - one Premium buff at a time

The #bug-reports thread of 2026-12-16: the Expert package casts the
Global standard Premium buff with no ticket, so it landed beside a
running Premium Plus, and a Plus used after it kept both. A weaker
Premium buff is now refused while a stronger one runs; an equal or
stronger one ends the others before it casts.

===========================================================================
*/
package action

import (
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// The shipped packages and the Premium buffs they cast.
const (
	familyPlusPackage     = "ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS"
	familyGlobalPackage   = "ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME"
	familySilverPackage   = "ITEM_MALL_PREMIUM_GLOBAL_SILVERTIME"
	familyOriginalPackage = "ITEM_MALL_PREMIUM_GOLDTIME"
	familyGlobalBuff      = "SKILL_MALL_PRE_APRU_GLOBAL_4W_01"
	familyPlusSkill       = 31120
	familyGlobalSkill     = 30114
	familyOriginalSkill   = 7092
	familyFirstSlot       = 40
	familySecondSlot      = 42
)

/*
================
familyRuntime

A runtime on the shipped item and skill tables, the character holding
nothing yet.
================
*/
func familyRuntime(t *testing.T) (*Runtime, *enterworld.Character, *fakeClock) {
	t.Helper()
	clientdata.RequireGameData(t)
	dir := gamedatatest.TextdataDir(t)
	items := enterworld.NewTextdataItems(dir)
	c := testCharacter()
	rt, clock := newTestRuntime(c, items)
	rt.deps.(*enterworld.Deps).Skills = enterworld.NewTextdataSkills(dir)
	return rt, c, clock
}

/*
================
familyPackage

A shipped package by codename.
================
*/
func familyPackage(t *testing.T, rt *Runtime, codename string) *enterworld.ItemRef {
	t.Helper()
	ref, found := rt.deps.ItemReferences().ItemRefByCodename(codename)
	if !found || ref == nil {
		t.Fatalf("shipped %s missing", codename)
	}
	return ref
}

/*
================
expertPackage

The live Expert package's Premium shape (ITEM_MALL_EXPERT_PACKAGE_SERVICE_GLOBAL,
a later-mall row the test data does not hold): the Global package with
its list cut to the lone buff entry, no ticket.
================
*/
func expertPackage(t *testing.T, rt *Runtime) *enterworld.ItemRef {
	t.Helper()
	expert := *familyPackage(t, rt, familyGlobalPackage)
	for index := 1; index <= compositeListCount; index++ {
		if strings.Contains(expert.ParamDescriptions[index], "USU1:") {
			expert.ParamDescriptions[index] = "[USU1:" + familyGlobalBuff + "]"
			return &expert
		}
	}
	t.Fatal("the Global package carries no buff entry")
	return nil
}

/*
================
usePackage

Uses pkg from slot through the package path, holding one first.
================
*/
func usePackage(rt *Runtime, c *enterworld.Character, slot uint8, pkg *enterworld.ItemRef) OpResult {
	holdPackage(c, slot, pkg)
	row := len(c.MissionInventory) - 1
	var result OpResult
	request := wire.ItemUseRequest{Slot: slot, TypeWord: pkg.TypeFlags()}
	rt.useCompositeScroll(testDivision, c, pkg, row, request, rt.Now().UnixMilli(), &result)
	return result
}

/*
================
mustUsePackage

usePackage, failing the test unless the use succeeded.
================
*/
func mustUsePackage(t *testing.T, rt *Runtime, c *enterworld.Character, slot uint8, pkg *enterworld.ItemRef) OpResult {
	t.Helper()
	out := usePackage(rt, c, slot, pkg)
	if len(out.Frames) == 0 || out.Frames[0].Opcode != wire.OpItemUseResponse || out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("%s = %+v / %q", pkg.Codename, out.Frames, out.DiagnosticRefusal)
	}
	return out
}

/*
================
premiumBuffs

The character's live Premium buff skills.
================
*/
func premiumBuffs(rt *Runtime, c *enterworld.Character) []uint32 {
	var ids []uint32
	for _, effect := range rt.effects.Snapshot(testDivision, c.Name) {
		if effect.State == statuseffect.StateActive && !effect.StopRequested && statuseffect.PremiumRank(effect.SkillID) != 0 {
			ids = append(ids, effect.SkillID)
		}
	}
	return ids
}

func assertPremiumBuffs(t *testing.T, rt *Runtime, c *enterworld.Character, want uint32, step string) {
	t.Helper()
	if got := premiumBuffs(rt, c); len(got) != 1 || got[0] != want {
		t.Fatalf("%s: Premium buffs %v, want only %d", step, got, want)
	}
}

func TestAWeakerPremiumBuffIsRefusedWhilePlusRuns(t *testing.T) {
	rt, c, clock := familyRuntime(t)
	mustUsePackage(t, rt, c, familyFirstSlot, familyPackage(t, rt, familyPlusPackage))
	clock.Advance(time.Hour)
	held := len(c.MissionInventory)
	out := usePackage(rt, c, familySecondSlot, expertPackage(t, rt))
	if code := itemUseFailureCode(out); code != errCodePremiumActive {
		t.Fatalf("the Expert package over Plus = code %#x / %q, want the premium-active refusal", code, out.DiagnosticRefusal)
	}
	if len(c.MissionInventory) != held+1 {
		t.Fatal("the refused Expert package was consumed")
	}
	assertPremiumBuffs(t, rt, c, familyPlusSkill, "after the refusal")
}

func TestPlusEndsATicketlessStandardBuff(t *testing.T) {
	rt, c, clock := familyRuntime(t)
	mustUsePackage(t, rt, c, familyFirstSlot, expertPackage(t, rt))
	assertPremiumBuffs(t, rt, c, familyGlobalSkill, "the Expert package")
	clock.Advance(time.Hour)
	out := mustUsePackage(t, rt, c, familySecondSlot, familyPackage(t, rt, familyPlusPackage))
	assertPremiumBuffs(t, rt, c, familyPlusSkill, "Plus over the Expert buff")
	if len(out.Broadcast) == 0 {
		t.Fatal("viewers were not told the standard buff ended")
	}
}

func TestAnEqualPremiumBuffSwitchesOver(t *testing.T) {
	rt, c, clock := familyRuntime(t)
	mustUsePackage(t, rt, c, familyFirstSlot, familyPackage(t, rt, familyOriginalPackage))
	assertPremiumBuffs(t, rt, c, familyOriginalSkill, "the original Gold Time package")
	clock.Advance(time.Hour)
	mustUsePackage(t, rt, c, familySecondSlot, expertPackage(t, rt))
	assertPremiumBuffs(t, rt, c, familyGlobalSkill, "the Expert package over the original")
	// The same buff while it runs is refused with the notice, not
	// dropped without an answer, and the package stays in the bag.
	clock.Advance(time.Hour)
	held := len(c.MissionInventory)
	out := usePackage(rt, c, familySecondSlot+1, expertPackage(t, rt))
	if code := itemUseFailureCode(out); code != errCodePremiumActive {
		t.Fatalf("a second Expert package = code %#x / %q, want the premium-active refusal", code, out.DiagnosticRefusal)
	}
	if len(c.MissionInventory) != held+1 {
		t.Fatal("the refused second Expert package was consumed")
	}
	assertPremiumBuffs(t, rt, c, familyGlobalSkill, "a second Expert package")
}

/*
================
TestATicketSwitchOverStillRecastsTheSameBuff

Silver Time and Gold Time (Global) cast the same standard buff; with the
switch-over on, the stronger package replaces the running one and its
buff, as before: the switch-over's own buffs never refuse it.
================
*/
func TestATicketSwitchOverStillRecastsTheSameBuff(t *testing.T) {
	rt, c, clock := familyRuntime(t)
	rt.PremiumUpgrade = true
	mustUsePackage(t, rt, c, familyFirstSlot, familyPackage(t, rt, familySilverPackage))
	clock.Advance(time.Hour)
	mustUsePackage(t, rt, c, familySecondSlot, familyPackage(t, rt, familyGlobalPackage))
	assertPremiumBuffs(t, rt, c, familyGlobalSkill, "Gold Time over Silver Time")
}
