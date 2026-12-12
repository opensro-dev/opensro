/*
===========================================================================

betasilk_test.go - the beta's earned Item Mall silk and its native mode

In-world time earns the hourly rate into the account's wallet, which stops
at the bank cap; a credit pushes the new balance to the player's session;
time away never counts; off, nothing is installed.

===========================================================================
*/
package action

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/tunables"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
fakeSilkWallet

One account's silk, capped as the store caps it, with every starter grant.
================
*/
type fakeSilkWallet struct {
	silk     uint32
	starters int
	exists   bool
	fail     bool
	// progress is the persisted hour clock, shared across a simulated
	// restart (a second BetaSilk on the same wallet).
	progress map[string]int64
	saves    int
}

/*
================
GrantBetaSilkStarter
================
*/
func (w *fakeSilkWallet) GrantBetaSilkStarter(_ string, starter uint32) (bool, error) {
	if w.exists {
		return false, nil
	}
	w.exists, w.silk = true, starter
	w.starters++
	return true, nil
}

/*
================
CreditBetaSilk
================
*/
func (w *fakeSilkWallet) CreditBetaSilk(account string, amount, bankCap uint32, progressMs int64) (domain.MallBalance, bool, error) {
	if w.fail {
		return domain.MallBalance{}, false, errors.New("credit failure")
	}
	if w.silk >= bankCap {
		return domain.MallBalance{Silk: w.silk}, false, nil
	}
	w.silk = min(w.silk+amount, bankCap)
	w.exists = true
	w.setProgress(account, progressMs)
	return domain.MallBalance{Silk: w.silk}, true, nil
}

/*
================
BetaSilkProgress
================
*/
func (w *fakeSilkWallet) BetaSilkProgress(account string) (int64, error) {
	return w.progress[account], nil
}

/*
================
setProgress
================
*/
func (w *fakeSilkWallet) setProgress(account string, earnedMs int64) {
	if w.progress == nil {
		w.progress = make(map[string]int64)
	}
	w.progress[account] = earnedMs
}

/*
================
SaveBetaSilkProgress
================
*/
func (w *fakeSilkWallet) SaveBetaSilkProgress(account string, earnedMs int64) error {
	w.setProgress(account, earnedMs)
	w.saves++
	return nil
}

/*
================
TestBetaSilkHourSurvivesARestart

#4429: a restart mid-hour used to drop the hour, so a player under the
cap on a day of several deploys was never paid. 40 minutes, a restart
(a new owner on the same store), then 20 minutes completes the hour;
the payment leaves no persisted time behind, so a further restart
cannot pay it twice.
================
*/
func TestBetaSilkHourSurvivesARestart(t *testing.T) {
	wallet := &fakeSilkWallet{}
	character := &domain.Character{ID: 7, Name: "Tester", AccountID: "acct"}
	lookup := func(_ string, id int64) *domain.Character {
		if id == character.ID {
			return character
		}
		return nil
	}
	online := []simulation.SessionView{{DivisionID: "d", CharacterID: character.ID}}
	now := int64(0)
	play := func(beta *BetaSilk, minutes int) {
		beta.Tick(now, online, lookup)
		for range minutes {
			now += 60 * 1000
			beta.Tick(now, online, lookup)
		}
	}
	first := NewBetaSilk(wallet, 50)
	first.Starter(character)
	start := wallet.silk
	play(first, 40)
	if wallet.progress["acct"] != 40*60*1000 || wallet.saves > 40 {
		t.Fatalf("after 40 minutes the store holds %d ms over %d saves", wallet.progress["acct"], wallet.saves)
	}
	// The restart: the boot's own sessions arrive a few seconds later.
	now += 5 * 1000
	play(NewBetaSilk(wallet, 50), 20)
	if wallet.silk != start+50 {
		t.Fatalf("40 + 20 minutes across a restart paid %d silk, want 50", wallet.silk-start)
	}
	if wallet.progress["acct"] != 0 {
		t.Fatalf("the paid hour left %d ms persisted", wallet.progress["acct"])
	}
	now += 5 * 1000
	play(NewBetaSilk(wallet, 50), 1)
	if wallet.silk != start+50 {
		t.Fatalf("a second restart paid the hour again: %d silk", wallet.silk-start)
	}
}

/*
================
TestBetaSilkFromEnv
================
*/
func TestBetaSilkFromEnv(t *testing.T) {
	for _, value := range []struct {
		text string
		rate uint32
		bad  bool
	}{{"", 0, false}, {"off", 0, false}, {"on", BetaSilkHourlyDefault, false}, {"1", 1, false}, {"75", 75, false},
		{"-1", 0, true}, {"x", 0, true}, {"100001", 0, true}} {
		t.Setenv(EnvBetaSilk, value.text)
		rate, err := BetaSilkFromEnv()
		if (err != nil) != value.bad || rate != value.rate {
			t.Fatalf("%q: rate=%d err=%v", value.text, rate, err)
		}
	}
	if NewBetaSilk(&fakeSilkWallet{}, 0) != nil {
		t.Fatal("rate 0 must install nothing (native)")
	}
}

/*
================
TestBetaSilkEarnsPerInWorldHourUpToTheCap
================
*/
func TestBetaSilkEarnsPerInWorldHourUpToTheCap(t *testing.T) {
	wallet := &fakeSilkWallet{}
	beta := NewBetaSilk(wallet, 50)
	character := &domain.Character{ID: 7, Name: "Tester", AccountID: "acct"}
	lookup := func(_ string, id int64) *domain.Character {
		if id == character.ID {
			return character
		}
		return nil
	}
	beta.Starter(character)
	beta.Starter(character)
	if wallet.starters != 1 || wallet.silk != betaSilkStarterSilk() {
		t.Fatalf("starter: %d grants, silk %d", wallet.starters, wallet.silk)
	}
	online := []simulation.SessionView{{DivisionID: "d", CharacterID: character.ID}}
	now := int64(0)
	tick := func( /* one minute */ ) []simulation.DivisionFrames {
		now += 60 * 1000
		return beta.Tick(now, online, lookup)
	}
	beta.Tick(now, online, lookup)
	var pushed []simulation.DivisionFrames
	for range 59 {
		pushed = append(pushed, tick()...)
	}
	if wallet.silk != betaSilkStarterSilk() || len(pushed) != 0 {
		t.Fatalf("59 minutes credited: silk %d, %d pushes", wallet.silk, len(pushed))
	}
	pushed = tick()
	if wallet.silk != betaSilkStarterSilk()+50 || len(pushed) != 1 || pushed[0].OnlyCharacterID != character.ID {
		t.Fatalf("hour 1: silk %d, pushes %+v", wallet.silk, pushed)
	}
	var balance domain.MallBalance
	if frame := pushed[0].Frames[0]; frame.Opcode != opMallBalance || json.Unmarshal(frame.Payload, &balance) != nil || balance.Silk != wallet.silk {
		t.Fatalf("push: %+v", pushed[0].Frames[0])
	}
	// The push carries the earned half the hourly credit lands in, so
	// the open mall's Earned figure moves with it (#4429).
	if frame := pushed[0].Frames[0]; !strings.Contains(string(frame.Payload), `"earnedSilk":`) {
		t.Fatalf("push lacks earnedSilk: %s", frame.Payload)
	}

	// Time away (no session in the tick) never counts.
	now += 5 * betaSilkHourMs
	beta.Tick(now, nil, lookup)
	beta.Tick(now, online, lookup)
	if wallet.silk != betaSilkStarterSilk()+50 {
		t.Fatalf("away time credited: silk %d", wallet.silk)
	}

	// Earning stops at the bank cap: no credit and no push there.
	wallet.silk = betaSilkBankCap - 20
	for range 60 {
		tick()
	}
	if wallet.silk != betaSilkBankCap {
		t.Fatalf("cap clamp: silk %d", wallet.silk)
	}
	for i := 0; i < 60; i++ {
		if frames := tick(); len(frames) != 0 {
			t.Fatalf("a full wallet pushed %+v", frames)
		}
	}
	if wallet.silk != betaSilkBankCap {
		t.Fatalf("past the cap: silk %d", wallet.silk)
	}
}

/*
================
TestBetaSilkStallNeverCreditsIdleTime

A tick an hour after the last one adds at most one minute.
================
*/
func TestBetaSilkStallNeverCreditsIdleTime(t *testing.T) {
	wallet := &fakeSilkWallet{exists: true}
	beta := NewBetaSilk(wallet, 50)
	character := &domain.Character{ID: 1, AccountID: "acct"}
	online := []simulation.SessionView{{DivisionID: "d", CharacterID: 1}}
	lookup := func(string, int64) *domain.Character { return character }
	beta.Tick(0, online, lookup)
	beta.Tick(betaSilkHourMs, online, lookup)
	if wallet.silk != 0 {
		t.Fatalf("a stalled hour credited: silk %d", wallet.silk)
	}
}

/*
================
MallBalance
================
*/
func (w *fakeSilkWallet) MallBalance(*domain.Character) (domain.MallBalance, error) {
	return domain.MallBalance{Silk: w.silk}, nil
}

/*
================
PurchaseMall
================
*/
func (w *fakeSilkWallet) PurchaseMall(_ *domain.Character, cost domain.MallBalance, grant func(rows []domain.InventoryRow, earnedOnly bool) ([]domain.InventoryRow, error)) (domain.MallBalance, error) {
	if cost.Silk > w.silk {
		return domain.MallBalance{}, domain.MallInsufficientCurrency{}
	}
	if _, err := grant(nil, false); err != nil {
		return domain.MallBalance{}, err
	}
	w.silk -= cost.Silk
	return domain.MallBalance{Silk: w.silk}, nil
}

/*
================
SilkHistory
================
*/
func (w *fakeSilkWallet) SilkHistory(*domain.Character, int, int) ([]domain.SilkHistoryRow, uint32, error) {
	return nil, 0, nil
}

/*
================
SilkReceived
================
*/
func (w *fakeSilkWallet) SilkReceived(*domain.Character, int, int) ([]domain.SilkHistoryRow, uint32, error) {
	return nil, 0, nil
}

/*
================
TestBetaSilkStartsAtFirstObservationAndRetriesCredit
================
*/
func TestBetaSilkStartsAtFirstObservationAndRetriesCredit(t *testing.T) {
	wallet := &fakeSilkWallet{exists: true}
	beta := NewBetaSilk(wallet, 1)
	character := &domain.Character{ID: 1, AccountID: "acct"}
	online := []simulation.SessionView{{DivisionID: "d", CharacterID: 1}}
	lookup := func(string, int64) *domain.Character { return character }
	start := int64(10 * betaSilkHourMs)
	beta.Tick(start, online, lookup)
	for minute := int64(1); minute < 60; minute++ {
		if frames := beta.Tick(start+minute*betaSilkMaxStepMs, online, lookup); len(frames) != 0 {
			t.Fatal("credited time before first observation")
		}
	}
	wallet.fail = true
	beta.Tick(start+betaSilkHourMs, online, lookup)
	wallet.fail = false
	frames := beta.Tick(start+betaSilkHourMs+betaSilkMaxStepMs, online, lookup)
	if wallet.silk != 1 || len(frames) != 1 {
		t.Fatalf("failed credit lost earned hour: silk=%d frames=%v", wallet.silk, frames)
	}
}

/*
================
TestBetaSilkCapPausesTimeUntilPurchase
================
*/
func TestBetaSilkCapPausesTimeUntilPurchase(t *testing.T) {
	wallet := &fakeSilkWallet{exists: true, silk: betaSilkBankCap}
	beta := NewBetaSilk(wallet, 50)
	character := &domain.Character{ID: 1, AccountID: "acct"}
	online := []simulation.SessionView{{DivisionID: "d", CharacterID: 1}}
	lookup := func(string, int64) *domain.Character { return character }
	for minute := int64(0); minute <= 59; minute++ {
		beta.Tick(minute*betaSilkMaxStepMs, online, lookup)
	}
	_, err := beta.PurchaseMall(character, domain.MallBalance{Silk: 100}, func(rows []domain.InventoryRow, _ bool) ([]domain.InventoryRow, error) { return rows, nil })
	if err != nil {
		t.Fatal(err)
	}
	for minute := int64(60); minute < 120; minute++ {
		if frames := beta.Tick(minute*betaSilkMaxStepMs, online, lookup); len(frames) != 0 {
			t.Fatal("time at cap paid after spending")
		}
	}
	if frames := beta.Tick(120*betaSilkMaxStepMs, online, lookup); len(frames) != 1 || wallet.silk != 1450 {
		t.Fatalf("earnings did not resume: %v %d", frames, wallet.silk)
	}
}

/*
================
TestBetaSilkAccountCountsOnceAndPushesEverySession
================
*/
func TestBetaSilkAccountCountsOnceAndPushesEverySession(t *testing.T) {
	wallet := &fakeSilkWallet{exists: true}
	beta := NewBetaSilk(wallet, 50)
	online := []simulation.SessionView{{DivisionID: "d", CharacterID: 1}, {DivisionID: "d", CharacterID: 2}}
	lookup := func(_ string, id int64) *domain.Character { return &domain.Character{ID: id, AccountID: "acct"} }
	for minute := int64(0); minute < 60; minute++ {
		beta.Tick(minute*betaSilkMaxStepMs, online, lookup)
	}
	frames := beta.Tick(betaSilkHourMs, online, lookup)
	if wallet.silk != 50 || len(frames) != 2 {
		t.Fatalf("account time or session publication: silk=%d frames=%v", wallet.silk, frames)
	}
}

/*
================
TestBetaSilkForgetsAccountsAwayForADay

An absent account keeps its partial hour; one gone for betaSilkForgetMs
is dropped, so the map holds only recent accounts, and on return it
resumes the persisted time (#4429), not zero.
================
*/
func TestBetaSilkForgetsAccountsAwayForADay(t *testing.T) {
	wallet := &fakeSilkWallet{exists: true}
	b := NewBetaSilk(wallet, BetaSilkHourlyDefault)
	lookup := func(_ string, id int64) *domain.Character {
		return &domain.Character{ID: id, AccountID: "account-" + string(rune('0'+id))}
	}
	both := []simulation.SessionView{{DivisionID: "d", CharacterID: 1}, {DivisionID: "d", CharacterID: 2}}
	b.Tick(0, both, lookup)
	b.Tick(betaSilkMaxStepMs, both, lookup)
	b.Tick(2*betaSilkMaxStepMs, both[:1], lookup)
	if clock := b.clocks["account-2"]; clock == nil || clock.earnedMs != betaSilkMaxStepMs {
		t.Fatalf("a brief absence lost the partial hour: %+v", clock)
	}
	away := int64(betaSilkMaxStepMs) + betaSilkForgetMs + 1
	b.Tick(away, both[:1], lookup)
	if len(b.clocks) != 1 || b.clocks["account-2"] != nil {
		t.Fatalf("an account away for a day kept its clock: %d clocks", len(b.clocks))
	}
	b.Tick(away+betaSilkMaxStepMs, both, lookup)
	if clock := b.clocks["account-2"]; clock == nil || clock.earnedMs != betaSilkMaxStepMs {
		t.Fatalf("a returning account lost its persisted time: %+v", clock)
	}
}

/*
================
activeOnlyFixture

One online character on a 50-silk owner with ActiveOnly set as given, and
a tick that advances the clock one minute.
================
*/
type activeOnlyFixture struct {
	wallet *fakeSilkWallet
	beta   *BetaSilk
	now    int64
	online []simulation.SessionView
	lookup func(string, int64) *domain.Character
}

func newActiveOnlyFixture(activeOnly bool) *activeOnlyFixture {
	character := &domain.Character{ID: 7, Name: "Tester", AccountID: "acct"}
	f := &activeOnlyFixture{
		wallet: &fakeSilkWallet{exists: true},
		online: []simulation.SessionView{{DivisionID: "d", CharacterID: character.ID}},
		lookup: func(_ string, id int64) *domain.Character {
			if id == character.ID {
				return character
			}
			return nil
		},
	}
	f.beta = NewBetaSilk(f.wallet, 50)
	f.beta.ActiveOnly = activeOnly
	f.beta.Tick(f.now, f.online, f.lookup)
	return f
}

func (f *activeOnlyFixture) minute() {
	f.now += 60 * 1000
	f.beta.Tick(f.now, f.online, f.lookup)
}

/*
================
TestBetaSilkActiveOnlyParksAnIdleAccount

Under SRO_BETA_SILK_ACTIVE_ONLY a world-ready character that never acts
earns nothing; acting every minute earns the hour.
================
*/
func TestBetaSilkActiveOnlyParksAnIdleAccount(t *testing.T) {
	f := newActiveOnlyFixture(true)
	for range 120 {
		f.minute()
	}
	if f.wallet.silk != 0 || f.beta.clocks["acct"].earnedMs != 0 {
		t.Fatalf("idle under active-only: silk %d, clock %+v", f.wallet.silk, f.beta.clocks["acct"])
	}
	for range 60 {
		f.beta.NoteActivity("acct")
		f.minute()
	}
	if f.wallet.silk != 50 {
		t.Fatalf("an hour of play: silk %d, want 50", f.wallet.silk)
	}
}

/*
================
TestBetaSilkActiveOnlyWindowExpires

One action keeps the hour going for betaSilkActivityWindowMs after the tick
that saw it, plus the step that tick closes, and no longer. A clock that
starts at 0 must still honour the window (the stamp is the tick's clock,
never the wall clock).
================
*/
func TestBetaSilkActiveOnlyWindowExpires(t *testing.T) {
	f := newActiveOnlyFixture(true)
	f.beta.NoteActivity("acct")
	for range 30 {
		f.minute()
	}
	want := int64(betaSilkActivityWindowMs + 60*1000)
	if got := f.beta.clocks["acct"].earnedMs; got != want {
		t.Fatalf("one action accrued %d ms, want %d", got, want)
	}
	if len(f.beta.noted) != 0 {
		t.Fatalf("notes outlived the tick: %v", f.beta.noted)
	}
}

/*
================
TestBetaSilkActiveOnlyOffIsShipped

With the flag off a note is ignored and two idle hours earn two credits.
================
*/
func TestBetaSilkActiveOnlyOffIsShipped(t *testing.T) {
	f := newActiveOnlyFixture(false)
	f.beta.NoteActivity("acct")
	if f.beta.noted != nil {
		t.Fatal("off recorded activity")
	}
	for range 120 {
		f.minute()
	}
	if f.wallet.silk != 100 {
		t.Fatalf("off: silk %d, want 100 for two hours", f.wallet.silk)
	}
}

/*
================
TestParseBetaSilkActiveOnly
================
*/
func TestParseBetaSilkActiveOnly(t *testing.T) {
	t.Parallel()
	for _, value := range []struct {
		raw  string
		want bool
		bad  bool
	}{
		{raw: ""}, {raw: "off"}, {raw: "OFF"}, {raw: "0"}, {raw: "false"},
		{raw: "on", want: true}, {raw: " ON ", want: true}, {raw: "1", want: true}, {raw: "true", want: true},
		{raw: "yes", bad: true}, {raw: "2", bad: true}, {raw: "active", bad: true},
	} {
		got, err := ParseBetaSilkActiveOnly(value.raw)
		if (err != nil) != value.bad || got != value.want {
			t.Errorf("ParseBetaSilkActiveOnly(%q) = %t, %v; want %t", value.raw, got, err, value.want)
		}
	}
}

/*
================
TestBetaSilkStarterFollowsItsTunable

A new account's wallet starts with the tunable's value read at that moment:
700 at the default, 400 after a live change, with no restart.
================
*/
func TestBetaSilkStarterFollowsItsTunable(t *testing.T) {
	const defaultStarter = 700
	const changedStarter = 400
	character := &domain.Character{ID: 7, Name: "Tester", AccountID: "acct"}
	wallet := &fakeSilkWallet{}
	NewBetaSilk(wallet, 50).Starter(character)
	if wallet.silk != defaultStarter || wallet.starters != 1 {
		t.Fatalf("default starter: silk %d, %d grants, want %d", wallet.silk, wallet.starters, defaultStarter)
	}
	restore := tunables.Swap(tunables.Current())
	t.Cleanup(restore)
	if applied, err := tunables.Apply(tunables.BetaSilkStarter, "400"); err != nil || !applied {
		t.Fatalf("live apply: applied=%v err=%v", applied, err)
	}
	other := &fakeSilkWallet{}
	NewBetaSilk(other, 50).Starter(character)
	if other.silk != changedStarter || other.starters != 1 {
		t.Fatalf("changed starter: silk %d, %d grants, want %d", other.silk, other.starters, changedStarter)
	}
}

/*
================
TestBetaSilkStarterNeverTopsUpAnExistingWallet

An account that already has a wallet keeps its balance when the starter
runs again or the setting changes: the starter only creates a missing wallet.
================
*/
func TestBetaSilkStarterNeverTopsUpAnExistingWallet(t *testing.T) {
	const existingSilk = 120
	character := &domain.Character{ID: 7, Name: "Tester", AccountID: "acct"}
	wallet := &fakeSilkWallet{exists: true, silk: existingSilk}
	beta := NewBetaSilk(wallet, 50)
	beta.Starter(character)
	swapTunables(t, map[string]string{"SRO_MALL_STARTER_SILK": "1500"})
	beta.Starter(character)
	if wallet.silk != existingSilk || wallet.starters != 0 {
		t.Fatalf("existing wallet: silk %d, %d grants, want %d and none", wallet.silk, wallet.starters, existingSilk)
	}
	swapTunables(t, map[string]string{"SRO_MALL_STARTER_SILK": "0"})
	beta.Starter(character)
	if wallet.silk != existingSilk || wallet.starters != 0 {
		t.Fatalf("after change: silk %d, %d grants", wallet.silk, wallet.starters)
	}
}

/*
================
TestBetaSilkHonorClockCountsCappedAltsOnce
================
*/
func TestBetaSilkHonorClockCountsCappedAltsOnce(t *testing.T) {
	b := NewBetaSilk(&fakeSilkWallet{exists: true, silk: betaSilkBankCap}, 50)
	b.ActiveOnly = true
	var online, active int64
	b.ObservePlay = func(_ string, _ int64, step int64, acted, _ bool) {
		online += step
		if acted {
			active += step
		}
	}
	sessions := []simulation.SessionView{{CharacterID: 1}, {CharacterID: 2}}
	lookup := func(_ string, id int64) *domain.Character { return &domain.Character{ID: id, AccountID: "same"} }
	b.Tick(1000, sessions, lookup)
	b.Tick(2000, sessions, lookup)
	b.NoteActivity("same")
	b.Tick(3000, sessions, lookup)
	b.Tick(4000, nil, lookup)
	b.Tick(5000, sessions, lookup)
	if online != 2000 || active != 1000 {
		t.Fatal(online, active)
	}
}
