/*
===========================================================================

premiumupgrade_test.go - the port-only premium upgrade (SRO_PREMIUM_UPGRADE)

With the flag on, a premium used while another runs replaces it
(owner 2026-12-03: players switch over; #1624 and #3146 allowed only
a higher grade): the old ticket's remaining time moves the new
ticket's end later, its board row ends, the new clock restarts
today's grant. A weaker ticket never cancels a stronger one, though:
below the running grade the native refusal stands (owner 2026-12-07,
#5962). Off (default) keeps the native 0x1894 refusal for every
premium while one runs.

===========================================================================
*/

package action

import (
	"encoding/json"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
premiumUpgradeTicket

One synthetic premium ticket at the 100% rates.
================
*/
func premiumUpgradeTicket(refID uint32, codename string, skillOnly bool, seconds, dailyMs float64) *enterworld.ItemRef {
	tid := int64(4)
	expPct, skillPct := float64(100), float64(100)
	if skillOnly {
		tid, expPct = 5, 0
	}
	return &enterworld.ItemRef{RefObjID: refID, Codename: codename, Country: 3,
		TypeIDs: [4]int64{3, 3, 13, tid}, ReqQuadTypes: [4]int64{-1, -1, -1, -1},
		NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1, "maxStack": 10,
			"itemParam1_29c": seconds, "itemParam3_2a4": dailyMs, "itemParam4_2a8": expPct, "itemParam5_2ac": skillPct})}
}

func holdTicket(c *enterworld.Character, slot uint8, ref *enterworld.ItemRef) {
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: int64(slot), RefObjID: ref.RefObjID,
		Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 1})
}

func useTicket(t *testing.T, rt *Runtime, c *enterworld.Character, slot uint8, ref *enterworld.ItemRef) OpResult {
	t.Helper()
	return rt.HandleItemUse(testDivision, c, wire.NewWriter(3).U8(slot).U16(ref.TypeFlags()).Payload())
}

func premiumUsePayload(slot uint8, ref *enterworld.ItemRef) []byte {
	return wire.NewWriter(3).U8(slot).U16(ref.TypeFlags()).Payload()
}

// Synthetic tickets spanning the shipped families and durations.
var (
	gold1D    = premiumUpgradeTicket(3701, "ITEM_MALL_GOLD_TIME_SERVICE_TICKET_1D", false, 86400, 10800000)
	gold4W    = premiumUpgradeTicket(3704, "ITEM_MALL_GOLD_TIME_SERVICE_TICKET_4W", false, 2419200, 10800000)
	gold8W    = premiumUpgradeTicket(3708, "ITEM_MALL_GOLD_TIME_SERVICE_TICKET_8W", false, 4838400, 10800000)
	skill4W   = premiumUpgradeTicket(3724, "ITEM_MALL_SKILL_GOLD_TIME_SERVICE_TICKET_4W", true, 2419200, 10800000)
	skillPlus = premiumUpgradeTicket(3745, "ITEM_MALL_SKILL_GOLD_TIME_SERVICE_TICKET_PLUS", true, 86400, 18000000)
)

func premiumUpgradeRuntime(t *testing.T, on bool, refs ...*enterworld.ItemRef) (*Runtime, *enterworld.Character, *fakeClock) {
	t.Helper()
	c := testCharacter()
	items := testItems()
	for _, ref := range refs {
		items[ref.Codename] = ref
	}
	rt, clock := newTestRuntime(c, items)
	rt.PremiumUpgrade = on
	return rt, c, clock
}

func hasFrame(frames []wire.Frame, opcode uint16) bool {
	for _, frame := range frames {
		if frame.Opcode == opcode {
			return true
		}
	}
	return false
}

/*
================
TestPremiumUpgradeFromEnv
================
*/
func TestPremiumUpgradeFromEnv(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "0": false, "on": true, "1": true, "TRUE": true} {
		t.Setenv(EnvPremiumUpgrade, value)
		if got := PremiumUpgradeFromEnv(); got != want {
			t.Fatalf("%s=%q: %v, want %v", EnvPremiumUpgrade, value, got, want)
		}
	}
}

/*
================
TestPremiumUpgradeOffKeepsTheNativeRefusal

Flag off: a higher grade still answers 0x1894 and nothing changes.
================
*/
func TestPremiumUpgradeOffKeepsTheNativeRefusal(t *testing.T) {
	rt, c, clock := premiumUpgradeRuntime(t, false, gold4W, gold8W)
	holdTicket(c, 25, gold4W)
	holdTicket(c, 26, gold8W)
	if out := useTicket(t, rt, c, 25, gold4W); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("first ticket = %+v", out.Frames)
	}
	assertItemUseRefusedUnchanged(t, rt, c, premiumUsePayload(26, gold8W), errCodePremiumActive)
	if c.PremiumClock == nil || c.PremiumClock.ItemRefObjID != gold4W.RefObjID || !premiumRunning(c, clock.NowMs()) {
		t.Fatalf("the refusal moved the running premium: %+v", c.PremiumClock)
	}
	for _, job := range c.ParamJobs {
		if job.ItemRefObjID != gold4W.RefObjID {
			t.Fatalf("job after refusal = %+v, want the 4-week ticket's", job)
		}
	}
}

/*
================
TestPremiumUpgradeReplacesWithAHigherGrade

Flag on: the 8-week use succeeds, the 4-week row ends, the new clock
restarts today in full, and the bonus runs under the new ticket.
================
*/
func TestPremiumUpgradeReplacesWithAHigherGrade(t *testing.T) {
	rt, c, clock := premiumUpgradeRuntime(t, true, gold4W, gold8W)
	holdTicket(c, 25, gold4W)
	holdTicket(c, 26, gold8W)
	if out := useTicket(t, rt, c, 25, gold4W); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("first ticket = %+v", out.Frames)
	}
	out := useTicket(t, rt, c, 26, gold8W)
	if out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("upgrade = %+v / %q", out.Frames, out.DiagnosticRefusal)
	}
	if !hasFrame(out.Frames, wire.OpParamJobEnd) || !hasFrame(out.Frames, wire.OpParamJobStart) {
		t.Fatalf("upgrade frames lack the old row's end or the new row's start: %+v", out.Frames)
	}
	now := clock.NowMs()
	for _, job := range c.ParamJobs {
		if job.ItemRefObjID != gold8W.RefObjID {
			t.Fatalf("job after upgrade = %+v, want only the 8-week ticket's", job)
		}
		if job.EndUnixMs != now+(4838400+2419200)*1000 {
			t.Fatalf("job end = %d, want %d (the new course plus the replaced ticket's full remaining course, credited at the same instant)", job.EndUnixMs, now+(4838400+2419200)*1000)
		}
	}
	if c.PremiumClock == nil || c.PremiumClock.ItemRefObjID != gold8W.RefObjID ||
		c.PremiumClock.StartUnixMs != now || c.PremiumClock.TodayMs != c.PremiumClock.DailyAllotmentMs ||
		c.PremiumClock.CarriedMs != 0 {
		t.Fatalf("clock after upgrade = %+v", c.PremiumClock)
	}
	if exp, _ := paramJobRewardBonus(c, 1000, 0, now); exp != 2000 {
		t.Fatalf("bonus after upgrade = %d, want doubled", exp)
	}
	if got := len(rt.paramJobOwners.keys()); got == 0 {
		t.Fatal("the owner fell out of the param-job pass")
	}
}

/*
================
TestPremiumSwitchOverTakesEqualButNotLowerGrades

The switch-over: a second ticket of the same grade replaces the
running premium and inherits its remaining time, so an equal switch
never loses paid time. A lower grade (the 1-day ticket over the
4-week one, same daily allotment, shorter course) keeps the native
refusal instead: a weaker scroll must not cancel a stronger premium
(owner 2026-12-07, #5962). Flag off, both keep the native refusal.
================
*/
func TestPremiumSwitchOverTakesEqualButNotLowerGrades(t *testing.T) {
	rt, c, clock := premiumUpgradeRuntime(t, true, gold1D, gold4W)
	holdTicket(c, 25, gold4W)
	holdTicket(c, 26, gold4W)
	holdTicket(c, 27, gold1D)
	if out := useTicket(t, rt, c, 25, gold4W); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("first ticket = %+v", out.Frames)
	}
	clock.Advance(7 * 24 * time.Hour)
	if out := useTicket(t, rt, c, 26, gold4W); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("equal grade = %+v / %q", out.Frames, out.DiagnosticRefusal)
	}
	// Four weeks fresh plus the three weeks the first ticket had left.
	assertPremiumEnds(t, c, gold4W, clock.NowMs()+(2419200+1814400)*1000)
	assertItemUseRefusedUnchanged(t, rt, c, premiumUsePayload(27, gold1D), errCodePremiumActive)
	assertPremiumEnds(t, c, gold4W, clock.NowMs()+(2419200+1814400)*1000)

	rt, c, _ = premiumUpgradeRuntime(t, false, gold1D, gold4W)
	holdTicket(c, 25, gold4W)
	holdTicket(c, 26, gold4W)
	holdTicket(c, 27, gold1D)
	if out := useTicket(t, rt, c, 25, gold4W); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("first ticket = %+v", out.Frames)
	}
	assertItemUseRefusedUnchanged(t, rt, c, premiumUsePayload(26, gold4W), errCodePremiumActive)
	assertItemUseRefusedUnchanged(t, rt, c, premiumUsePayload(27, gold1D), errCodePremiumActive)
}

/*
================
TestPremiumLowerRateNeverReplacesAHigherOneOnShippedData

The 60% and 100% EXP helpers every new character holds run the same
hours over the same day, so only their rates tell them apart. The 60%
one is refused over a running 100% one and is not used up; the 100% one
replaces the 60% one. The four-week 50% ticket is refused over the
one-day 100% helper too, and the helper does not lift that ticket's
weeks to 100%. The skill tickets compare their skill EXP rate.
================
*/
func TestPremiumLowerRateNeverReplacesAHigherOneOnShippedData(t *testing.T) {
	const (
		helper60  = "ITEM_ETC_E060118_60EXP_HELP"
		helper100 = "ITEM_ETC_E060118_100EXP_HELP"
		ticket50  = "ITEM_MALL_SILVER_TIME_SERVICE_TICKET_4W"
		skill50   = "ITEM_MALL_SKILL_SILVER_TIME_SERVICE_TICKET_1D"
		skill100  = "ITEM_MALL_SKILL_GOLD_TIME_SERVICE_TICKET_1D"
		firstSlot = 41
		// The 100% helper asks for level 10.
		userLevel  = 90
		secondSlot = 42
	)
	for _, use := range []struct {
		running, incoming string
		replaces          bool
	}{
		{helper100, helper60, false},
		{helper60, helper100, true},
		{helper100, ticket50, false},
		{ticket50, helper100, false},
		{helper100, helper100, true},
		{helper60, helper60, true},
		{skill100, skill50, false},
		{skill50, skill100, true},
	} {
		t.Run(use.incoming+" over "+use.running, func(t *testing.T) {
			rt, c, _, _ := goldTimeRuntime(t)
			rt.PremiumUpgrade = true
			level := int64(userLevel)
			c.Level = &level
			running, incoming := shippedTicket(t, rt, use.running), shippedTicket(t, rt, use.incoming)
			holdTicket(c, firstSlot, running)
			holdTicket(c, secondSlot, incoming)
			if out := useTicket(t, rt, c, firstSlot, running); out.Frames[0].Payload[0] != wire.ResultSuccess {
				t.Fatalf("first ticket = %+v / %q", out.Frames, out.DiagnosticRefusal)
			}
			if !use.replaces {
				assertItemUseRefusedUnchanged(t, rt, c, premiumUsePayload(secondSlot, incoming), errCodePremiumActive)
				return
			}
			if out := useTicket(t, rt, c, secondSlot, incoming); out.Frames[0].Payload[0] != wire.ResultSuccess {
				t.Fatalf("second ticket = %+v / %q", out.Frames, out.DiagnosticRefusal)
			}
			if c.PremiumClock == nil || c.PremiumClock.ItemRefObjID != incoming.RefObjID {
				t.Fatalf("clock = %+v, want %s", c.PremiumClock, incoming.Codename)
			}
		})
	}
}

/*
================
shippedTicket
================
*/
func shippedTicket(t *testing.T, rt *Runtime, codename string) *enterworld.ItemRef {
	t.Helper()
	ref, found := rt.deps.ItemReferences().ItemRefByCodename(codename)
	if !found {
		t.Fatalf("shipped ticket %s missing", codename)
	}
	return ref
}

/*
================
assertPremiumEnds

Every live keeper belongs to ticket and ends at end, and the daily
clock follows it.
================
*/
func assertPremiumEnds(t *testing.T, c *enterworld.Character, ticket *enterworld.ItemRef, end int64) {
	t.Helper()
	for _, job := range c.ParamJobs {
		if job.ItemRefObjID != ticket.RefObjID || job.EndUnixMs != end {
			t.Fatalf("job = %+v, want %s ending at %d", job, ticket.Codename, end)
		}
	}
	if c.PremiumClock == nil || c.PremiumClock.ItemRefObjID != ticket.RefObjID || c.PremiumClock.EndUnixMs != end {
		t.Fatalf("clock = %+v, want %s ending at %d", c.PremiumClock, ticket.Codename, end)
	}
}

/*
================
TestPremiumSwitchOverCrossesFromFullToSkill

A skill ticket used over a running full premium switches over too
(the reverse of #3146's crossing), with the full premium's time
credited; flag off refuses.
================
*/
func TestPremiumSwitchOverCrossesFromFullToSkill(t *testing.T) {
	for _, on := range []bool{true, false} {
		rt, c, clock := premiumUpgradeRuntime(t, on, gold4W, skillPlus)
		holdTicket(c, 25, gold4W)
		holdTicket(c, 26, skillPlus)
		if out := useTicket(t, rt, c, 25, gold4W); out.Frames[0].Payload[0] != wire.ResultSuccess {
			t.Fatalf("gold ticket = %+v", out.Frames)
		}
		if !on {
			assertItemUseRefusedUnchanged(t, rt, c, premiumUsePayload(26, skillPlus), errCodePremiumActive)
			continue
		}
		if out := useTicket(t, rt, c, 26, skillPlus); out.Frames[0].Payload[0] != wire.ResultSuccess {
			t.Fatalf("skill over gold = %+v / %q", out.Frames, out.DiagnosticRefusal)
		}
		assertPremiumEnds(t, c, skillPlus, clock.NowMs()+(86400+2419200)*1000)
	}
}

/*
================
TestPremiumUpgradeCrossesFromSkillToFullPremium

The #3146 crossing: with the flag on, an equal-grade full premium
used over a running skill-only ticket replaces it on the #1624 terms
(remaining time credited, clock restarts in full). A lower grade no
longer crosses in either direction - the weaker ticket keeps the
native refusal and the running one stands (#5962); with the flag off
the refusal stands for every use.
================
*/
func TestPremiumUpgradeCrossesFromSkillToFullPremium(t *testing.T) {
	rt, c, clock := premiumUpgradeRuntime(t, true, skill4W, gold4W, gold1D)
	holdTicket(c, 25, skill4W)
	holdTicket(c, 26, gold4W)
	holdTicket(c, 27, gold1D)
	if out := useTicket(t, rt, c, 25, skill4W); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("skill ticket = %+v", out.Frames)
	}
	out := useTicket(t, rt, c, 26, gold4W)
	if out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("crossing = %+v / %q", out.Frames, out.DiagnosticRefusal)
	}
	if !hasFrame(out.Frames, wire.OpParamJobEnd) || !hasFrame(out.Frames, wire.OpParamJobStart) {
		t.Fatalf("crossing frames lack the old row's end or the new row's start: %+v", out.Frames)
	}
	now := clock.NowMs()
	for _, job := range c.ParamJobs {
		if job.ItemRefObjID != gold4W.RefObjID {
			t.Fatalf("job after crossing = %+v, want only the full premium's", job)
		}
		if job.EndUnixMs != now+(2419200+2419200)*1000 {
			t.Fatalf("job end = %d, want %d (the new course plus the replaced skill ticket's full remaining course, credited at the same instant)", job.EndUnixMs, now+(2419200+2419200)*1000)
		}
	}
	if c.PremiumClock == nil || c.PremiumClock.ItemRefObjID != gold4W.RefObjID ||
		c.PremiumClock.StartUnixMs != now || c.PremiumClock.TodayMs != c.PremiumClock.DailyAllotmentMs ||
		c.PremiumClock.CarriedMs != 0 {
		t.Fatalf("clock after crossing = %+v", c.PremiumClock)
	}
	if exp, _ := paramJobRewardBonus(c, 1000, 0, now); exp != 2000 {
		t.Fatalf("bonus after crossing = %d, want doubled", exp)
	}
	// A lower grade no longer switches over after a crossing (#5962):
	// the refusal leaves the crossed-to premium exactly as it stood.
	assertItemUseRefusedUnchanged(t, rt, c, premiumUsePayload(27, gold1D), errCodePremiumActive)
	assertPremiumEnds(t, c, gold4W, now+(2419200+2419200)*1000)

	// Nor does a lower-grade full premium free a longer skill ticket.
	rt, c, clock = premiumUpgradeRuntime(t, true, skill4W, gold1D)
	holdTicket(c, 25, skill4W)
	holdTicket(c, 26, gold1D)
	if out := useTicket(t, rt, c, 25, skill4W); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("skill ticket = %+v", out.Frames)
	}
	assertItemUseRefusedUnchanged(t, rt, c, premiumUsePayload(26, gold1D), errCodePremiumActive)
	if c.PremiumClock == nil || c.PremiumClock.ItemRefObjID != skill4W.RefObjID || !premiumRunning(c, clock.NowMs()) {
		t.Fatalf("the weaker ticket moved the running skill ticket: %+v", c.PremiumClock)
	}

	// Flag off, the same use keeps the native refusal and the skill
	// ticket keeps running.
	rt, c, clock = premiumUpgradeRuntime(t, false, skill4W, gold4W)
	holdTicket(c, 25, skill4W)
	holdTicket(c, 26, gold4W)
	if out := useTicket(t, rt, c, 25, skill4W); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("skill ticket = %+v", out.Frames)
	}
	assertItemUseRefusedUnchanged(t, rt, c, premiumUsePayload(26, gold4W), errCodePremiumActive)
	if c.PremiumClock == nil || c.PremiumClock.ItemRefObjID != skill4W.RefObjID || !premiumRunning(c, clock.NowMs()) {
		t.Fatalf("the flag-off refusal moved the running skill ticket: %+v", c.PremiumClock)
	}
}

/*
================
TestPremiumUpgradePackageReplacesOnShippedData

The shipped chain: a running 1-day Gold Time ticket, then the Gold
Time package (its embedded 4-week ticket) — a replacement with the
flag on, the native refusal with it off.
================
*/
func TestPremiumUpgradePackageReplacesOnShippedData(t *testing.T) {
	for _, on := range []bool{true, false} {
		rt, c, clock, pack := goldTimeRuntime(t)
		rt.PremiumUpgrade = on
		oneDay, found := rt.deps.ItemReferences().ItemRefByCodename("ITEM_MALL_GOLD_TIME_SERVICE_TICKET_1D")
		if !found {
			t.Fatal("shipped 1-day Gold Time ticket missing")
		}
		holdTicket(c, 42, oneDay)
		if out := useTicket(t, rt, c, 42, oneDay); out.Frames[0].Payload[0] != wire.ResultSuccess {
			t.Fatalf("1-day ticket = %+v / %q", out.Frames, out.DiagnosticRefusal)
		}
		if on {
			out := useTicket(t, rt, c, 40, pack)
			if out.Frames[0].Payload[0] != wire.ResultSuccess {
				t.Fatalf("package upgrade = %+v / %q", out.Frames, out.DiagnosticRefusal)
			}
			if !hasFrame(out.Frames, wire.OpParamJobEnd) {
				t.Fatal("the replaced ticket's board row never ended")
			}
			inner, _ := rt.deps.ItemReferences().ItemRefByCodename("ITEM_PRE_GOLTAM_4W")
			if c.PremiumClock == nil || c.PremiumClock.ItemRefObjID != inner.RefObjID {
				t.Fatalf("clock after package upgrade = %+v, want the embedded 4-week ticket", c.PremiumClock)
			}
			if len(c.CompositeJobs) == 0 {
				t.Fatal("the package's other entries did not install")
			}
		} else {
			assertItemUseRefusedUnchanged(t, rt, c, premiumUsePayload(40, pack), errCodePremiumActive)
			if c.PremiumClock == nil || c.PremiumClock.ItemRefObjID != oneDay.RefObjID || !premiumRunning(c, clock.NowMs()) {
				t.Fatal("the flag-off refusal moved the running premium")
			}
		}
	}
}

/*
================
TestPremiumUpgradePersistsThroughRelog

The swap commits in the one character transaction: a save/reload at
any point sees the new premium whole (no half-swapped state).
================
*/
func TestPremiumUpgradePersistsThroughRelog(t *testing.T) {
	rt, c, clock := premiumUpgradeRuntime(t, true, gold4W, gold8W)
	holdTicket(c, 25, gold4W)
	holdTicket(c, 26, gold8W)
	useTicket(t, rt, c, 25, gold4W)
	useTicket(t, rt, c, 26, gold8W)
	saved, err := json.Marshal(c)
	if err != nil {
		t.Fatal(err)
	}
	back := testCharacter()
	if err := json.Unmarshal(saved, back); err != nil {
		t.Fatal(err)
	}
	if len(back.ParamJobs) != len(c.ParamJobs) || back.PremiumClock == nil ||
		back.PremiumClock.ItemRefObjID != gold8W.RefObjID {
		t.Fatalf("reloaded premium = jobs %+v clock %+v", back.ParamJobs, back.PremiumClock)
	}
	for i := range c.ParamJobs {
		if back.ParamJobs[i] != c.ParamJobs[i] {
			t.Fatalf("reloaded job %d = %+v, want %+v", i, back.ParamJobs[i], c.ParamJobs[i])
		}
	}
	if !premiumRunning(back, clock.NowMs()) {
		t.Fatal("the reloaded premium no longer runs")
	}
}

/*
================
TestPremiumUpgradeCreditsTheReplacedTicketsRemainingTime

Owner decision (#1624): the replaced ticket's unused time is not
lost - a 4-week ticket upgraded with 3 weeks left moves the new
ticket's end to now + its own course + 3 weeks. The daily clock
still restarts fresh (full grant, no carry).
================
*/
func TestPremiumUpgradeCreditsTheReplacedTicketsRemainingTime(t *testing.T) {
	rt, c, clock := premiumUpgradeRuntime(t, true, gold4W, gold8W)
	holdTicket(c, 25, gold4W)
	holdTicket(c, 26, gold8W)
	if out := useTicket(t, rt, c, 25, gold4W); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("first ticket = %+v", out.Frames)
	}
	// One week of the 4-week course spent: 3 weeks remain.
	clock.Advance(7 * 24 * time.Hour)
	if out := useTicket(t, rt, c, 26, gold8W); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("upgrade = %+v / %q", out.Frames, out.DiagnosticRefusal)
	}
	now := clock.NowMs()
	wantEnd := now + (4838400+1814400)*1000
	for _, job := range c.ParamJobs {
		if job.ItemRefObjID != gold8W.RefObjID {
			t.Fatalf("job after upgrade = %+v, want only the 8-week ticket's", job)
		}
		if job.EndUnixMs != wantEnd {
			t.Fatalf("job end = %d, want %d (new course plus the 3 credited weeks)", job.EndUnixMs, wantEnd)
		}
	}
	if c.PremiumClock == nil || c.PremiumClock.ItemRefObjID != gold8W.RefObjID ||
		c.PremiumClock.StartUnixMs != now || c.PremiumClock.EndUnixMs != wantEnd ||
		c.PremiumClock.TodayMs != c.PremiumClock.DailyAllotmentMs || c.PremiumClock.CarriedMs != 0 {
		t.Fatalf("clock after upgrade = %+v, want a fresh clock ending at %d", c.PremiumClock, wantEnd)
	}
}

/*
================
TestPremiumUpgradePackageCreditsTheReplacedTicketsRemainingTime

The package path credits too: a 1-day Gold Time ticket with 12 hours
left, replaced by the Gold Time package's embedded 4-week ticket,
runs until now + 4 weeks + 12 hours.
================
*/
func TestPremiumUpgradePackageCreditsTheReplacedTicketsRemainingTime(t *testing.T) {
	rt, c, clock, pack := goldTimeRuntime(t)
	rt.PremiumUpgrade = true
	oneDay, found := rt.deps.ItemReferences().ItemRefByCodename("ITEM_MALL_GOLD_TIME_SERVICE_TICKET_1D")
	if !found {
		t.Fatal("shipped 1-day Gold Time ticket missing")
	}
	inner, found := rt.deps.ItemReferences().ItemRefByCodename("ITEM_PRE_GOLTAM_4W")
	if !found {
		t.Fatal("shipped embedded 4-week Gold Time ticket missing")
	}
	holdTicket(c, 42, oneDay)
	if out := useTicket(t, rt, c, 42, oneDay); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("1-day ticket = %+v / %q", out.Frames, out.DiagnosticRefusal)
	}
	clock.Advance(12 * time.Hour)
	if out := useTicket(t, rt, c, 40, pack); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("package upgrade = %+v / %q", out.Frames, out.DiagnosticRefusal)
	}
	now := clock.NowMs()
	wantEnd := now + (2419200+43200)*1000
	sawInner := false
	for _, job := range c.ParamJobs {
		if job.ItemRefObjID != inner.RefObjID {
			continue
		}
		sawInner = true
		if job.EndUnixMs != wantEnd {
			t.Fatalf("package job end = %d, want %d (4 weeks plus the credited 12 hours)", job.EndUnixMs, wantEnd)
		}
	}
	if !sawInner {
		t.Fatalf("no jobs under the embedded ticket after the package upgrade: %+v", c.ParamJobs)
	}
	if c.PremiumClock == nil || c.PremiumClock.ItemRefObjID != inner.RefObjID || c.PremiumClock.EndUnixMs != wantEnd {
		t.Fatalf("clock after package upgrade = %+v, want the embedded ticket ending at %d", c.PremiumClock, wantEnd)
	}
}

/*
================
TestPremiumSwitchOverPlusOverPlusOnShippedData

The reported case: a Premium Plus package used while a Premium Plus
runs. Flag on, the second package's ticket replaces the first and
inherits its remaining time; flag off, the native refusal stands.
================
*/
func TestPremiumSwitchOverPlusOverPlusOnShippedData(t *testing.T) {
	for _, on := range []bool{true, false} {
		rt, c, clock, _ := goldTimeRuntime(t)
		rt.PremiumUpgrade = on
		plus, found := rt.deps.ItemReferences().ItemRefByCodename("ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS")
		if !found {
			t.Fatal("shipped Premium Plus package missing")
		}
		inner, found := rt.deps.ItemReferences().ItemRefByCodename("ITEM_PRE_GOLTAM_4W_PLUS")
		if !found {
			t.Fatal("shipped Premium Plus ticket missing")
		}
		holdPackage(c, 41, plus)
		holdPackage(c, 42, plus)
		if out := rt.HandleItemUse(testDivision, c, premiumUsePayload(41, plus)); out.Frames[0].Payload[0] != wire.ResultSuccess {
			t.Fatalf("first Plus = %+v / %q", out.Frames, out.DiagnosticRefusal)
		}
		clock.Advance(24 * time.Hour)
		if !on {
			assertItemUseRefusedUnchanged(t, rt, c, premiumUsePayload(42, plus), errCodePremiumActive)
			continue
		}
		if out := rt.HandleItemUse(testDivision, c, premiumUsePayload(42, plus)); out.Frames[0].Payload[0] != wire.ResultSuccess {
			t.Fatalf("second Plus = %+v / %q", out.Frames, out.DiagnosticRefusal)
		}
		// Four weeks fresh plus the 27 days the first Plus had left.
		assertPremiumEnds(t, c, inner, clock.NowMs()+(2419200+2332800)*1000)
		// The first package's buff left with its ticket: one hand, not two.
		if len(c.TimedSkillJobs) != 1 {
			t.Fatalf("timed buffs after the switch = %+v, want only the second package's", c.TimedSkillJobs)
		}
	}
}

/*
================
TestPremiumUpgradeWeakerOverPlusRefusedOnShippedData

Owner 2026-12-07 (#5962): a weaker scroll must not cancel a stronger
premium. With the flag on, the shipped 1-day Gold Time ticket used
while a Premium Plus runs keeps the native refusal: nothing is
consumed and the Plus runs on untouched.
================
*/
func TestPremiumUpgradeWeakerOverPlusRefusedOnShippedData(t *testing.T) {
	rt, c, clock, _ := goldTimeRuntime(t)
	rt.PremiumUpgrade = true
	plus, found := rt.deps.ItemReferences().ItemRefByCodename("ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS")
	if !found {
		t.Fatal("shipped Premium Plus package missing")
	}
	inner, found := rt.deps.ItemReferences().ItemRefByCodename("ITEM_PRE_GOLTAM_4W_PLUS")
	if !found {
		t.Fatal("shipped Premium Plus ticket missing")
	}
	oneDay, found := rt.deps.ItemReferences().ItemRefByCodename("ITEM_MALL_GOLD_TIME_SERVICE_TICKET_1D")
	if !found {
		t.Fatal("shipped 1-day Gold Time ticket missing")
	}
	holdPackage(c, 41, plus)
	holdTicket(c, 42, oneDay)
	if out := rt.HandleItemUse(testDivision, c, premiumUsePayload(41, plus)); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("Premium Plus = %+v / %q", out.Frames, out.DiagnosticRefusal)
	}
	assertItemUseRefusedUnchanged(t, rt, c, premiumUsePayload(42, oneDay), errCodePremiumActive)
	if c.PremiumClock == nil || c.PremiumClock.ItemRefObjID != inner.RefObjID || !premiumRunning(c, clock.NowMs()) {
		t.Fatalf("the weaker ticket moved the running Premium Plus: %+v", c.PremiumClock)
	}
	for _, job := range c.ParamJobs {
		if job.Param == paramPremiumExpRate && job.ItemRefObjID != inner.RefObjID {
			t.Fatalf("premium keeper after refusal = %+v, want only the Plus ticket's", job)
		}
	}
}

/*
================
holdPackage

A premium package sits in the mission inventory, as the mall delivers it.
================
*/
func holdPackage(c *enterworld.Character, slot uint8, ref *enterworld.ItemRef) {
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: int64(slot), RefObjID: ref.RefObjID,
		Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 1})
}
