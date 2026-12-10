/*
===========================================================================

skinchange_rules_test.go - the skin change scroll's wave 1 rules

===========================================================================
*/

package action

import (
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
)

const (
	skinRulesTestNowUnix = 1_800_000_000
	skinRulesDaySeconds  = 24 * 60 * 60
	skinManModel         = 1907
	skinWomanModel       = 1920
	skinManShape         = 0x31
	skinOtherManShape    = 0x22
	skinWomanShape       = 0x22
)

/*
================
skinRulesFixture

The skin fixture with the rules on, the clock at skinRulesTestNowUnix
and the scroll row bound or not.
================
*/
func skinRulesFixture(t *testing.T, bound bool) (*Runtime, *enterworld.Character, *enterworld.ItemRef) {
	t.Helper()
	rt, c, scroll := skinFixture(t)
	rt.SkinChangeRules = true
	rt.Now = func() time.Time { return time.Unix(skinRulesTestNowUnix, 0) }
	row := &c.MissionInventory[len(c.MissionInventory)-1]
	row.CharacterBound = bound
	return rt, c, scroll
}

/*
================
skinUseSettled

One use, then the reload's teleport mode cleared so the next use starts
from a standing character.
================
*/
func skinUseSettled(rt *Runtime, c *enterworld.Character, scroll *enterworld.ItemRef, model uint32, shape uint8) OpResult {
	out := skinUse(rt, c, scroll, model, shape)
	c.NativeTeleportMode = 0
	return out
}

/*
================
TestSkinCooldownRefusesASecondSexChange

A change of sex starts the 30 days; a second one inside them is refused
with the day it opens, and a change within the same sex still works.
================
*/
func TestSkinCooldownRefusesASecondSexChange(t *testing.T) {
	rt, c, scroll := skinRulesFixture(t, false)
	if skinUseSettled(rt, c, scroll, skinWomanModel, skinWomanShape); c.ModelRef == nil || *c.ModelRef != skinWomanModel {
		t.Fatal("the first change of sex was refused")
	}
	if c.SexChangedUnix != skinRulesTestNowUnix || c.SexChanges != 1 {
		t.Fatalf("record %d / %d, want %d / 1", c.SexChangedUnix, c.SexChanges, skinRulesTestNowUnix)
	}
	out := skinUseSettled(rt, c, scroll, skinManModel, skinManShape)
	if *c.ModelRef != skinWomanModel || !strings.Contains(out.DiagnosticRefusal, "again on") {
		t.Fatalf("second change of sex: model %d, refusal %q", *c.ModelRef, out.DiagnosticRefusal)
	}
	if skinUseSettled(rt, c, scroll, skinWomanModel, 0x33); *c.BodyShapeByte != 0x33 {
		t.Fatalf("a same-sex change was refused: shape %#x", *c.BodyShapeByte)
	}
	if c.SexChanges != 1 {
		t.Fatalf("a same-sex change counted: %d", c.SexChanges)
	}
}

/*
================
TestSkinCooldownOpensAfterThirtyDays
================
*/
func TestSkinCooldownOpensAfterThirtyDays(t *testing.T) {
	rt, c, scroll := skinRulesFixture(t, false)
	c.SexChangedUnix = skinRulesTestNowUnix - skinCooldownSeconds
	if skinUseSettled(rt, c, scroll, skinWomanModel, skinWomanShape); c.ModelRef == nil || *c.ModelRef != skinWomanModel {
		t.Fatal("the change of sex 30 days on was refused")
	}
	c.SexChangedUnix = skinRulesTestNowUnix - skinRulesDaySeconds
	if skinUseSettled(rt, c, scroll, skinManModel, skinManShape); *c.ModelRef != skinWomanModel {
		t.Fatal("a change of sex one day on was admitted")
	}
}

/*
================
TestSkinRulesOffKeepsTheNativeScroll

Off, two changes of sex in a row both work and nothing is recorded.
================
*/
func TestSkinRulesOffKeepsTheNativeScroll(t *testing.T) {
	rt, c, scroll := skinRulesFixture(t, false)
	rt.SkinChangeRules = false
	skinUseSettled(rt, c, scroll, skinWomanModel, skinWomanShape)
	if skinUseSettled(rt, c, scroll, skinManModel, skinManShape); c.ModelRef == nil || *c.ModelRef != skinManModel {
		t.Fatal("the native scroll refused a second change of sex")
	}
	if c.SexChangedUnix != 0 || c.SexChanges != 0 {
		t.Fatalf("record %d / %d with the rules off", c.SexChangedUnix, c.SexChanges)
	}
}

/*
================
TestStarterSkinScrollSkipsTheCooldown

The bound starter copy changes sex inside the cooldown, spends the
starter count and is not counted toward the price.
================
*/
func TestStarterSkinScrollSkipsTheCooldown(t *testing.T) {
	rt, c, scroll := skinRulesFixture(t, true)
	c.StarterSkinScrolls = 1
	c.SexChangedUnix = skinRulesTestNowUnix - skinRulesDaySeconds
	if skinUseSettled(rt, c, scroll, skinWomanModel, skinWomanShape); c.ModelRef == nil || *c.ModelRef != skinWomanModel {
		t.Fatal("the starter copy was refused inside the cooldown")
	}
	if c.StarterSkinScrolls != 0 || c.SexChanges != 0 || c.SexChangedUnix != skinRulesTestNowUnix-skinRulesDaySeconds {
		t.Fatalf("starter %d, changes %d, stamp %d", c.StarterSkinScrolls, c.SexChanges, c.SexChangedUnix)
	}
}

/*
================
TestStarterSkinScrollIsRefusedAboveLevel40
================
*/
func TestStarterSkinScrollIsRefusedAboveLevel40(t *testing.T) {
	rt, c, scroll := skinRulesFixture(t, true)
	c.StarterSkinScrolls = 2
	level := int64(skinStarterMaxLevel + 1)
	c.Level = &level
	out := skinUseSettled(rt, c, scroll, skinManModel, skinOtherManShape)
	if c.ModelRef != nil || !strings.Contains(out.DiagnosticRefusal, skinStarterNotice) {
		t.Fatalf("starter copy above 40: model %v, refusal %q", c.ModelRef, out.DiagnosticRefusal)
	}
}

/*
================
TestStarterSkinScrollLeavesAtLevel41

The level-up hook takes the starter copy out at 41 and not before; an
earned bound copy beside it stays.
================
*/
func TestStarterSkinScrollLeavesAtLevel41(t *testing.T) {
	rt, c, _ := skinRulesFixture(t, true)
	c.StarterSkinScrolls = 1
	level := int64(skinStarterMaxLevel)
	c.Level = &level
	if frames := rt.RetireStarterSkinScroll(c); frames != nil || boundSkinScrolls(c) != 2 {
		t.Fatalf("level 40 retired the copy: %d frames, %d held", len(frames), boundSkinScrolls(c))
	}
	level = skinStarterMaxLevel + 1
	if frames := rt.RetireStarterSkinScroll(c); len(frames) == 0 || boundSkinScrolls(c) != 1 || c.StarterSkinScrolls != 0 {
		t.Fatalf("level 41: %d frames, %d held, starter %d", len(frames), boundSkinScrolls(c), c.StarterSkinScrolls)
	}
}

/*
================
TestSexChangeTellsTheGuild

After the door closes, every member of the character's guild, itself
included, gets "<name> changed form"; a same-sex change tells nobody.
================
*/
func TestSexChangeTellsTheGuild(t *testing.T) {
	rt, c, scroll := skinRulesFixture(t, false)
	const guildID = 77
	c.GuildID = new(int64)
	*c.GuildID = guildID
	members := []domain.GuildMemberRecord{{CharID: 1, Name: c.Name}, {CharID: 2, Name: "Officer"}}
	rt.Guilds = battleArenaGuilds{guild: domain.GuildRecord{ID: guildID}, members: members}
	told := map[string]int{}
	rt.PushCharacterFrames = func(_ string, name string, frames []wire.Frame) {
		told[name] += chatLinesSaying(frames, c.Name+" changed form")
	}
	skinUseSettled(rt, c, scroll, skinManModel, skinOtherManShape)
	if len(told) != 0 {
		t.Fatalf("a same-sex change told %v", told)
	}
	skinUseSettled(rt, c, scroll, skinWomanModel, skinWomanShape)
	if told[c.Name] != 1 || told["Officer"] != 1 {
		t.Fatalf("guild told %v, want each member once", told)
	}
}

/*
================
chatLinesSaying

How many chat broadcasts in frames carry exactly the line want.
================
*/
func chatLinesSaying(frames []wire.Frame, want string) int {
	count := 0
	for _, frame := range frames {
		if frame.Opcode != chat.OpChatBroadcast {
			continue
		}
		if _, _, line, ok := chat.DecodeChatBroadcastNamed(frame.Payload); ok && line == want {
			count++
		}
	}
	return count
}

/*
================
TestSkinScrollHonorPriceRises

The Honor Shop's bound scroll costs 150, 300, then 450 honor by the
buyer's changes; an earned scroll still held counts as a change to
come, the starter copy does not; any other offer pays its own price.
================
*/
func TestSkinScrollHonorPriceRises(t *testing.T) {
	const base = 150
	scroll := commerce.Offer{Ref: &enterworld.ItemRef{Codename: enterworld.SkinChangeScrollCodename},
		HonorPrice: base, CharacterBound: true}
	c := testCharacter()
	for changes, want := range []uint64{base, 2 * base, 3 * base, 3 * base} {
		c.SexChanges = uint8(changes)
		if got := skinScrollHonorPrice(c, scroll); got != want {
			t.Fatalf("after %d changes: %d honor, want %d", changes, got, want)
		}
	}
	c.SexChanges = 0
	c.StarterSkinScrolls = 1
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: skinScrollSlot,
		Codename: enterworld.SkinChangeScrollCodename, StackCount: 1, CharacterBound: true})
	if got := skinScrollHonorPrice(c, scroll); got != base {
		t.Fatalf("holding the starter copy: %d honor, want %d", got, base)
	}
	c.StarterSkinScrolls = 0
	if got := skinScrollHonorPrice(c, scroll); got != 2*base {
		t.Fatalf("holding an earned scroll: %d honor, want %d", got, 2*base)
	}
	other := scroll
	other.CharacterBound = false
	if got := skinScrollHonorPrice(c, other); got != base {
		t.Fatalf("an unbound listing: %d honor, want its own %d", got, base)
	}
}
