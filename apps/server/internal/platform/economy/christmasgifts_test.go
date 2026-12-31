/*
===========================================================================

christmasgifts_test.go - the Christmas gift report over a real store's
snapshot

Every case drives a real store: characters made through CreateCharacter,
items moved through named doors (the item ledger attributes them), then
the economy service's snapshot read back through readChristmasGifts.

===========================================================================
*/
package economy

import (
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
)

const (
	giftCandy   = "ITEM_ETC_E041225_CANDY_RED"
	giftUnicorn = "ITEM_COS_C_UNICORN"
	giftShower  = "ITEM_ETC_FIREWORK_STAR_SHOWER"
	giftMittenM = "ITEM_ETC_E051125_SANTA_MITTEN_RED_M"
	giftMittenF = "ITEM_ETC_E051125_SANTA_MITTEN_RED_F"
)

/*
================
giftWorld

A store whose clock the test moves (clock), mid-hour on the test day.
================
*/
type giftWorld struct {
	t         *testing.T
	authority *store.Store
	clock     time.Time
	made      int
}

/*
================
newGiftWorld
================
*/
func newGiftWorld(t *testing.T) *giftWorld {
	t.Helper()
	w := &giftWorld{t: t, clock: time.Unix(dayStart+10*3600+1800, 0)}
	authority, err := store.Open(t.TempDir(), store.Options{
		Now:           func() time.Time { return w.clock },
		DefaultSkills: func(string, []uint32) ([]uint32, error) { return []uint32{1}, nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(authority.Close)
	w.authority = authority
	return w
}

/*
================
giftWorld.character
================
*/
func (w *giftWorld) character() *domain.Character {
	w.t.Helper()
	w.made++
	return mintingCharacter(w.t, w.authority, "acc"+string(rune('a'+w.made)), "Gifted"+string(rune('A'+w.made)))
}

/*
================
giftWorld.hold

One door that leaves c holding exactly the given stacks (item, count,
item, count...); a count of zero holds none of that item.
================
*/
func (w *giftWorld) hold(c *domain.Character, door string, stacks ...any) {
	w.t.Helper()
	var rows []domain.InventoryRow
	for i := 0; i+1 < len(stacks); i += 2 {
		count := int64(stacks[i+1].(int))
		if count <= 0 {
			continue
		}
		rows = append(rows, domain.InventoryRow{Slot: int64(13 + len(rows)), Codename: stacks[i].(string), StackCount: count})
	}
	if !w.authority.UpdateCharacter(c, door, func() bool {
		c.MissionInventory = rows
		return true
	}) {
		w.t.Fatalf("door %s did not commit", door)
	}
}

/*
================
giftWorld.receivers

n fresh characters that each receive count of item from So-ok and keep
it, so a line clears the privacy floor.
================
*/
func (w *giftWorld) receivers(n int, item string, count int) {
	w.t.Helper()
	for range n {
		w.hold(w.character(), "christmas-exchange", item, count)
	}
}

/*
================
giftWorld.report

The report of lines over the window around the test day, read from a
fresh economy snapshot.
================
*/
func (w *giftWorld) report(lines ...ChristmasGiftLine) []ChristmasGiftRow {
	w.t.Helper()
	dir := w.t.TempDir()
	service, err := Open(dir, w.authority, time.Hour, func() time.Time { return w.clock })
	if err != nil {
		w.t.Fatal(err)
	}
	w.t.Cleanup(func() { _ = service.Close() })
	if err := service.Snapshot(w.t.Context()); err != nil {
		w.t.Fatal(err)
	}
	db, err := openSnapshot(filepath.Join(dir, SnapshotFile))
	if err != nil {
		w.t.Fatal(err)
	}
	defer db.Close()
	rows, err := readChristmasGifts(db, w.window(lines...))
	if err != nil {
		w.t.Fatal(err)
	}
	if len(rows) != len(lines) {
		w.t.Fatalf("report has %d rows, want %d", len(rows), len(lines))
	}
	return rows
}

/*
================
giftWorld.window

The test event window: the test day.
================
*/
func (w *giftWorld) window(lines ...ChristmasGiftLine) ChristmasGiftReport {
	return ChristmasGiftReport{Lines: lines, From: time.Unix(dayStart, 0), To: time.Unix(dayStart+24*3600-1, 0)}
}

/*
================
wantBreakdown
================
*/
func wantBreakdown(t *testing.T, row ChristmasGiftRow, want ChristmasGiftBreakdown) {
	t.Helper()
	if row.Withheld || row.Breakdown == nil {
		t.Fatalf("%s withheld: %+v", row.Item, row)
	}
	if *row.Breakdown != want {
		t.Fatalf("%s breakdown %+v, want %+v", row.Item, *row.Breakdown, want)
	}
}

/*
================
TestChristmasGiftsCountWhatBecameOfAGift
================
*/
func TestChristmasGiftsCountWhatBecameOfAGift(t *testing.T) {
	w := newGiftWorld(t)
	a, b, c := w.character(), w.character(), w.character()
	for _, ch := range []*domain.Character{a, b, c} {
		w.hold(ch, "christmas-exchange", giftCandy, 5)
	}
	w.hold(a, "potion-recovery", giftCandy, 3)
	w.hold(a, "shop-transaction", giftCandy, 2)
	w.hold(b, "ground-drop", giftCandy, 0)
	w.hold(c, "storage", giftCandy, 0)

	row := w.report(ChristmasGiftLine{Item: giftCandy})[0]
	if row.Item != giftCandy || row.Receivers != 3 || row.Received != 15 {
		t.Fatalf("row %+v", row)
	}
	wantBreakdown(t, row, ChristmasGiftBreakdown{Used: 2, Sold: 1, Dropped: 5, Held: 7})
}

/*
================
TestChristmasGiftsIgnoreLossesBeforeTheFirstReceipt

A Unicorn sold an hour before So-ok gave one is not a gift sold.
================
*/
func TestChristmasGiftsIgnoreLossesBeforeTheFirstReceipt(t *testing.T) {
	w := newGiftWorld(t)
	owner := w.character()
	w.hold(owner, "mall-buy", giftUnicorn, 1)
	w.hold(owner, "shop-transaction", giftUnicorn, 0)
	w.clock = w.clock.Add(time.Hour)
	w.hold(owner, "christmas-exchange", giftUnicorn, 1)
	w.receivers(2, giftUnicorn, 1)

	row := w.report(ChristmasGiftLine{Item: giftUnicorn})[0]
	if row.Receivers != 3 || row.Received != 3 {
		t.Fatalf("row %+v", row)
	}
	wantBreakdown(t, row, ChristmasGiftBreakdown{Held: 3})
}

/*
================
TestChristmasGiftsCapLossesAtWhatWasReceived

Ten fireworks bought before, three from So-ok, eight used after: only
the three gifted ones count as used.
================
*/
func TestChristmasGiftsCapLossesAtWhatWasReceived(t *testing.T) {
	w := newGiftWorld(t)
	buyer := w.character()
	w.hold(buyer, "shop-transaction", giftShower, 10)
	w.clock = w.clock.Add(time.Hour)
	w.hold(buyer, "christmas-exchange", giftShower, 13)
	w.hold(buyer, "item-use", giftShower, 5)
	w.receivers(2, giftShower, 3)

	row := w.report(ChristmasGiftLine{Item: giftShower})[0]
	if row.Receivers != 3 || row.Received != 9 {
		t.Fatalf("row %+v", row)
	}
	wantBreakdown(t, row, ChristmasGiftBreakdown{Used: 3, Held: 6})
}

/*
================
TestChristmasGiftsCountSalesAfterTheWindow

Players clear their bags after Christmas: a sale after the window still
counts.
================
*/
func TestChristmasGiftsCountSalesAfterTheWindow(t *testing.T) {
	w := newGiftWorld(t)
	seller := w.character()
	w.hold(seller, "christmas-exchange", giftCandy, 1)
	w.receivers(2, giftCandy, 1)
	w.clock = time.Unix(dayStart+24*3600+3600, 0)
	w.hold(seller, "shop-transaction", giftCandy, 0)

	wantBreakdown(t, w.report(ChristmasGiftLine{Item: giftCandy})[0], ChristmasGiftBreakdown{Sold: 1, Held: 2})
}

/*
================
TestChristmasGiftsIgnoreReceiptsOutsideTheWindow
================
*/
func TestChristmasGiftsIgnoreReceiptsOutsideTheWindow(t *testing.T) {
	w := newGiftWorld(t)
	w.receivers(3, giftCandy, 1)
	w.clock = time.Unix(dayStart+24*3600+3600, 0)
	w.receivers(1, giftCandy, 1)

	if row := w.report(ChristmasGiftLine{Item: giftCandy})[0]; row.Receivers != 3 || row.Received != 3 {
		t.Fatalf("row %+v", row)
	}
}

/*
================
TestChristmasGiftsNetABuyback
================
*/
func TestChristmasGiftsNetABuyback(t *testing.T) {
	w := newGiftWorld(t)
	seller := w.character()
	w.hold(seller, "christmas-exchange", giftCandy, 5)
	w.hold(seller, "shop-transaction", giftCandy, 3)
	w.hold(seller, "shop-buyback", giftCandy, 4)
	w.receivers(2, giftCandy, 1)

	wantBreakdown(t, w.report(ChristmasGiftLine{Item: giftCandy})[0], ChristmasGiftBreakdown{Sold: 1, Held: 6})
}

/*
================
TestChristmasGiftsFoldTheFemaleRow
================
*/
func TestChristmasGiftsFoldTheFemaleRow(t *testing.T) {
	w := newGiftWorld(t)
	w.receivers(2, giftMittenM, 1)
	given := w.character()
	w.hold(given, "christmas-exchange", giftMittenF, 1)
	w.hold(given, "exchange", giftMittenF, 0)

	row := w.report(ChristmasGiftLine{Item: giftMittenM, Female: giftMittenF})[0]
	if row.Item != giftMittenM || row.Receivers != 3 || row.Received != 3 {
		t.Fatalf("row %+v", row)
	}
	wantBreakdown(t, row, ChristmasGiftBreakdown{Given: 1, Held: 2})
}

/*
================
TestChristmasGiftsWithholdUnderTheFloor

Two receivers: the breakdown would describe them, so only the count
shows.
================
*/
func TestChristmasGiftsWithholdUnderTheFloor(t *testing.T) {
	w := newGiftWorld(t)
	w.receivers(MinGiftReportReceivers-1, giftUnicorn, 1)

	row := w.report(ChristmasGiftLine{Item: giftUnicorn})[0]
	if !row.Withheld || row.Breakdown != nil || row.Receivers != MinGiftReportReceivers-1 || row.Received != int64(MinGiftReportReceivers-1) {
		t.Fatalf("row %+v", row)
	}
}

/*
================
TestGiftLossCategory
================
*/
func TestGiftLossCategory(t *testing.T) {
	for door, want := range map[string]string{
		"item-use": "used", "item-use-rename": "used", "potion-recovery": "used",
		"shop-transaction": "sold",
		"ground-drop":      "dropped",
		"exchange":         "given", "stall": "given", "stall-sale": "given", "market-list": "given",
		"market-offer": "given", "market-buy": "given", "player-cos-transfer": "given",
		"storage": "kept", "storage-transfer": "kept", "warehouse": "kept", "guild-storage": "kept",
		"cos-container-move": "kept", "storage-quest-inventory": "kept", "guild-storage-quest-inventory": "kept",
		"gm-ground-drop": "other", "cos-sell": "other",
	} {
		if got := giftLossCategory(door); got != want {
			t.Errorf("giftLossCategory(%q) = %q, want %q", door, got, want)
		}
	}
}

/*
================
giftWorld.route

The economy service over the world's store, snapshotted, with its
guarded handler; configure, when set, is the route's report.
================
*/
func (w *giftWorld) route(configure *ChristmasGiftReport) http.Handler {
	w.t.Helper()
	dir := w.t.TempDir()
	service, err := Open(dir, w.authority, time.Hour, func() time.Time { return w.clock })
	if err != nil {
		w.t.Fatal(err)
	}
	w.t.Cleanup(func() { _ = service.Close() })
	token := filepath.Join(dir, TokenFile)
	if err := os.WriteFile(token, []byte(testToken+"\n"), 0o600); err != nil {
		w.t.Fatal(err)
	}
	handler, err := service.Handler(token)
	if err != nil {
		w.t.Fatal(err)
	}
	if configure != nil {
		service.SetChristmasGiftReport(*configure)
	}
	if err := service.Snapshot(w.t.Context()); err != nil {
		w.t.Fatal(err)
	}
	return handler
}

/*
================
TestChristmasGiftsRouteIsAbsentUntilConfigured
================
*/
func TestChristmasGiftsRouteIsAbsentUntilConfigured(t *testing.T) {
	w := newGiftWorld(t)
	w.receivers(3, giftCandy, 1)
	if code, _ := get(t, w.route(nil), Path+"christmasgifts", true); code != http.StatusNotFound {
		t.Fatalf("unconfigured route = %d, want 404", code)
	}
}

/*
================
TestChristmasGiftsRouteAnswersTheReport
================
*/
func TestChristmasGiftsRouteAnswersTheReport(t *testing.T) {
	w := newGiftWorld(t)
	w.receivers(3, giftCandy, 2)
	report := w.window(ChristmasGiftLine{Item: giftCandy}, ChristmasGiftLine{Item: giftUnicorn})
	handler := w.route(&report)

	if code, _ := get(t, handler, Path+"christmasgifts", false); code != http.StatusForbidden {
		t.Fatalf("unauthorised = %d, want 403", code)
	}
	code, body := get(t, handler, Path+"christmasgifts", true)
	if code != http.StatusOK || body["minReceivers"] != float64(MinGiftReportReceivers) {
		t.Fatalf("route = %d %v", code, body)
	}
	if body["from"] != float64(report.From.Unix()) || body["to"] != float64(report.To.Unix()) || body["snapshotAt"] == nil {
		t.Fatalf("route window %v", body)
	}
	gifts, _ := body["gifts"].([]any)
	if len(gifts) != 2 {
		t.Fatalf("gifts %v", gifts)
	}
	candy, _ := gifts[0].(map[string]any)
	breakdown, _ := candy["breakdown"].(map[string]any)
	if candy["item"] != giftCandy || candy["received"] != float64(6) || breakdown["held"] != float64(6) {
		t.Fatalf("candy %v", candy)
	}
	if unicorn, _ := gifts[1].(map[string]any); unicorn["withheld"] != true || unicorn["breakdown"] != nil {
		t.Fatalf("unicorn %v", unicorn)
	}
}

/*
================
TestChristmasGiftsCountAlchemyAsUsed

The week-two Spirit stone is spent through the alchemy door.
================
*/
func TestChristmasGiftsCountAlchemyAsUsed(t *testing.T) {
	const stone = "ITEM_MALL_NASRUN_ARCHEMY_MAGICSTONE_UMDU"
	w := newGiftWorld(t)
	spender := w.character()
	w.hold(spender, "christmas-exchange", stone, 1)
	w.hold(spender, "alchemy", stone, 0)
	w.receivers(2, stone, 1)

	wantBreakdown(t, w.report(ChristmasGiftLine{Item: stone})[0], ChristmasGiftBreakdown{Used: 1, Held: 2})
}
