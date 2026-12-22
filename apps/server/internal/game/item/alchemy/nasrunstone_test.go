/*
===========================================================================

nasrunstone_test.go - the Devil's Spirit magic stone on a Spirit

===========================================================================
*/

package alchemy

import (
	"errors"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
spiritStoneFixture

The Spirit fixture with the jewel's slot holding two Spirit stones
(3/3/11/7, degree 1, chance 100, Desc1 MATTR_NASRUN_UMDU) and the
catalog carrying the stone's option row.
================
*/
func spiritStoneFixture(nasrunOn bool, option string) (*Catalog, []inventory.Item) {
	c, items := spiritFixture(nasrunOn)
	c.Items["stone"] = Reference{ID: 6, Name: "stone", Flags: wire.PackTypeFlags(3, 3, 11, 7),
		Params: [5]uint32{1, 0, 0, 100, 0}, Descriptions: [5]string{option}}
	for _, row := range enterworld.NasrunMagicOptions() {
		c.Magic[uint16(row.ParamID)] = Magic{ID: uint16(row.ParamID), Name: row.OptionName, Degree: int(row.Degree), Tag: row.Tag}
	}
	items[len(items)-1] = inventory.Item{Slot: 17, RefObjID: 6, Codename: "stone", TypeFlags: c.Items["stone"].Flags, Quantity: 2}
	return c, items
}

/*
================
TestSpiritStoneRollsHalfAndDrawsItsValue

A draw under 50 succeeds and the second draw picks the value (2, 4, 6,
8, 10 %); a second success replaces the option, even with a lower value,
rather than adding another. A draw at 50 fails: the Spirit keeps what it
had and the stone is spent either way.
================
*/
func TestSpiritStoneRollsHalfAndDrawsItsValue(t *testing.T) {
	option := func(value uint32) uint64 {
		return uint64(value)<<32 | uint64(enterworld.NasrunUniqueDamageParamID)
	}
	c, items := spiritStoneFixture(true, enterworld.NasrunUniqueDamageOptionName)
	items[len(items)-1].Quantity = 3
	r, err := c.Stone(items, []uint8{16, 17}, true, 0, sequence(t, 49, 4))
	if err != nil || !r.Success {
		t.Fatalf("stone = %+v, %v", r, err)
	}
	spirit, stone := spiritResult(t, r)
	if len(spirit.MagicOptions) != 1 || spirit.MagicOptions[0] != option(10) || stone.Quantity != 2 {
		t.Fatalf("spirit %+v stone %+v", spirit, stone)
	}
	r, err = c.Stone(r.Items, []uint8{16, 17}, true, 0, sequence(t, 0, 0))
	if err != nil || !r.Success {
		t.Fatalf("second stone = %+v, %v", r, err)
	}
	if spirit, _ = spiritResult(t, r); len(spirit.MagicOptions) != 1 || spirit.MagicOptions[0] != option(2) {
		t.Fatalf("second stone did not replace: %+v", spirit.MagicOptions)
	}
	r, err = c.Stone(r.Items, []uint8{16, 17}, true, 0, sequence(t, 50))
	if err != nil || r.Success {
		t.Fatalf("draw 50 = %+v, %v", r, err)
	}
	if spirit, stone = spiritResult(t, r); len(spirit.MagicOptions) != 1 || spirit.MagicOptions[0] != option(2) || stone.Quantity != 0 {
		t.Fatalf("failed stone changed the Spirit or kept the stone: %+v %+v", spirit, stone)
	}
}

/*
================
TestSpiritStoneRefusals

Another magic stone on a Spirit answers the wrong-item code and spends nothing;
with SRO_NASRUN off a Spirit is no stone target (0x10), as before the rule.
================
*/
func TestSpiritStoneRefusals(t *testing.T) {
	c, items := spiritStoneFixture(true, "MATTR_STR")
	if _, err := c.Stone(items, []uint8{16, 17}, true, 0, sequence(t)); !errors.Is(err, Refusal(stoneErrWrongItem)) {
		t.Fatalf("foreign stone on a Spirit: %v", err)
	}
	c, items = spiritStoneFixture(false, enterworld.NasrunUniqueDamageOptionName)
	if _, err := c.Stone(items, []uint8{16, 17}, true, 0, sequence(t)); !errors.Is(err, Refusal(0x10)) {
		t.Fatalf("stone with SRO_NASRUN off: %v", err)
	}
}
