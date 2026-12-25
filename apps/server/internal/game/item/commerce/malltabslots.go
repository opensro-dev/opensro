/*
===========================================================================

malltabslots.go - free places on the mall's shelves

An offer's shop, tab and slot are its address on the wire, so a second
listing of a good goes behind the last one of its tab.

===========================================================================
*/
package commerce

import "math"

// tabSlots is each tab's next free slot, the tab named by slot 0.
type tabSlots map[MallAddress]int

/*
================
newTabSlots
================
*/
func newTabSlots(offers []MallPackage) tabSlots {
	next := tabSlots{}
	for _, offer := range offers {
		tab := offer.MallAddress
		tab.Slot = 0
		next[tab] = max(next[tab], int(offer.Slot)+1)
	}
	return next
}

/*
================
tabSlots.take

The next address on address's tab; false when the tab is full.
================
*/
func (s tabSlots) take(address MallAddress) (MallAddress, bool) {
	tab := address
	tab.Slot = 0
	if s[tab] > math.MaxUint8 {
		return address, false
	}
	address.Slot = uint8(s[tab])
	s[tab]++
	return address, true
}
