/*
===========================================================================

startergifts.go - goods every new character starts with

Port-only, custom (SRO_STARTER_GIFTS, off by default). A new character's
creation grant also carries the Monkey pickup pet and a pack of Reverse
Return Scrolls, so its first hours need no mall. They are
bound to the character, so a merchant pays nothing for them and an alt has
nothing to hand over.

They come with the creation grant and never again. A grant on entry, as
the starter kit's is (starterkit.go), would hand out another Monkey, a bag
of 28 slots, each time the last one was put in storage.

===========================================================================
*/

package enterworld

import (
	"os"
	"strings"

	log "github.com/sirupsen/logrus"
)

// EnvStarterGifts switches the gifts on ("on", "1" or "true").
const EnvStarterGifts = "SRO_STARTER_GIFTS"

// starterGifts is each gift and how many of it, one bag slot each.
var starterGifts = []struct {
	codename string
	count    int64
}{
	{"ITEM_COS_P_MYOWON_SCROLL", 1},
	{"ITEM_MALL_REVERSE_RETURN_SCROLL", 11},
}

/*
================
StarterGiftsEnabled
================
*/
func StarterGiftsEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvStarterGifts))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
appendStarterGifts

The creation externs with the gifts last, while the switch is on. A gift
the item data does not hold is logged and left out.
================
*/
func appendStarterGifts(externs []WireItem, items ItemRefSource) []WireItem {
	if !StarterGiftsEnabled() {
		return externs
	}
	for _, gift := range starterGifts {
		row, ok := items.ItemRefByCodename(gift.codename)
		if !ok || row == nil {
			log.Warnf("bootstrap: starter gift %s missing from itemdata", gift.codename)
			continue
		}
		externs = append(externs, WireItem{RefObjID: row.RefObjID, TypeFlags: row.TypeFlags(), Codename: row.Codename,
			Name: row.Name, NativeFields: ItemWireFields(row.NativeFields), Icon: row.Icon, Kind: "item",
			StackCount: gift.count, CharacterBound: true})
	}
	return externs
}
