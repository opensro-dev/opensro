/*
===========================================================================

tradepickup.go - picking trade goods up off the ground

Trade goods never go to the bag. The reference server's party loot selection
takes them out of the party's item share and admits them by the picker's
job: a trader only their own goods, a thief anyone's but their own, and
nobody else. The picker needs a summoned trade transport, and the goods go
into it as a type 0x11 (COS pickup) move answered for the
transport (the native ground pickup).

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// The native party loot selection's refusals; v1.150 shows the low byte as a category 1 notice.
const (
	// tradePickupErrNoCart is 0x1861, UIIT_MSG_STRGERR_DONT_HAVE_ANY_TRADECART_TO_PICK_SPECIALTY.
	tradePickupErrNoCart uint8 = 0x61
	// tradePickupErrNotBuyer is 0x1863, UIIT_MSG_STRGERR_YOU_ARENT_BUYER_OF_THIS_SPECIALTY:
	// a trader picking another's goods, or a hunter.
	tradePickupErrNotBuyer uint8 = 0x63
	// tradePickupErrNoJob is 0x1864, a player outside job mode (no v1.150 text).
	tradePickupErrNoJob uint8 = 0x64
	// tradePickupErrOwnGoods is 0x186F, UIIT_MSG_STRGERR_ROBBER_CANT_PICK_HIS_ITEM.
	tradePickupErrOwnGoods uint8 = 0x6F
	// tradePickupErrTeleporting is 0x186E, UIIT_MSG_STRGERR_CANT_PICK_ITEM_
	// WHILE_TELEPORT_WORK: a player picking goods while a teleport is
	// pending (natively the picker's teleport state is not zero).
	tradePickupErrTeleporting uint8 = 0x6E
)

// The native selection also compares a vector's length with 1000.0 (refusal 4), but builds
// that vector from fldz: it is always zero, so the test
// never refuses. The port keeps no distance limit, as the original does.

/*
================
isPickupTradeGoods

The native selection asks the trade goods test, which in v1.188 is any 3.3.8
item. INFERENCE: v1.150 also files its event food (3.3.8.0) and fortress
manuals (3.3.8.8) under 3.3.8; only 3.3.8.1 and 3.3.8.2 are trade goods
(ITEM_ETC_TRADE_*), so only those take the trade branch.
================
*/
func isPickupTradeGoods(flags uint16) bool {
	tid4 := flags >> 11
	return inventory.IsTradeGoods(flags) && (tid4 == 1 || tid4 == 2)
}

/*
================
tradePickupRefusal

The native selection's job test, by the job state: the goods'
owner is the buyer's job alias.
================
*/
func tradePickupRefusal(c *enterworld.Character, owner string) uint8 {
	own := owner != "" && owner == c.Job.Alias
	switch enterworld.DressedJob(c) {
	case domain.JobTrader:
		if !own {
			return tradePickupErrNotBuyer
		}
	case domain.JobThief:
		if own {
			return tradePickupErrOwnGoods
		}
	case domain.JobHunter:
		return tradePickupErrNotBuyer
	default:
		return tradePickupErrNoJob
	}
	return 0
}

/*
================
grantTradeGoodsPickup

The trade goods arm of the player's pickup: no pending teleport, the job
test, then the transport, then the grant into its cargo with the 0x11 receipt the client
applies to the transport's bag. The picker's own animation plays it.
================
*/
func (rt *Runtime) grantTradeGoodsPickup(g pickupGrant) OpResult {
	c, item, division := g.picker, g.item, g.division
	// The native ground pickup refuses a player's goods pickup while any teleport is pending,
	// before the job test: the Thief Den scroll's mode 2 cast leaves the
	// thief free to move, but not to load goods.
	if c.NativeTeleportMode != 0 {
		return pickupRefusal(tradePickupErrTeleporting)
	}
	if code := tradePickupRefusal(c, item.TradeOwner); code != 0 {
		return pickupRefusal(code)
	}
	cart := c.ActiveCOS
	ref, valid := rt.cosReferenceVerdict(cart)
	if cart == nil || !cart.Summoned || cart.CurrentHP == 0 || !valid || !isVehicleCOS(ref.TidWord) {
		return pickupRefusal(tradePickupErrNoCart)
	}
	// Trade Festival (tradedelivery_observer.go): whether a thief's haul
	// is a real theft, read before the update door.
	toldThief := rt.tradeDeliveryThief(c, item.TradeOwner, item.ShedBy)
	theft := toldThief && rt.tradeDeliveryTheft(division, c, item.TradeOwner, item.LostTo)
	world := rt.Worlds.Snapshot(g.worldKey, func() simulation.WorldState { return simulation.SeedWorldState(g.snapshot) })
	anim := wire.PickupAnim{Gid: enterworld.ObjectIDForCharacter(c), Heading: wire.HeadingByteFromAngle(world.Spawn.Angle)}
	result := pickupRefusal(wire.ErrCodeInvalidRequest)
	rt.deps.Update(c, "trade-goods-pickup", func() bool {
		bag, inv, ok := rt.ownedCOSContainer(c, cart.GID)
		if !ok {
			result = pickupRefusal(tradePickupErrNoCart)
			return false
		}
		count := item.StackCount
		if count == 0 {
			count = 1
		}
		fresh := toldThief && !cargoHoldsTradeGoods(inv)
		grant, fault := inv.GrantStack(inventory.Item{TradeOwner: item.TradeOwner, RecordID: item.RecordID,
			RefObjID: item.RefObjID, Codename: item.Codename, TypeFlags: item.TypeFlags, Quantity: count,
			Plus: item.Plus, VarianceBits: item.VarianceBits, Durability: item.Durability,
			MagicOptions: item.MagicOptions}, rt.maxStackFor(item.TypeFlags, item.Codename))
		if fault != nil {
			result = pickupRefusal(fault.Code)
			return false
		}
		granted, present := inv.At(grant.DestSlot)
		if !present {
			return false
		}
		if grant.GroundRemainder > 0 {
			rt.Ground.SetStackCount(division, item.Gid, grant.GroundRemainder)
		} else if _, removed := rt.Ground.Remove(division, item.Gid); !removed {
			result = pickupRefusal(wire.ErrCodeTargetGone)
			return false
		}
		bag.Rows = rowsFromInvItems(inv.Items())
		if toldThief {
			rt.TradeDeliveryObserver.StolenInDoor(division, c, fresh, theft, rt.Now().UnixMilli())
		}
		body := wire.ItemBody{TradeOwner: granted.TradeOwner, TypeFlags: granted.TypeFlags, RefObjID: granted.RefObjID,
			Quantity: granted.Quantity, Plus: granted.Plus, VarianceBits: granted.VarianceBits,
			Durability: granted.Durability, MagicOptions: granted.MagicOptions, Data: granted.Data}
		plain := wire.EncodePickupItemResult(grant.DestSlot, body)
		receipt := wire.NewWriter(len(plain) + 4).U8(1).U8(wire.MoveTypeCosPickup).U32(cart.GID).Bytes(plain[2:]).Payload()
		// The picker's burst is the bag pickup's (PickupItemGrantFrames) with
		// the transport's receipt: scoop, receipt, despawn, action release.
		public := wire.PickupBroadcastFrames(anim, item.Gid, grant.GroundRemainder)
		frames := append([]wire.Frame{public[0], {Opcode: wire.OpItemMoveResponse, Payload: receipt}}, public[1:]...)
		frames = append(frames, wire.Frame{Opcode: wire.OpActionState, Payload: wire.ReleaseActionState().Encode()})
		// The cargo grew: the bag's trade level follows (tradestars.go),
		// and its port-only progress answer under SRO_TRADE_TIERS (#3163).
		frames = append(frames, rt.tradeStarFrame(c))
		if progress, ok := rt.tradeProgressFrame(c); ok {
			frames = append(frames, progress)
		}
		result = OpResult{Frames: frames, Broadcast: public}
		return true
	})
	if len(result.Broadcast) > 0 {
		// Natively goods loaded into a vehicle make it a caravan.
		rt.registerCaravan(division, c)
		// Job honor (jobhonor.go): a thief's haul opens a new run under
		// the victim's decay. A trader's run opens only with a purchase,
		// so dropping and picking up one's own goods never resets the cap.
		// Port-only (D7, jobwar_goods.go): marked event goods open no run
		// and never spoil one.
		if enterworld.DressedJob(c) == domain.JobThief && !jobWarMarked(item.TradeOwner) {
			rt.openCargoRun(c, rt.goodsVictim(division, item.TradeOwner, item.DroppedAt), item.LostTo, item.ShedBy, item.TradeOwner, rt.Now())
		}
	}
	return result
}
