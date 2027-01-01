package enterworld

import (
	"bytes"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"slices"
	"strings"
	"testing"
)

func TestCOSPetRestorationIncludesBehaviorAndSummonSlot(t *testing.T) {
	for _, band := range []uint16{3, 4} {
		cos := &CharacterCOS{GID: 7, RefObjID: 102, CurrentHP: 100, CurrentMP: 50, Name: "pet", CommandMode: 0xc7, Experience: 0x123456789abcdef0, Level: 40, Satiety: 9999, InventorySlot: 14}
		ref := &CharacterRef{RefObjID: 102, TidWord: band<<11 | 0x1c6}
		got, e := BuildCOSRecord(cos, ref, nil)
		if e != nil {
			t.Fatal(e)
		}
		want := wire.NewWriter(50).U32(7).U32(102).U32(100).U32(50)
		if band == 3 {
			want.U64(0x123456789abcdef0).U8(40).U16(9999)
		}
		want.U32(0xc7).U16(3).Bytes([]byte("pet")).U8(0).U32(0).U8(14)
		if !bytes.Equal(got, want.Payload()) {
			t.Fatalf("band %d: %x", band, got)
		}
		// The capacity is one wire byte: v1.150 authors transport bags up to
		// 177 slots (the item mall's level 120 transports). A bag with no
		// capacity, or more rows than slots, is refused.
		cos.Container = &domain.COSContainer{Capacity: 177}
		if _, e = BuildCOSRecord(cos, ref, nil); e != nil {
			t.Fatalf("a 177-slot transport bag was refused: %v", e)
		}
		for _, bag := range []*domain.COSContainer{{Capacity: 0}, {Capacity: 1, Rows: make([]domain.InventoryRow, 2)}} {
			cos.Container = bag
			if _, e = BuildCOSRecord(cos, ref, nil); e == nil {
				t.Fatalf("an invalid bag %+v was admitted", bag)
			}
		}
	}
}

/*
================
tokenItemRefs
================
*/
type tokenItemRefs map[string]*ItemRef

func (refs tokenItemRefs) ItemRefByCodename(codename string) (*ItemRef, bool) {
	ref, ok := refs[codename]
	return ref, ok
}

func (refs tokenItemRefs) ItemRefByID(id uint32) (*ItemRef, bool) {
	for _, ref := range refs {
		if ref.RefObjID == id {
			return ref, true
		}
	}
	return nil, false
}

/*
================
TestCOSContainerHoldsShopTokensNotGoldHeaps

A grab pet or transport bag holds the shop tokens that share the gold
group (TID 3.3.5.1); a gold heap (3.3.5.0) never becomes a container item.
================
*/
func TestCOSContainerHoldsShopTokensNotGoldHeaps(t *testing.T) {
	refs := tokenItemRefs{
		"ITEM_ETC_SD_TOKEN_02": {RefObjID: 42864, Codename: "ITEM_ETC_SD_TOKEN_02", TypeIDs: [4]int64{3, 3, 5, 1}},
		"ITEM_ETC_GOLD_01":     {RefObjID: 1, Codename: "ITEM_ETC_GOLD_01", TypeIDs: [4]int64{3, 3, 5, 0}},
	}
	cos := &CharacterCOS{GID: 7, RefObjID: 102, Name: "pet", InventorySlot: 14}
	ref := &CharacterRef{RefObjID: 102, TidWord: 3<<11 | 0x1c6}
	for codename, admitted := range map[string]bool{"ITEM_ETC_SD_TOKEN_02": true, "ITEM_ETC_GOLD_01": false} {
		item := refs[codename]
		cos.Container = &domain.COSContainer{Capacity: 4, Rows: []domain.InventoryRow{
			{Slot: 0, RefObjID: item.RefObjID, Codename: codename, TypeFlags: item.TypeFlags(), StackCount: 3},
		}}
		if _, err := BuildCOSRecord(cos, ref, refs); (err == nil) != admitted {
			t.Fatalf("%s in a pet bag: err %v, want admitted %v", codename, err, admitted)
		}
	}
}

/*
================
TestCOSContainerLeavesUncataloguedRowsOffTheWire

Live 12-06: a pet bag holding a siege-engine scroll the published data
no longer names refused its owner's world entry on every login. The row
stays on the record and is left off the wire, so the record is the one a
bag without it builds.
================
*/
func TestCOSContainerLeavesUncataloguedRowsOffTheWire(t *testing.T) {
	refs := tokenItemRefs{
		"ITEM_ETC_SD_TOKEN_02": {RefObjID: 42864, Codename: "ITEM_ETC_SD_TOKEN_02", TypeIDs: [4]int64{3, 3, 5, 1}},
	}
	token := refs["ITEM_ETC_SD_TOKEN_02"]
	known := domain.InventoryRow{Slot: 0, RefObjID: token.RefObjID, Codename: token.Codename, TypeFlags: token.TypeFlags(), StackCount: 3}
	dropped := domain.InventoryRow{Slot: 1, RefObjID: 33750, Codename: "ITEM_COS_P_FORTRESS_BATTERING", TypeFlags: 4588, StackCount: 1}
	cos := &CharacterCOS{GID: 7, RefObjID: 102, Name: "pet", InventorySlot: 14}
	ref := &CharacterRef{RefObjID: 102, TidWord: 4<<11 | 0x1c6}
	bag := &domain.COSContainer{Capacity: 4, Rows: []domain.InventoryRow{known, dropped}}
	cos.Container = bag
	withDropped, err := BuildCOSRecord(cos, ref, refs)
	if err != nil {
		t.Fatalf("a bag with an uncatalogued row: %v", err)
	}
	cos.Container = &domain.COSContainer{Capacity: 4, Rows: []domain.InventoryRow{known}}
	without, err := BuildCOSRecord(cos, ref, refs)
	if err != nil {
		t.Fatal(err)
	}
	if string(withDropped) != string(without) {
		t.Fatalf("record with the dropped row %x, without %x", withDropped, without)
	}
	if len(bag.Rows) != 2 || bag.Rows[1].Codename != dropped.Codename {
		t.Fatalf("the stored bag changed: %+v", bag.Rows)
	}
}

/*
================
TestEntryNeverRestoresABroodActor

Live 12-06: a crow brood (port-only Stormbrood egg or clone) still alive
when its owner re-entered failed the companion identity check and refused
the whole entry. Only a summoned, living, non-brood companion restores.
================
*/
func TestEntryNeverRestoresABroodActor(t *testing.T) {
	cases := []struct {
		cos  CharacterCOS
		want bool
	}{
		{CharacterCOS{Summoned: true, CurrentHP: 10}, true},
		{CharacterCOS{Summoned: true, CurrentHP: 10, BroodStage: 1}, false},
		{CharacterCOS{Summoned: true, CurrentHP: 10, BroodStage: 2}, false},
		{CharacterCOS{Summoned: false, CurrentHP: 10}, false},
		{CharacterCOS{Summoned: true, CurrentHP: 0}, false},
	}
	for _, c := range cases {
		if got := restoresAtEntry(&c.cos); got != c.want {
			t.Errorf("%+v restores %v, want %v", c.cos, got, c.want)
		}
	}
}

/*
================
TestCheckCOSRecordAnswersAsTheBuild

The check refuses what the build refuses and passes what it builds, and it
writes nothing: a full bag is asked about three times for each item a pet
picks up.
================
*/
func TestCheckCOSRecordAnswersAsTheBuild(t *testing.T) {
	const (
		token    = "ITEM_ETC_SD_TOKEN_02"
		summoner = "ITEM_COS_P_TEST_SCROLL"
		capacity = 196
	)
	refs := tokenItemRefs{
		token:    {RefObjID: 42864, Codename: token, TypeIDs: [4]int64{3, 3, 5, 1}},
		summoner: {RefObjID: 2, Codename: summoner, TypeIDs: [4]int64{3, 2, 1, 1}},
	}
	row := func(codename string, slot int64) domain.InventoryRow {
		return domain.InventoryRow{Slot: slot, RefObjID: refs[codename].RefObjID, Codename: codename, TypeFlags: refs[codename].TypeFlags(), StackCount: 1}
	}
	full := make([]domain.InventoryRow, capacity)
	for slot := range full {
		full[slot] = row(token, int64(slot))
	}
	noCount, longOwner, badVariance, nameless := row(token, 0), row(token, 0), row(token, 0), row(summoner, 0)
	noCount.StackCount, badVariance.VarianceBits = 0, "blue"
	nameless.Summon = &CharacterCOS{}
	longOwner.TradeOwner = strings.Repeat("x", 70000)
	pet := &CharacterCOS{GID: 7, RefObjID: 102, Name: "pet", InventorySlot: 14}
	ref := &CharacterRef{RefObjID: 102, TidWord: 3<<11 | 0x1c6}
	for name, tc := range map[string]struct {
		rows []domain.InventoryRow
		ok   bool
	}{
		"full bag":         {full, true},
		"no rows":          {nil, true},
		"too many rows":    {append(slices.Clone(full), row(token, 0)), false},
		"a slot twice":     {[]domain.InventoryRow{row(token, 3), row(token, 3)}, false},
		"past the bag":     {[]domain.InventoryRow{row(token, capacity)}, false},
		"no count":         {[]domain.InventoryRow{noCount}, false},
		"no number":        {[]domain.InventoryRow{badVariance}, false},
		"empty scroll":     {[]domain.InventoryRow{row(summoner, 0)}, true},
		"a pet of no kind": {[]domain.InventoryRow{nameless}, false},
		"not in the table": {[]domain.InventoryRow{{Codename: "ITEM_GONE"}}, true},
	} {
		pet.Container = &domain.COSContainer{Capacity: capacity, Rows: tc.rows}
		_, built := BuildCOSRecord(pet, ref, refs)
		checked := CheckCOSRecord(pet, ref, refs)
		if (built == nil) != tc.ok || (checked == nil) != tc.ok {
			t.Errorf("%s: build %v, check %v, want ok %v", name, built, checked, tc.ok)
		}
	}
	pet.Container = &domain.COSContainer{Capacity: capacity, Rows: full}
	if allocated := testing.AllocsPerRun(10, func() { _ = CheckCOSRecord(pet, ref, refs) }); allocated > 0 {
		t.Errorf("checking a full bag allocates %v times", allocated)
	}
	pet.Container.Rows = []domain.InventoryRow{longOwner}
	_, built := BuildCOSRecord(pet, ref, refs)
	if checked := CheckCOSRecord(pet, ref, refs); (built == nil) != (checked == nil) {
		t.Errorf("a long trade owner: build %v, check %v", built, checked)
	}
}
