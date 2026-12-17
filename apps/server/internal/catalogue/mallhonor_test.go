/*
===========================================================================

mallhonor_test.go - the published honor goods are the mall's honor offers

===========================================================================
*/
package catalogue

import (
	"reflect"
	"testing"

	"opensro.online/server/internal/game/item/commerce"
)

// Two honor offers around a silk one: a pack with gold and an
// honor-only ticket.
const (
	testHonorPackItem   = 101
	testHonorPackCount  = 11
	testHonorPackHonor  = 11
	testHonorPackGold   = 3801000
	testSilkItem        = 102
	testSilkPrice       = 88
	testHonorTicketItem = 103
	testHonorTicket     = 100
)

/*
================
TestMallHonorListsOnlyTheHonorOffers

Every package priced in honor is published with its items, count, honor
and gold, in catalogue order; a silk package is not.
================
*/
func TestMallHonorListsOnlyTheHonorOffers(t *testing.T) {
	offers := []commerce.MallPackage{
		{ItemIDs: []uint32{testHonorPackItem}, Count: testHonorPackCount, HonorPrice: testHonorPackHonor, GoldPrice: testHonorPackGold},
		{ItemIDs: []uint32{testSilkItem}, Silk: testSilkPrice},
		{ItemIDs: []uint32{testHonorTicketItem}, HonorPrice: testHonorTicket},
	}
	want := []MallHonorGood{
		{ItemIDs: []uint32{testHonorPackItem}, Count: testHonorPackCount, Honor: testHonorPackHonor, Gold: testHonorPackGold},
		{ItemIDs: []uint32{testHonorTicketItem}, Honor: testHonorTicket},
	}
	if got := BuildMallHonor(offers); !reflect.DeepEqual(got, want) {
		t.Fatalf("BuildMallHonor = %+v, want %+v", got, want)
	}
	if got := BuildMallHonor(offers[1:2]); got != nil {
		t.Fatalf("a silk-only mall publishes %+v, want nothing", got)
	}
}

func TestMallStyleExport(t *testing.T) {
	offers := []commerce.MallPackage{{StyleBound: true, Silk: 150, ItemIDs: []uint32{testSilkItem}}, {GoldPrice: 2100000, ItemIDs: []uint32{testHonorPackItem}}}
	got := BuildMallHonor(offers)
	if len(got) != 2 || got[0].Silk != 150 || got[0].Honor != 0 || got[0].EarnedDays != 0 || got[1].Gold != 2100000 || got[1].Honor != 0 {
		t.Fatal(got)
	}
}
