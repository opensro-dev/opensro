/*
===========================================================================

fortress_forge_table_test.go - each fortress's smith takes its own list

===========================================================================
*/
package action

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/siege"
)

const (
	// The v1.150 id of a Jangan-only item (ITEM_FORT_TABLET_HANGA_GOLD).
	forgeTestJanganOnly = uint32(19228)
	// The Bandit fortress's id (siegefortress.txt).
	forgeTestBanditFortress = uint32(6)
)

/*
================
TestFortressSmithRefusesAnotherFortressesItem

The held fortress lists the barricade alone; the gold tablet is another
fortress's. The reference server's start looks the row up by the
request's fortress and item, so the tablet is refused 3 there and the
barricade is taken.
================
*/
func TestFortressSmithRefusesAnotherFortressesItem(t *testing.T) {
	d, _ := fortressForgeFixture(t)
	rt, c := d.rt, d.character
	rt.fortressForges = fortressForgeTable{
		fortressTaxTestID:       {forgeTestSmithItem: {gold: 6667, gp: 122, minutes: 7}},
		forgeTestBanditFortress: {forgeTestJanganOnly: {gold: 1500000, gp: 6819, minutes: 450}},
	}
	gold := int64(400000)
	d.authority.MutateCharacter(c, "forge-fixture", func() { c.Gold = &gold })
	setForgeGuild(t, d, 6000, 0)
	send := func(ref uint32) []byte {
		t.Helper()
		return forgeReply(t, rt.HandleFortressInteraction(testDivision, c, forgeRequest(siege.ActionSmithProduce, fortressTaxTestID, ref, 1)))
	}
	if got, want := send(forgeTestJanganOnly), []byte{0x0e, 2, domain.FortressForgeErrUnknown}; !bytes.Equal(got, want) {
		t.Fatalf("another fortress's item: reply %x, want %x", got, want)
	}
	if got := send(forgeTestSmithItem); len(got) < 2 || got[1] != 1 {
		t.Fatalf("the fortress's own item: reply %x, want success", got)
	}
}

/*
================
TestLoadFortressForgesKeysByFortress

Jangan's row and Bandit's seven (the import's v1.188 list at v1.150 ids
and v1.188 prices, #5433) land under their own fortress ids: Bandit's
list is exactly its seven, without Jangan's gold tablet.
================
*/
func TestLoadFortressForgesKeysByFortress(t *testing.T) {
	bandit := map[uint32]fortressForgeRow{
		19231: {gold: 6667, gp: 122, minutes: 7}, 19232: {gold: 33334, gp: 477, minutes: 11},
		19233: {gold: 10000, gp: 182, minutes: 3}, 19234: {gold: 11667, gp: 213, minutes: 4},
		19605: {gold: 33334, gp: 477, minutes: 11}, 19606: {gold: 66667, gp: 953, minutes: 21},
		19609: {gold: 23334, gp: 425, minutes: 8},
	}
	table := "1\t1\t19228\t1500000\t6819\t450\n"
	for ref, row := range bandit {
		table += fmt.Sprintf("1\t6\t%d\t%d\t%d\t%d\n", ref, row.gold, row.gp, row.minutes)
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "siegefortressitemforge.txt"), []byte(table), 0o600); err != nil {
		t.Fatal(err)
	}
	forges, err := loadFortressForges(dir)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(forges[forgeTestBanditFortress], bandit) {
		t.Fatalf("Bandit rows %+v", forges[forgeTestBanditFortress])
	}
	if jangan := forges[1]; len(jangan) != 1 || jangan[forgeTestJanganOnly].gold != 1500000 {
		t.Fatalf("Jangan rows %+v", jangan)
	}
}
