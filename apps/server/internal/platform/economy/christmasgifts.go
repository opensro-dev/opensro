/*
===========================================================================

christmasgifts.go - what became of So-ok's winter gifts (port-only)

Port-only, not native. The staff route /economy/v1/christmasgifts answers,
per gift of the winter event's table, how many characters received it
from So-ok and what they did with it since: used, sold to an NPC,
dropped on the ground, given to another player, lost some other way, or
still held. The owner reads it to learn which gifts players liked.

Nothing here reads the live authority: the answer is computed from the
economy owner's newest snapshot copy, out of the item ledger the store
already writes (store/item_ledger.go): exact rows for the receipt, drop,
trade and storage doors, per-character hourly buckets for the bulk doors
(item use, potions, merchant sales). No gameplay code calls this report.

Attribution: only characters who received a gift count, only changes at
or after their first receipt (an exact row from its millisecond, a bucket
from that hour), and never more than they received - the fireworks,
scrolls and Unicorn also come from the mall, loot and Halloween, and a
pre-event stock sold afterwards must not read as a gift sold. Receipts
count inside the event window; losses count up to the snapshot, so a bag
cleared after Christmas still shows. A storage deposit is the
character's loss in the ledger but a kept gift here.

Name-free: no character or account leaves this file. A gift with fewer
receivers than MinGiftReportReceivers shows its counts only: its
breakdown would describe one or two players.

===========================================================================
*/
package economy

import (
	"database/sql"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"time"
)

// MinGiftReportReceivers is the privacy floor, the seal census's and the
// kill stats' three.
const MinGiftReportReceivers = 3

// giftReceiptDoors are the doors through which So-ok hands a gift
// (action/seasonal_exchange.go, the winter exchange's name "christmas").
var giftReceiptDoors = map[string]bool{
	"christmas-exchange": true,
	"christmas-prize":    true,
}

// giftBuybackDoor gains undo merchant sales.
const giftBuybackDoor = "shop-buyback"

// The loss categories, in the order the cap takes them.
const (
	giftUsed = iota
	giftSold
	giftDropped
	giftGiven
	giftOther
	giftCategories
)

// giftCategoryNames are the categories' words (giftLossCategory), plus
// "kept" for a door that moves a gift without losing it.
var giftCategoryNames = [giftCategories]string{"used", "sold", "dropped", "given", "other"}

const giftKept = "kept"

// giftDoorCategories maps a door word to its category; an unlisted door
// is "other", and every "item-use-" door is "used" (giftLossCategory).
var giftDoorCategories = map[string]string{
	"item-use":        "used",
	"potion-recovery": "used",
	// The alchemy window spends a magic stone (the week-two Spirit stone).
	"alchemy":             "used",
	"shop-transaction":    "sold",
	"ground-drop":         "dropped",
	"exchange":            "given",
	"stall":               "given",
	"stall-sale":          "given",
	"market-list":         "given",
	"market-offer":        "given",
	"market-buy":          "given",
	"player-cos-transfer": "given",
	"storage":             giftKept,
	"storage-transfer":    giftKept,
	"warehouse":           giftKept,
	"guild-storage":       giftKept,
	"cos-container-move":  giftKept,
	// A quest item stored in the warehouse or guild storage.
	"storage-quest-inventory":       giftKept,
	"guild-storage-quest-inventory": giftKept,
}

/*
================
ChristmasGiftLine

One gift of the report: its codename and, for a gift cut for the
wearer's sex, its female row's, folded into the same line.
================
*/
type ChristmasGiftLine struct {
	Item   string
	Female string
}

/*
================
ChristmasGiftReport

The route's configuration: the gifts in table order and the event
window whose receipts count.
================
*/
type ChristmasGiftReport struct {
	Lines    []ChristmasGiftLine
	From, To time.Time
}

/*
================
ChristmasGiftBreakdown

What became of one gift's received copies; the parts sum to received.
================
*/
type ChristmasGiftBreakdown struct {
	Used    int64 `json:"used"`
	Sold    int64 `json:"sold"`
	Dropped int64 `json:"dropped"`
	Given   int64 `json:"given"`
	Other   int64 `json:"other"`
	Held    int64 `json:"held"`
}

/*
================
ChristmasGiftRow

One gift's answer. Breakdown is nil (and Withheld true) under the
privacy floor.
================
*/
type ChristmasGiftRow struct {
	Item      string                  `json:"item"`
	Receivers int                     `json:"receivers"`
	Received  int64                   `json:"received"`
	Withheld  bool                    `json:"withheld"`
	Breakdown *ChristmasGiftBreakdown `json:"breakdown,omitempty"`
}

/*
================
giftLossCategory

The category of a door's loss: "used", "sold", "dropped", "given",
"kept" or "other". door is domain.EconomyDoor's word.
================
*/
func giftLossCategory(door string) string {
	if category, known := giftDoorCategories[door]; known {
		return category
	}
	if strings.HasPrefix(door, "item-use-") {
		return "used"
	}
	return "other"
}

/*
================
giftTally

One character's account of one gift line.
================
*/
type giftTally struct {
	received    int64
	firstAtMs   int64
	firstHourMs int64
	loss        [giftCategories]int64
	buyback     int64
}

/*
================
giftTally.note

One signed change through door: a loss lands in its category, a
buyback gain undoes sales, every other gain is ignored.
================
*/
func (tally *giftTally) note(door string, count int64) {
	if count > 0 {
		if door == giftBuybackDoor {
			tally.buyback += count
		}
		return
	}
	category := giftLossCategory(door)
	for i, name := range giftCategoryNames {
		if name == category {
			tally.loss[i] -= count
			return
		}
	}
}

/*
================
giftTallyKey
================
*/
type giftTallyKey struct {
	charID int64
	line   int
}

/*
================
giftLedgerRow

One change read from either ledger table: atMs is an exact row's
instant or a bucket's hour start.
================
*/
type giftLedgerRow struct {
	atMs   int64
	charID int64
	door   string
	item   string
	count  int64
	bucket bool
}

/*
================
readChristmasGifts

The report over the snapshot db, one row per line in report.Lines order.
================
*/
func readChristmasGifts(db *sql.DB, report ChristmasGiftReport) ([]ChristmasGiftRow, error) {
	lineOf := map[string]int{}
	for i, line := range report.Lines {
		lineOf[line.Item] = i
		if line.Female != "" {
			lineOf[line.Female] = i
		}
	}
	fromMs, toMs := report.From.UnixMilli(), report.To.UnixMilli()
	rows, err := readGiftLedgerRows(db, lineOf, fromMs)
	if err != nil {
		return nil, err
	}
	tallies := map[giftTallyKey]*giftTally{}
	for _, row := range rows {
		if row.bucket || !giftReceiptDoors[row.door] || row.count <= 0 || row.atMs < fromMs || row.atMs > toMs {
			continue
		}
		key := giftTallyKey{row.charID, lineOf[row.item]}
		tally := tallies[key]
		if tally == nil {
			tally = &giftTally{firstAtMs: row.atMs}
			tallies[key] = tally
		}
		tally.received += row.count
		tally.firstAtMs = min(tally.firstAtMs, row.atMs)
		tally.firstHourMs = tally.firstAtMs - tally.firstAtMs%int64(time.Hour/time.Millisecond)
	}
	for _, row := range rows {
		tally := tallies[giftTallyKey{row.charID, lineOf[row.item]}]
		if tally == nil || giftReceiptDoors[row.door] {
			continue
		}
		if (row.bucket && row.atMs < tally.firstHourMs) || (!row.bucket && row.atMs < tally.firstAtMs) {
			continue
		}
		tally.note(row.door, row.count)
	}
	return foldGiftTallies(report.Lines, tallies), nil
}

/*
================
foldGiftTallies

Each character's tally capped at what it received, in category order,
summed per line; a line under the floor keeps its counts only.
================
*/
func foldGiftTallies(lines []ChristmasGiftLine, tallies map[giftTallyKey]*giftTally) []ChristmasGiftRow {
	out := make([]ChristmasGiftRow, len(lines))
	sums := make([][giftCategories + 1]int64, len(lines))
	for i, line := range lines {
		out[i].Item = line.Item
	}
	for key, tally := range tallies {
		tally.loss[giftSold] = max(0, tally.loss[giftSold]-tally.buyback)
		remaining := tally.received
		for category := range giftCategories {
			taken := min(tally.loss[category], remaining)
			sums[key.line][category] += taken
			remaining -= taken
		}
		sums[key.line][giftCategories] += remaining
		out[key.line].Receivers++
		out[key.line].Received += tally.received
	}
	for i := range out {
		if out[i].Receivers < MinGiftReportReceivers {
			out[i].Withheld = true
			continue
		}
		sum := sums[i]
		out[i].Breakdown = &ChristmasGiftBreakdown{
			Used: sum[giftUsed], Sold: sum[giftSold], Dropped: sum[giftDropped],
			Given: sum[giftGiven], Other: sum[giftOther], Held: sum[giftCategories],
		}
	}
	return out
}

/*
================
readGiftLedgerRows

Every change of the lines' items from both ledger tables since fromMs
(a bucket since its hour): no receipt precedes the window, so no
earlier change can count, and the read skips the event's prehistory.
================
*/
func readGiftLedgerRows(db *sql.DB, lineOf map[string]int, fromMs int64) ([]giftLedgerRow, error) {
	if len(lineOf) == 0 {
		return nil, nil
	}
	items := make([]any, 0, len(lineOf))
	for item := range lineOf {
		items = append(items, item)
	}
	in := strings.TrimSuffix(strings.Repeat("?,", len(items)), ",")
	hourMs := fromMs - fromMs%int64(time.Hour/time.Millisecond)
	var out []giftLedgerRow
	for _, query := range []struct {
		sql    string
		since  int64
		bucket bool
	}{
		{`SELECT at_ms, char_id, door, item, count FROM item_ledger WHERE at_ms >= ? AND item IN (` + in + `)`, fromMs, false},
		{`SELECT hour_ms, char_id, door, item, total FROM item_ledger_char_hours WHERE hour_ms >= ? AND item IN (` + in + `)`, hourMs, true},
	} {
		rows, err := db.Query(query.sql, append([]any{query.since}, items...)...)
		if err != nil {
			return nil, fmt.Errorf("christmas gifts: %w", err)
		}
		for rows.Next() {
			row := giftLedgerRow{bucket: query.bucket}
			if err := rows.Scan(&row.atMs, &row.charID, &row.door, &row.item, &row.count); err != nil {
				rows.Close()
				return nil, fmt.Errorf("christmas gifts: %w", err)
			}
			out = append(out, row)
		}
		if err := rows.Close(); err != nil {
			return nil, err
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}
	return out, nil
}

/*
================
Service.SetChristmasGiftReport

Opens /economy/v1/christmasgifts over report; the GameWorld calls it at
boot only while the winter event runs (wiring_christmasgifts.go).
================
*/
func (s *Service) SetChristmasGiftReport(report ChristmasGiftReport) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.christmasGifts = &report
}

/*
================
Service.serveChristmasGifts

The report over the newest snapshot (at); 404 while no report is set.
================
*/
func (s *Service) serveChristmasGifts(w http.ResponseWriter, r *http.Request, at time.Time) {
	s.mu.Lock()
	report := s.christmasGifts
	s.mu.Unlock()
	if report == nil {
		http.NotFound(w, r)
		return
	}
	db, err := openSnapshot(filepath.Join(s.dir, SnapshotFile))
	if err != nil {
		s.fail(w, err)
		return
	}
	defer db.Close()
	gifts, err := readChristmasGifts(db, *report)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, map[string]any{
		"snapshotAt": at.Unix(), "from": report.From.Unix(), "to": report.To.Unix(),
		"minReceivers": MinGiftReportReceivers, "gifts": gifts,
	})
}
