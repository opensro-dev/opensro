/*
===========================================================================

binding.go - port-only ownership flags for bound bag and warehouse bodies,
and the flag of a body that carries sockets

===========================================================================
*/
package wire

// Item ids in the supported catalogues fit below these reserved bits.
// Reference tables and native item bodies keep their original numbers.
const (
	boundReference   uint32 = 1 << 31
	accountReference uint32 = 1 << 30
	foreignReference uint32 = 1 << 29
	resaleReference  uint32 = 1 << 28
	socketReference  uint32 = 1 << 27
)

/*
================
inventoryReference
================
*/
func (b ItemBody) inventoryReference() uint32 {
	id := b.RefObjID
	if b.carriesSockets() {
		id |= socketReference
	}
	if !b.CharacterBound {
		return id
	}
	id |= boundReference
	if b.AccountSupply {
		id |= accountReference
	}
	if b.RewardSale {
		id |= resaleReference
	}
	if b.ForeignOwner {
		id |= foreignReference
	}
	return id
}
