/*
===========================================================================

gacha_earned_test.go - bound Gacha Cards from Styria wins and CTF results.
Unique kills use shared ground cards independently of this grant.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/inventory"
)

// The card's reference in these fixtures, beside each rig's own items.
const earnedCardRefObjID = 900

/*
================
withEarnedCard

The rig's items plus the Gacha Card, so its grant resolves.
================
*/
func withEarnedCard(items staticItemSource) staticItemSource {
	items[gacha.CardCodename] = &enterworld.ItemRef{RefObjID: earnedCardRefObjID, Codename: gacha.CardCodename,
		TypeIDs: [4]int64{3, 3, 14, 1}}
	return items
}

/*
================
earnedCards

The cards a character holds, and whether every one is bound.
================
*/
func earnedCards(c *enterworld.Character) (count int64, allBound bool) {
	allBound = true
	for _, row := range c.MissionInventory {
		if row.Codename != gacha.CardCodename {
			continue
		}
		count += row.StackCount
		allBound = allBound && row.CharacterBound
	}
	return count, allBound
}

/*
================
TestEarnedCardsFollowTheSwitch
================
*/
func TestEarnedCardsFollowTheSwitch(t *testing.T) {
	rt := &Runtime{}
	if cards := rt.earnedGachaCards(); cards != nil {
		t.Fatalf("switch off paid %+v", cards)
	}
	rt.GachaEarnSources = true
	cards := rt.earnedGachaCards()
	if len(cards) != 1 || cards[0].Codename != gacha.CardCodename || cards[0].Count != 1 || !cards[0].CharacterBound {
		t.Fatalf("switch on paid %+v, want one bound card", cards)
	}
	t.Setenv(EnvGachaEarnSources, "on")
	if !GachaEarnSourcesFromEnv() {
		t.Fatal("on did not read as on")
	}
	t.Setenv(EnvGachaEarnSources, "")
	if GachaEarnSourcesFromEnv() {
		t.Fatal("unset read as on")
	}
}

/*
================
TestStyriaWinPaysABoundCard
================
*/
func TestStyriaWinPaysABoundCard(t *testing.T) {
	for _, on := range []bool{true, false} {
		hunter := styriaTestCharacter(1, "Hunter", domain.JobHunter)
		thief := styriaTestCharacter(2, "Thief", domain.JobThief)
		rt, clock := newStyriaRuntime(t, hunter, thief)
		rt.deps.(*enterworld.Deps).Items = withEarnedCard(testItems())
		rt.GachaEarnSources = on
		match := styriaStartApplied(t, rt, clock, hunter, thief)
		rt.styriaRecordDeath(testDivision, thief, hunter, clock.NowMs())
		clock.now = time.UnixMilli(match.endsMs)
		rt.advanceStyriaMatches(clock.NowMs())

		won, bound := earnedCards(hunter)
		if on && (won != 1 || !bound) || !on && won != 0 {
			t.Fatalf("switch %t: the winner holds %d cards (bound %t)", on, won, bound)
		}
		if lost, _ := earnedCards(thief); lost != 0 {
			t.Fatalf("switch %t: the loser holds %d cards", on, lost)
		}
	}
}

/*
================
TestFlagWarPaysBoundCardsAtFinish
================
*/
func TestFlagWarPaysBoundCardsAtFinish(t *testing.T) {
	for _, on := range []bool{true, false} {
		players := []*enterworld.Character{
			flagWarPlayer(11, "Alpha", 30), flagWarPlayer(12, "Bravo", 40),
			flagWarPlayer(13, "Charly", 50), flagWarPlayer(14, "Delta", 60),
		}
		rig := newFlagWarMatchRuntimeWithItems(t, withEarnedCard(flagWarMatchTestItems()), players...)
		rig.rt.GachaEarnSources = on
		rig.rt.FlagWar.ResultCards = true
		match := rig.startMatch(t, players...)
		rig.clock.now = time.UnixMilli(match.startMs)
		bravo := players[1]
		rig.rt.advanceFlagWarMatches(match.startMs + 1)
		rig.movePlayer(bravo, flagWarPoleSpawns[0])
		rig.selectObject(t, bravo, flagWarObjectGID(flagWarSlotPole0))
		rig.rt.advanceFlagWarMatches(match.startMs + 6000)
		rig.movePlayer(bravo, flagWarPoleSpawns[2])
		rig.selectObject(t, bravo, flagWarObjectGID(flagWarSlotPole0+2))
		rig.rt.advanceFlagWarMatches(match.startMs + 12000)
		if !match.poles[2] {
			t.Fatal("Bravo never scored")
		}

		if got, _ := earnedCards(bravo); got != 0 {
			t.Fatal("capture paid before the result")
		}
		match.honor.creditLocked(players[0].ID)
		events := watchCards(rig.rt)
		rig.rt.advanceFlagWarMatches(match.endsMs)
		rig.rt.advanceFlagWarMatches(match.endsMs + 1)
		for _, p := range players {
			want := int64(0)
			if on && (p == bravo || p == players[0]) {
				want = 1
				if match.participants[p.ID].team == 1 {
					want = 3
				}
			}
			if got, bound := earnedCards(p); got != want || got > 0 && !bound {
				t.Errorf("%s holds %d (bound %t), want %d", p.Name, got, bound, want)
			}
		}
		if on && len(*events) != 4 {
			t.Fatalf("expected 4 individual cards, got %d", len(*events))
		}
	}
}

/*
================
TestFlagWarDrawPaysHumansOnly
================
*/
func TestFlagWarDrawPaysHumansOnly(t *testing.T) {
	a := flagWarPlayer(11, "Alice", 100)
	rig := newFlagWarMatchRuntimeWithItems(t, withEarnedCard(flagWarMatchTestItems()), a)
	rt := rig.rt
	rt.GachaEarnSources = true
	rt.FlagWar.AI = true
	rt.FlagWar.MinPlayers = 1
	rt.FlagWarActors = flagWarTestRoster{rt.deps.(*enterworld.Deps).Characters.(enterworld.StaticCharacterSource)}
	rt.FlagWar.ResultCards = true
	m := rig.startMatch(t, a)
	m.honor.creditLocked(a.ID)
	rt.advanceFlagWarMatches(m.endsMs)
	if got, bound := earnedCards(a); got != 1 || !bound {
		t.Fatalf("draw paid %d bound %v", got, bound)
	}
	for _, bot := range m.bots {
		if got, _ := earnedCards(bot); got != 0 {
			t.Fatal("bot paid")
		}
	}
}

/*
================
TestUniqueLuckyDropsNeverDuplicateGroundCards
================
*/
func TestUniqueLuckyDropsNeverDuplicateGroundCards(t *testing.T) {
	prizes := map[string]*enterworld.ItemRef{gacha.CardCodename: {RefObjID: earnedCardRefObjID,
		Codename: gacha.CardCodename, TypeIDs: [4]int64{3, 3, 14, 1}}}
	for codename, ref := range dropPrizeRefs {
		prizes[codename] = ref
	}
	for _, tc := range []struct {
		name  string
		on    bool
		roll  uint32
		cards int64
	}{{"won", true, dropRollWinsAll, 0}, {"missed", true, dropRollJewel, 0}, {"off", false, dropRollWinsAll, 0}} {
		actor, partner, _ := tokenKillWithOptions(t, nasrunKillOptions{socket: true, rewards: true,
			roll: tc.roll, prizes: prizes, gachaCards: tc.on})
		for _, c := range []*enterworld.Character{actor, partner} {
			got, bound := earnedCards(c)
			if got != tc.cards || !bound {
				t.Fatalf("%s: %s holds %d cards (bound %t), want %d bound", tc.name, c.Name, got, bound, tc.cards)
			}
		}
		if got := bagCount(actor, nasrunDropJewel); got != 1 {
			t.Fatalf("%s: the card roll moved the jewel's: %d jewels", tc.name, got)
		}
	}
}

/*
================
TestAttendanceCardsArriveBound

The accumulated-days tier's three cards arrive bound with the switch
on and unbound off; the potion beside them is never bound.
================
*/
func TestAttendanceCardsArriveBound(t *testing.T) {
	for _, on := range []bool{true, false} {
		c := testCharacter()
		rt, _ := newTestRuntime(c, withEarnedCard(testItems()))
		rt.GachaEarnSources = on
		tier := []inventory.ItemAmount{{Codename: gacha.CardCodename, Count: 3}, {Codename: "ITEM_ETC_HP_POTION_01", Count: 1}}
		if _, err := rt.GrantAttendanceReward(testDivision, c, tier); err != nil {
			t.Fatal(err)
		}
		if tier[0].CharacterBound {
			t.Fatal("the caller's tier list was changed")
		}
		for _, row := range c.MissionInventory {
			if want := on && row.Codename == gacha.CardCodename; row.CharacterBound != want {
				t.Fatalf("switch %t: %s bound %t, want %t", on, row.Codename, row.CharacterBound, want)
			}
		}
		if got, _ := earnedCards(c); got != 3 {
			t.Fatalf("switch %t: %d cards, want 3", on, got)
		}
	}
}

/*
================
TestSoOkPoolGainsABoundCard

With the switch on, So-Ok's 2006 pool ends with the card at weight 10
and the card it rolls is granted bound; off, the pool is the event's.
================
*/
func TestSoOkPoolGainsABoundCard(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, withEarnedCard(testItems()))
	base := len(rt.sookChristmasGifts())
	rt.GachaEarnSources = true
	gifts := rt.sookChristmasGifts()
	card := gifts[len(gifts)-1]
	if len(gifts) != base+1 || card.Codename != gacha.CardCodename || card.Weight != soOkGachaCardWeight {
		t.Fatalf("pool %d -> %d, last %+v", base, len(gifts), card)
	}
	item, err := rt.exchangeGiftItem(card, false)
	if err != nil || !item.CharacterBound {
		t.Fatalf("rolled card %+v (%v), want bound", item, err)
	}
}

/*
================
TestFlagWarCaptureAndResultShareDailyLimit
================
*/
func TestFlagWarCaptureAndResultShareDailyLimit(t *testing.T) {
	players := []*enterworld.Character{flagWarPlayer(11, "Alice", 100), flagWarPlayer(12, "Bob", 100), flagWarPlayer(13, "C", 100), flagWarPlayer(14, "D", 100)}
	rig := newFlagWarMatchRuntimeWithItems(t, withEarnedCard(flagWarMatchTestItems()), players...)
	rt := rig.rt
	rt.GachaEarnSources = true
	m := rig.startMatch(t, players...)
	c := players[0]
	m.carrierID = c.ID
	rt.flagWarCompleteChannel(m, 1, &flagWarChannel{characterID: c.ID, name: c.Name}, m.startMs)
	rt.advanceFlagWarMatches(m.startMs + 1)
	if n, _ := earnedCards(c); n != 1 {
		t.Fatalf("default capture paid %d", n)
	}
	rt.FlagWar.ResultCards = true
	rt.advanceFlagWarMatches(m.endsMs)
	rt.grantFlagWarCards(testDivision, flagWarCardAward{name: c.Name, count: 3})
	if n, _ := earnedCards(c); n != 3 {
		t.Fatalf("daily total %d", n)
	}
}
