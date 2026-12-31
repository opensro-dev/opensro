/*
===========================================================================

unicornmount.go - the Unicorn summon handled like the Rudolph

Port-only, tuning (owner, 2026-12-11). The v1.150 itemdata authors the
Unicorn summon ITEM_COS_C_UNICORN as a single, untradable, unsellable row
(CanTrade, CanSell, CanBorrow, CanDrop 0, price 0, MaxStack 1), unlike
every other ride summon. The winter event's snow flake gifts hand it out
often (progression/christmas_loot.go), so each one took its own bag slot
and could neither be sold to a merchant nor traded. With
SRO_UNICORN_LIKE_RUDOLPH on, the Unicorn takes the Rudolph summon
ITEM_COS_C_RUDOLPH's trade, sale, storage, drop and stack columns once at
load, before any owner reads them: merchant sale and its price, the
exchange, the warehouse and its fee, the ground drop and the stack of 50
all follow the Rudolph, and the references published to the client
carry the same values. The summoned mount itself is unchanged. Off is
native.

===========================================================================
*/
package enterworld

import (
	"fmt"
	"os"
	"strings"
)

// EnvUnicornLikeRudolph turns the Rudolph-like Unicorn summon on ("on", "1", "true").
const EnvUnicornLikeRudolph = "SRO_UNICORN_LIKE_RUDOLPH"

const (
	// unicornSummonCodename is the v1.150 Unicorn summon item.
	unicornSummonCodename = "ITEM_COS_C_UNICORN"
	// rudolphSummonCodename is the ride summon the Unicorn copies.
	rudolphSummonCodename = "ITEM_COS_C_RUDOLPH"
)

// unicornCopiedFields are the itemdata columns the Unicorn takes from the
// Rudolph (itemrefs.go): CanTrade, CanSell, CanBorrow, Price, KeepingFee,
// SellPrice and MaxStack. CanDrop (column 20) is copied through the typed
// CanDrop and CanDropOnDeath fields.
var unicornCopiedFields = []string{"canTrade", "canSell", "canBorrow", "price", "keepingFee", "sellPrice", "maxStack"}

/*
================
UnicornLikeRudolphFromEnv
================
*/
func UnicornLikeRudolphFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvUnicornLikeRudolph))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
ApplyUnicornLikeRudolph

Copies the Rudolph summon's trade, sale, storage, drop and stack columns
onto the Unicorn summon, before any owner reads them. Returns whether the
Unicorn row changed; a tree without the Unicorn changes nothing, and a
tree with the Unicorn but no Rudolph refuses.
================
*/
func (t *TextdataItems) ApplyUnicornLikeRudolph() (bool, error) {
	t.once.Do(t.load)
	if t.archive != nil {
		return false, fmt.Errorf("%s: item references are already archived", EnvUnicornLikeRudolph)
	}
	t.ownRows()
	unicorn := t.byCodename[unicornSummonCodename]
	if unicorn == nil {
		return false, nil
	}
	rudolph := t.byCodename[rudolphSummonCodename]
	if rudolph == nil {
		return false, fmt.Errorf("%s: %s has no %s row to copy", EnvUnicornLikeRudolph, unicornSummonCodename, rudolphSummonCodename)
	}
	for _, field := range unicornCopiedFields {
		value, present := rudolph.NativeFields.Lookup(field)
		if !present {
			return false, fmt.Errorf("%s: %s has no %s", EnvUnicornLikeRudolph, rudolphSummonCodename, field)
		}
		unicorn.NativeFields = unicorn.NativeFields.With(field, value)
	}
	unicorn.CanDrop, unicorn.CanDropOnDeath = rudolph.CanDrop, rudolph.CanDropOnDeath
	return true, nil
}
