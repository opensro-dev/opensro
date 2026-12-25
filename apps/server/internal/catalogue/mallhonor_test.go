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

/*
================
TestSilkPetExport

A pet's silk copy is published beside its honor and gold offer.
================
*/
func TestSilkPetExport(t *testing.T) {
	const petSilk = 500
	pet := []uint32{testSilkItem}
	got := BuildMallHonor([]commerce.MallPackage{{HonorPrice: 15, GoldPrice: 42000000, ItemIDs: pet}, {AccountBound: true, Silk: petSilk, ItemIDs: pet}})
	if len(got) != 2 || got[0].Silk != 0 || got[1].Silk != petSilk || got[1].Honor != 0 || got[1].Gold != 0 {
		t.Fatal(got)
	}
}

/*
================
TestRepricedExport

A silk price of the operator's own is published; a native one is not, as
before: the site knows it from the item data.
================
*/
func TestRepricedExport(t *testing.T) {
	const own, native = 130, 60
	item := []uint32{testSilkItem}
	got := BuildMallHonor([]commerce.MallPackage{{Repriced: true, Silk: own, ItemIDs: item}, {Silk: native, ItemIDs: item}})
	if len(got) != 1 || got[0].Silk != own {
		t.Fatal(got)
	}
}
