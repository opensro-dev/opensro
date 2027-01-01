/*
===========================================================================

pickup.go - picking up ground items, including the approach walk

===========================================================================
*/

package action

import (
	"math"
	"strings"
	"time"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
==================
armApproach

armApproach walks the character to the drop: the approach is a real move
on the live plane (a drop issued while walking lands underfoot too), the
pending matures at the travel time, and the client gets the latch arm plus
the movement ack toward the item.
==================
*/
func (rt *Runtime) armApproach(divisionID, worldKey, pendingKey string, character *enterworld.Character, groundItem grounditem.Item, approach grounditem.Approach, now time.Time, doors characterDoors) OpResult {
	// The reference server's use-item auto command, state 1,
	// walks to an out-of-range drop via
	// its pursuit start, which refuses
	// when the attack lock reports an open cast
	// (char+C08). The port has no persistent auto-command actor to retry
	// the walk on later ticks: armApproach is the single-shot scheduling
	// step for one 7074 interact, so refusing to arm while
	// PlayerAttackLocked (the port's char+C08 cast fold plus its char+C0C
	// standing-wall fold) is the equivalent of refusing that walk.
	if rt.PlayerAttackLocked(divisionID, character.Name) {
		rt.Pending.Clear(pendingKey)
		return OpResult{}
	}
	if untilMs := rt.walkHeldUntil(divisionID, character.Name, now.UnixMilli()); untilMs != 0 {
		return rt.holdApproach(grounditem.Pending{
			Key: pendingKey, DivisionID: divisionID, CharacterName: character.Name,
			ItemGid: groundItem.Gid, ArrivesAt: time.UnixMilli(untilMs),
		}, now)
	}
	// The approach is a real move: live plane + record goal write commit as
	// one unit (ADR-1 S5; WorldStore.mu nests under store.mu per the lock
	// table).
	var ackPayload []byte
	var constrained bool
	var movementRevision uint64
	var movementState simulation.WorldState
	// The walk's own arrival: the character's live speed (scrolls, buffs,
	// walk mode) along the committed path. A fixed run-speed estimate made a
	// faster character stand on the drop until the estimate ran out.
	arrivesAtMs := now.Add(approach.Travel).UnixMilli()
	if !doors.update(character, "pickup-approach", func() bool {
		if character.DeletePending {
			return false
		}
		state := rt.Worlds.Update(worldKey,
			func() simulation.WorldState { return simulation.SeedWorldState(character) },
			func(world *simulation.WorldState) {
				request := simulation.MovementRequest{
					Mode:     simulation.MovementAckDestinationMode,
					RegionID: groundItem.Position.RegionID,
					X:        float64(groundItem.Position.X),
					Y:        float64(groundItem.Y),
					Z:        float64(groundItem.Position.Z),
				}
				live := world.LiveSpawnAt(now.UnixMilli())
				goal := simulation.SpawnFromMovement(request, live)
				committed, walk, refusal := rt.admitGroundWalk(character.Name, live, world.LiveOwnerAt(now.UnixMilli()), goal)
				if refusal != nil || !samePlacement(committed, goal) {
					constrained = true
					return
				}
				request.Y = committed.Y
				result := simulation.ApplyMove(world, enterworld.ObjectIDForCharacter(character), request, world.MovementMode, now.UnixMilli())
				world.CommitWalk(walk.Spans, walk.Rest)
				ackPayload = result.AckPayload
				if result.Segment != nil && result.Segment.Valid() {
					arrivesAtMs = result.Segment.ArrivesAtMs
				}
			})
		if constrained {
			return false
		}
		writeBackWorld(character, state)
		movementRevision = state.GroundRevision()
		movementState = state
		return true
	}) {
		rt.Pending.Clear(pendingKey)
		if constrained {
			return pickupRefusal(wire.ErrCodeCannotBePicked)
		}
		return pickupRefusal(wire.ErrCodeInvalidRequest)
	}

	arrivesAt := time.UnixMilli(arrivesAtMs)
	rt.Pending.ArmGround(grounditem.Pending{
		Key: pendingKey, DivisionID: divisionID, CharacterName: character.Name,
		ItemGid: groundItem.Gid, ArrivesAt: arrivesAt, MovementRevision: movementRevision,
	})

	current := func() bool { return rt.Worlds.GroundPathCurrent(worldKey, movementState) }
	arm := wire.PickupApproachArmFrame()
	arm.Current = current
	return OpResult{
		Pending: &PendingPickup{ItemGid: groundItem.Gid, Eta: arrivesAt.Sub(now)},
		Frames: []wire.Frame{
			arm,
			{Opcode: simulation.OpMovementAck, Payload: ackPayload, Current: current},
		},
	}
}

/*
================
holdApproach

A held player's pickup of an item out of reach (playerhold.go). The reference
server keeps the command: its pursuit asks for the walk every 100 ms and the
move command drops each request, so the walk starts once the player is free.
The pending matures when the hold may have ended and arms the walk then.

It has no walk yet, so it carries a revision of its own: the player's last
walk may be this pickup's by number only, and one who never walked has none.
================
*/
func (rt *Runtime) holdApproach(pending grounditem.Pending, now time.Time) OpResult {
	pending.MovementRevision = heldApproachBit | rt.heldApproaches.Add(1)
	rt.Pending.ArmGround(pending)
	return OpResult{
		Pending: &PendingPickup{ItemGid: pending.ItemGid, Eta: pending.ArrivesAt.Sub(now)},
		Frames:  []wire.Frame{wire.PickupApproachArmFrame()},
	}
}

/*
================
retirePickupApproach

A knockdown, a knockback, or a status that stops the player's actions ends its
object command, a pickup on its way included (the reference server's hit outcome stops the target's actions). The
action tick drops the pending and releases the client's command count.
================
*/
func (rt *Runtime) retirePickupApproach(division, name string) {
	if pending, armed := rt.Pending.Peek(grounditem.PendingKey(division, name)); armed {
		rt.RetireGroundApproach(division, name, pending.MovementRevision)
	}
}

/*
==================
grantPickup

grantPickup executes the pickup: gold credits the balance, items merge or
occupy a bag slot with the over-cap remainder left on the ground, and trade
goods go to the transport. The despawn rides the SAME burst as the scoop
(bug B, verified native).
==================
*/
func (rt *Runtime) grantPickup(
	divisionID, worldKey string,
	character, characterSnapshot *enterworld.Character,
	groundItem grounditem.Item,
	doors characterDoors,
) OpResult {
	// The pickup's own item command meets the inbound filter.
	if rt.itemCommandsHeld(divisionID, character.Name) {
		return pickupRefusal(wire.ErrCodeItemCommandHeld)
	}
	// Port-only (forge.go, issue #1980): a bound forged drop belongs to
	// the character that forged it, for good - the native owner
	// reservation expires, this one does not. Anyone else's pickup,
	// by hand or by the trade-goods door, is the locked-by-other answer.
	if groundItem.ForgeBound && !strings.EqualFold(groundItem.DroppedBy, character.Name) {
		return pickupRefusal(wire.ErrCodeLockedByOther)
	}
	if groundItem.ArenaPowerup != 0 {
		return rt.pickupSookPowerup(divisionID, worldKey, character, groundItem)
	}
	// Natively trade goods leave the party's item share for the picker's
	// transport (tradepickup.go). Trade goods keep their own immediate
	// door on both lanes (grantTradeGoodsPickup predates the batch).
	if isPickupTradeGoods(groundItem.TypeFlags) {
		return rt.grantTradeGoodsPickup(pickupGrant{division: divisionID, worldKey: worldKey, picker: character,
			recipient: character, snapshot: characterSnapshot, item: groundItem})
	}
	recipient := rt.partyPickupRecipient(divisionID, character, groundItem, rt.Now().UnixMilli())
	// The reference server's player pickup refuses with code 2 when the
	// recipient its party share chose (the picker, or another member) is
	// held busy by a Battle Arena flag action: the item stays.
	if rt.battleArenaFlagBusy(divisionID, recipient) {
		return pickupRefusal(wire.ErrCodeInvalidRequest)
	}
	return rt.grantPickupTo(pickupGrant{division: divisionID, worldKey: worldKey, picker: character,
		recipient: recipient, snapshot: characterSnapshot, item: groundItem}, doors)
}

/*
================
groundItemPickable

Whether a ground row may be picked up at all: the item's authored
pickup permission (itemdata canPick) clear refuses with
ErrCodeCannotBePicked. An absent permission passes, so a degraded
reference load never invents a refusal (#4490, U6-10).

Port-only, not native: the Magic Pop ticket is authored canPick 0, but
SRO_UNIQUE_POP_TICKET puts one on the ground at every unique kill, and
the gate would strand it there for players and pets alike. While that
flag runs, a ticket on the ground (the unique's, a GM's or a player's own
drop) is pickable like any item. Off, the native refusal stands.
================
*/
func (rt *Runtime) groundItemPickable(item grounditem.Item) bool {
	if rt.UniqueRules.PopTicket && pickupExempt(item.Codename) {
		return true
	}
	refs := rt.deps.ItemReferences()
	if refs == nil {
		return true
	}
	ref, ok := refs.ItemRefByCodename(item.Codename)
	if !ok || ref == nil {
		return true
	}
	pick, ok := ref.NativeFields.Lookup("canPick")
	return !ok || int64(pick) != 0
}

/*
================
pickupExempt

The codenames groundItemPickable admits whatever their canPick says
while SRO_UNIQUE_POP_TICKET runs.
================
*/
func pickupExempt(codename string) bool {
	return strings.EqualFold(codename, gacha.CardCodename)
}

/*
==================
pickupGrant

One pickup the party rotation has already resolved (it advances once per
pickup, so the caller asks it once): the picker, the chosen recipient,
the picker's snapshot and the heap. actor names the object that plays the
pickup animation when it is not the picker (a pet's pickup).
==================
*/
type pickupGrant struct {
	division, worldKey string
	picker, recipient  *enterworld.Character
	snapshot           *enterworld.Character
	item               grounditem.Item
	actor              *wire.PickupAnim
}

/*
==================
grantPickupTo

grantPickup's grant for a recipient the rotation already chose.
==================
*/
func (rt *Runtime) grantPickupTo(g pickupGrant, doors characterDoors) (result OpResult) {
	divisionID, worldKey, groundItem, characterSnapshot := g.division, g.worldKey, g.item, g.snapshot
	picker, character := g.picker, g.recipient
	// Port-only (forge.go, issue #1980): the party rotation may choose
	// the recipient, but a bound forged drop may only ever land with
	// the character that forged it.
	if groundItem.ForgeBound && !strings.EqualFold(groundItem.DroppedBy, character.Name) {
		return pickupRefusal(wire.ErrCodeLockedByOther)
	}
	if !rt.groundItemPickable(groundItem) {
		return pickupRefusal(wire.ErrCodeCannotBePicked)
	}
	if rt.QuestGatheringPickupRefused != nil && rt.QuestGatheringPickupRefused(character, groundItem.Codename) {
		return pickupRefusal(wire.ErrCodeQuestGoalHeld)
	}
	defer func() {
		result = rt.routeSharedPickup(result, g)
		// A granted pickup publishes its scoop; only then does the party learn of it.
		if len(result.Broadcast) > 0 {
			result.Recipients = append(result.Recipients, rt.partyLootNotice(divisionID, picker, character, groundItem)...)
		}
	}()
	snapshot := rt.Worlds.Snapshot(worldKey, func() simulation.WorldState {
		return simulation.SeedWorldState(characterSnapshot)
	})
	anim := wire.PickupAnim{
		Gid:     enterworld.ObjectIDForCharacter(picker),
		Heading: wire.HeadingByteFromAngle(snapshot.Spawn.Angle),
	}
	if g.actor != nil {
		anim = *g.actor
	}

	if groundItem.IsGold() {
		// TWO-PLANE COMMIT (ADR-1 S6): heap despawn + balance credit in one
		// unit. The Remove cannot miss in practice (the division lock covers
		// the Get in HandleTargetInteract through to here and the TTL sweep
		// owns the maintenance barrier), but the refusal arm stays defensive; its
		// commit is a no-op by content.
		// The rotation chose character; its party may split the heap.
		shares := rt.pickupGoldShares(divisionID, character, groundItem, rt.Now().UnixMilli())
		split := shares != nil
		if !split {
			shares = []goldShare{{character, groundItem.GoldAmount}}
		}
		credited := make([]*enterworld.Character, len(shares))
		for i, s := range shares {
			credited[i] = s.character
		}
		removed := false
		balances := make([]uint64, len(shares))
		doors.updateMany(credited, "pickup-gold", func() bool {
			for _, s := range shares {
				// The durable character stores signed-64 gold. Refuse before removing
				// the heap rather than publishing a balance that persistence clamps.
				if s.character.DeletePending || goldOf(s.character) > uint64(math.MaxInt64)-uint64(s.amount) {
					return false
				}
			}
			if _, removed = rt.Ground.Remove(divisionID, groundItem.Gid); !removed {
				return false
			}
			for i, s := range shares {
				balances[i] = inventory.PickupGold(goldOf(s.character), s.amount)
				setGold(s.character, balances[i])
			}
			return true
		})
		if !removed {
			return pickupRefusal(wire.ErrCodeTargetGone)
		}
		result := OpResult{Broadcast: wire.PickupBroadcastFrames(anim, groundItem.Gid, 0)}
		for i, s := range shares {
			if s.character == character {
				result.Frames = wire.PickupGoldGrantFrames(anim, groundItem.GoldAmount, balances[i], groundItem.Gid, split)
				continue
			}
			// Each other share: AddGold(share, reason 0x17, send 1, notify 1).
			result.Recipients = append(result.Recipients, RecipientFrames{CharacterID: s.character.ID, Frames: []wire.Frame{{
				Opcode:  wire.OpPointsUpdate,
				Payload: wire.GoldRefresh{Balance: balances[i], Notify: true}.Encode(),
			}}})
		}
		return result
	}

	groundItem.Summon.RefreshRentalTimes(rt.Now().Unix())
	stackCap := rt.maxStackFor(groundItem.TypeFlags, groundItem.Codename)
	stack := groundStack(groundItem)

	// TWO-PLANE COMMIT (ADR-1 S7): ground despawn (or over-cap remainder
	// write-back) + bag grant in one unit. The Remove cannot miss under the
	// division lock; the refusal arm stays defensive.
	removed := true
	var grant inventory.PickupGrant
	var grantedItem inventory.Item
	var questFrames []wire.Frame
	result = pickupRefusal(wire.ErrCodeInvalidRequest)
	if !doors.update(character, "pickup-item", func() bool {
		if character.DeletePending {
			return false
		}
		inv := bagOf(character)
		var fault *inventory.Fault
		grant, fault = inv.GrantStack(rt.pickupItem(groundItem, stack), stackCap)
		if fault != nil {
			if fault.Code == wire.ErrCodeStorageFull {
				// B-11: a full-bag refusal is honest only with the bag
				// state in the log; a repeat then separates "genuinely
				// full" from a client that lost earlier grant answers.
				// Info, not a warning (#2441): the player's own full
				// bag is a normal outcome, not a server fault.
				log.WithField("character", character.Name).
					WithField("occupied", inv.Len()).
					WithField("capacity", inv.BagEnd()).
					Info("pickup: ground item refused, bag full")
			}
			result = pickupRefusal(fault.Code)
			return false
		}
		var destinationPresent bool
		grantedItem, destinationPresent = inv.At(grant.DestSlot)
		if !destinationPresent {
			return false
		}
		if grant.GroundRemainder > 0 {
			// Over-cap pickup leaves the REMAINDER on the ground: the heap
			// keeps its gid and its rendered entity, so the despawn is
			// withheld.
			rt.Ground.SetStackCount(divisionID, groundItem.Gid, grant.GroundRemainder)
		} else if _, ok := rt.Ground.Remove(divisionID, groundItem.Gid); !ok {
			removed = false
			return false
		}
		character.MissionInventory = rowsFromInvItems(inv.Items())
		rt.issueGroundGacha(character, groundItem)
		questFrames = rt.updateQuestInventory(character)
		return true
	}) {
		if !removed {
			return pickupRefusal(wire.ErrCodeTargetGone)
		}
		return result
	}

	body := grantedItem.Body()
	// #2885: the grant leads with the granted item's reference rows, as
	// the shared-recipient and COS receipts already do (#1612). The
	// browser has no item table, so a grant naming a reference this
	// client never received - its spawn delta went to another audience,
	// or the drop predates its scope - throws "Unknown inventory
	// reference" on receipt and ends the session. The rows are small
	// and the client re-admits a reference it already holds.
	frames := append(
		rt.itemReferenceFrames([]inventory.Item{grantedItem}),
		wire.PickupItemGrantFrames(anim, grant.DestSlot, body, groundItem.Gid, grant.GroundRemainder, questFrames)...,
	)
	return OpResult{
		Frames:    frames,
		Broadcast: wire.PickupBroadcastFrames(anim, groundItem.Gid, grant.GroundRemainder),
	}
}

/*
================
updateQuestInventory
================
*/
func (rt *Runtime) updateQuestInventory(character *enterworld.Character) []wire.Frame {
	if rt.UpdateQuestInventory == nil {
		return nil
	}
	frames, _ := rt.UpdateQuestInventory(character)
	return frames
}

/*
================
groundStack

How many a ground item holds: its stack count, or one for a single item.
================
*/
func groundStack(g grounditem.Item) uint16 {
	if g.StackCount == 0 {
		return 1
	}
	return g.StackCount
}

/*
================
groundInventoryItem

The bag item a pickup grants for quantity of a ground item. The drop
notice links this same form, so its tooltip shows what the bag will hold.
================
*/
func groundInventoryItem(g grounditem.Item, quantity uint16) inventory.Item {
	return inventory.Item{
		RecordID:      g.RecordID,
		TradeOwner:    g.TradeOwner,
		RefObjID:      g.RefObjID,
		Codename:      g.Codename,
		TypeFlags:     g.TypeFlags,
		Plus:          g.Plus,
		VarianceBits:  g.VarianceBits,
		Durability:    g.Durability,
		Quantity:      quantity,
		MagicOptions:  g.MagicOptions,
		Sockets:       g.Sockets,
		Data:          g.Data,
		Summon:        domain.CloneCOS(g.Summon),
		LinkedStorage: domain.CloneCOSContainer(g.LinkedStorage),
		ForgeBound:    g.ForgeBound,
		EarnedBought:  g.EarnedBought,
	}
}

/*
================
pickupItem

Bind an earned ticket at receipt, after party rotation. The pet and
player bags share this conversion, including a party member's pet.
================
*/
func (rt *Runtime) pickupItem(g grounditem.Item, quantity uint16) inventory.Item {
	item := groundInventoryItem(g, quantity)
	item.CharacterBound = rt.GachaEarnSources && pickupExempt(item.Codename)
	return item
}
