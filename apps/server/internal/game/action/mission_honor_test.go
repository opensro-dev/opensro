/*
===========================================================================

mission_honor_test.go - exercise So-ok through the real Honor ledger
and a character store reopened between exchanges.

===========================================================================
*/
package action

import (
	"errors"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
)

func (f *fakeHonorAwards) SettleWinterExchange(_ *enterworld.Character, _ int64, trade honor.WinterTrade) (honor.WinterReceipt, error) {
	return honor.WinterReceipt{}, trade(nil)
}

func TestSnowSlaveKillOnlyAdvancesMission(t *testing.T) {
	c := testCharacter()
	rt := winterMissionRuntime(t, c, &memoryWinterStore{})
	awards := &fakeHonorAwards{rewards: map[string]int64{honor.SourceServerMission: 1}}
	rt.HonorAwards = awards
	now := rt.Now().UnixMilli()
	slave := monster.Instance{Ref: monster.MonsterRef{Codename: progression.ChristmasSnowSlaveCodename}}
	if !rt.reportWinterKill(testDivision, c, slave, now) || rt.reportWinterKill(testDivision, c, monster.Instance{}, now) {
		t.Fatal("incorrect mission count")
	}
	if len(awards.awards) != 0 {
		t.Fatal("Snow Slave kill paid Honor")
	}
}

func winterExchangeStore(t *testing.T, d *doorRuntime) (*Runtime, *honor.Engine) {
	t.Helper()
	return winterExchangeStoreCapped(t, d, nil)
}

func winterExchangeStoreCapped(t *testing.T, d *doorRuntime, caps map[string]int64) (*Runtime, *honor.Engine) {
	t.Helper()
	rt := winterMissionRuntime(t, d.character, &memoryWinterStore{})
	rt.deps.(*enterworld.Deps).UpdateCharacter = d.authority.UpdateCharacter
	e, err := honor.Open(honor.Deps{Store: d.authority, Division: testDivision, Now: rt.Now, Character: func(id int64) *enterworld.Character { return d.character }},
		honor.Config{Enabled: true, MinPoints: 1, EvaluationHours: 12, WeekDays: 7, Rewards: map[string]int64{honor.SourceServerMission: 1}, Caps: caps})
	if err != nil {
		t.Fatal(err)
	}
	rt.HonorAwards = e
	rt.DropRoll = func() (uint32, error) { return 0, nil }
	return rt, e
}

func TestWinterHonorCountsOnlyGiftsThatFit(t *testing.T) {
	seed := testCharacter()
	potion := halloweenTestItems()["ITEM_ETC_HP_SPOTION_01"]
	seed.MissionInventory = nil
	for slot := int64(inventory.EquipmentSlotEnd); slot < int64(inventory.BagEnd(seed))-1; slot++ {
		seed.MissionInventory = append(seed.MissionInventory, enterworld.InventoryRow{
			Slot: slot, RefObjID: potion.RefObjID, Codename: potion.Codename,
			TypeFlags: potion.TypeFlags(), StackCount: 50,
		})
	}
	seed.MissionInventory[0] = flakeRow(seed.MissionInventory[0].Slot, 120)
	d := openDoorRuntime(t, t.TempDir(), seed)
	rt, e := winterExchangeStore(t, d)
	c := d.character
	// Six identical balloons fit the last slot. The next balloon is
	// a different kind and needs a new slot, even on a second click.
	rolls := 0
	rt.DropRoll = func() (uint32, error) {
		rolls++
		if rolls <= 6 {
			return 0, nil
		}
		return 2000, nil
	}
	for i := 0; i < 2; i++ {
		frames, err := rt.ExchangeChristmasSnowflakes(c, halloweenSoOkCodename)
		if err != nil {
			t.Fatal(err)
		}
		lastDialogue(t, frames)
		if e.Balance(c) != 1 || c.WinterHonorGifts != 6 || bagCount(c, progression.ChristmasSnowflakeCodename) != 60 {
			t.Fatalf("click %d: %d Honor, gifts %d, flakes %d", i, e.Balance(c), c.WinterHonorGifts, bagCount(c, progression.ChristmasSnowflakeCodename))
		}
	}
}

func TestWinterHonorSurvivesRestartAndBatches(t *testing.T) {
	seed := testCharacter()
	seed.MissionInventory = []enterworld.InventoryRow{flakeRow(20, 75)}
	dir := t.TempDir()
	d := openDoorRuntime(t, dir, seed)
	rt, e := winterExchangeStore(t, d)
	c := d.character
	frames, err := rt.ExchangeChristmasSnowflakes(c, halloweenSoOkCodename)
	if err != nil {
		t.Fatal(err)
	}
	want := wire.StatusNotificationFrame("So-ok | +1 Honor to F10 | Balance 1 | 20/50 Snowflakes")
	lastDialogue(t, frames)
	if len(frames) < 2 || string(frames[len(frames)-2].Payload) != string(want.Payload) {
		t.Fatal("missing personal progress notice")
	}
	if e.Balance(c) != 1 || e.Weekly(c) != 0 || c.WinterHonorGifts != 7 || bagCount(c, progression.ChristmasSnowflakeCodename) != 5 {
		t.Fatalf("first trade: %d Honor, gifts %d", e.Balance(c), c.WinterHonorGifts)
	}
	d.authority.Close()
	d = openDoorRuntime(t, dir, nil)
	rt, e = winterExchangeStore(t, d)
	c = d.character
	if e.Balance(c) != 1 || c.WinterHonorGifts != 7 {
		t.Fatal("reboot lost the award or remainder")
	}
	if _, err := rt.ExchangeChristmasSnowflakes(c, halloweenSoOkCodename); err != nil || c.WinterHonorGifts != 7 {
		t.Fatal("short bag advanced the counter", err)
	}
	c.MissionInventory = []enterworld.InventoryRow{flakeRow(20, 130)}
	rt.DropRoll = func() (uint32, error) { return 0, errors.New("roll failure") }
	if _, err := rt.ExchangeChristmasSnowflakes(c, halloweenSoOkCodename); err == nil || e.Balance(c) != 1 || c.WinterHonorGifts != 7 || bagCount(c, progression.ChristmasSnowflakeCodename) != 130 {
		t.Fatal("failed trade changed state")
	}
	rt.DropRoll = func() (uint32, error) { return 0, nil }
	if _, err := rt.ExchangeChristmasSnowflakes(c, halloweenSoOkCodename); err != nil {
		t.Fatal(err)
	}
	if e.Balance(c) != 4 || e.Weekly(c) != 0 || c.WinterHonorGifts != 20 {
		t.Fatalf("after 200 spent: %d Honor, gifts %d", e.Balance(c), c.WinterHonorGifts)
	}
	ledger, err := d.authority.HonorRecentRewards(testDivision, 0)
	if err != nil || len(ledger) != 2 || ledger[0].Ref == ledger[1].Ref || ledger[0].WeeklyDelta != 0 || ledger[1].WeeklyDelta != 0 {
		t.Fatalf("ledger %+v %v", ledger, err)
	}
}

/*
================
TestWinterExchangeNamesTheReachedLimit

Gifts past the day's honor still trade; the line says why no honor came.
================
*/
func TestWinterExchangeNamesTheReachedLimit(t *testing.T) {
	seed := testCharacter()
	seed.MissionInventory = []enterworld.InventoryRow{flakeRow(20, 100)}
	d := openDoorRuntime(t, t.TempDir(), seed)
	rt, e := winterExchangeStoreCapped(t, d, map[string]int64{honor.CapTotal: 1})
	c := d.character
	c.MissionInventory[0].StackCount = 50
	for i, line := range []string{
		"So-ok | +1 Honor to F10 | Balance 1 | 0/50 Snowflakes",
		"So-ok | Today's Activity Honor limit is reached | 0/50 Snowflakes",
	} {
		frames, err := rt.ExchangeChristmasSnowflakes(c, halloweenSoOkCodename)
		if err != nil {
			t.Fatal(err)
		}
		want := wire.StatusNotificationFrame(line)
		if len(frames) < 2 || string(frames[len(frames)-2].Payload) != string(want.Payload) {
			t.Fatalf("exchange %d: missing the line %q", i, line)
		}
		c.MissionInventory = []enterworld.InventoryRow{flakeRow(20, 50)}
	}
	if e.Balance(c) != 1 {
		t.Fatalf("balance %d, want the capped 1", e.Balance(c))
	}
}

/*
================
TestWinterExchangeNamesTheLimitThatCutIt

One exchange worth two awards with room for one: the line tells both the
honor that came and the limit that kept the rest.
================
*/
func TestWinterExchangeNamesTheLimitThatCutIt(t *testing.T) {
	seed := testCharacter()
	seed.MissionInventory = []enterworld.InventoryRow{flakeRow(20, 100)}
	d := openDoorRuntime(t, t.TempDir(), seed)
	rt, e := winterExchangeStoreCapped(t, d, map[string]int64{honor.CapTotal: 1})
	frames, err := rt.ExchangeChristmasSnowflakes(d.character, halloweenSoOkCodename)
	if err != nil {
		t.Fatal(err)
	}
	const line = "So-ok | +1 Honor to F10, daily limit reached | Balance 1 | 0/50 Snowflakes"
	want := wire.StatusNotificationFrame(line)
	if len(frames) < 2 || string(frames[len(frames)-2].Payload) != string(want.Payload) {
		t.Fatalf("missing the line %q", line)
	}
	if e.Balance(d.character) != 1 {
		t.Fatalf("balance %d, want the capped 1", e.Balance(d.character))
	}
}

/*
================
TestWinterHonorLineFits

Status lines are cut at 100 characters; a large balance still fits.
================
*/
func TestWinterHonorLineFits(t *testing.T) {
	line := winterHonorLine(honor.WinterReceipt{Granted: 9999, Balance: 9999999999, Progress: 4, Capped: true})
	if len(line) > 100 {
		t.Fatalf("%d characters: %q", len(line), line)
	}
}

/*
================
TestMissionHonorStaysQuietOutsideTheEvent

With the event off a contribution counts nothing and pays nothing.
================
*/
func TestMissionHonorStaysQuietOutsideTheEvent(t *testing.T) {
	c := testCharacter()
	rt := winterMissionRuntime(t, c, &memoryWinterStore{})
	t.Setenv(progression.EnvChristmasEvent, "off")
	rt.Christmas = progression.ChristmasEventFromEnv()
	awards := &fakeHonorAwards{rewards: map[string]int64{honor.SourceServerMission: 1}}
	rt.HonorAwards = awards
	slave := monster.Instance{Ref: monster.MonsterRef{Codename: progression.ChristmasSnowSlaveCodename}}
	if rt.reportWinterKill(testDivision, c, slave, rt.Now().UnixMilli()) {
		t.Fatal("a kill counted with the event off")
	}
	rt.countWinterExchange(testDivision, c, 3, rt.Now())
	if len(awards.awards) != 0 {
		t.Fatalf("event off: awards %+v", awards.awards)
	}
}
