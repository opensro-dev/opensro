/*
===========================================================================

cosground.go - pet inventory pickup and drop transactions

The pet's live position and persisted container own every grant the party
leaves with the owner; a pickup the party's item share hands to another
member, or gold it splits, is granted as a player pickup (sharePetPickup).
Both manual inventory operations and native automatic pickup commands
enter this owner.

===========================================================================
*/
package action

import (
	"math"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const cosPickupApproachTimeoutMs = 9000

/*
================
cosGroundAttempt
================
*/
type cosGroundAttempt struct {
	now           time.Time
	allowApproach bool
	command       bool
	// doors picks the caller's lane: the item-move and COS-command
	// handlers answer at once, the pet tick joins the batch.
	doors characterDoors
}

/*
================
applyCosGround

Caller holds the division action lock. Replacing an approach retires its
command acknowledgement before the next request acquires the pending slot.
================
*/
func (rt *Runtime) applyCosGround(division string, c *enterworld.Character, q wire.ItemMoveRequest) OpResult {
	rt.petMu.Lock()
	session := rt.petSessions[petOwnerKey{division: division, name: strings.ToLower(c.Name), gid: q.CosGID}]
	rt.petMu.Unlock()
	var retired []wire.Frame
	if session != nil && session.character == c && session.pickup != nil {
		result := finishPendingCosPickup(session, failureResult(wire.ErrCodeInvalidRequest))
		retired = result.Frames
	}
	result := rt.applyCosGroundAt(division, c, q, cosGroundAttempt{now: rt.Now(), allowApproach: true, doors: rt.handlerDoors()})
	result.Frames = append(retired, result.Frames...)
	return result
}

/*
================
applyCosGroundAt

A follower's live plane is mandatory; the player's pose is never substituted
for a moving pet's position. Revalidate reservation and capacity at arrival.
================
*/
func (rt *Runtime) applyCosGroundAt(division string, c *enterworld.Character, q wire.ItemMoveRequest, attempt cosGroundAttempt) OpResult {
	now, allowApproach := attempt.now, attempt.allowApproach
	rt.petMu.Lock()
	session := rt.petSessions[petOwnerKey{division: division, name: strings.ToLower(c.Name), gid: q.CosGID}]
	rt.petMu.Unlock()
	if session == nil || session.character != c || session.mover.AnyFollower() == nil || session.mover.AnyFollower().GID() != q.CosGID {
		return failureResult(wire.ErrCodeInvalidRequest)
	}

	if allowApproach {
		session.pickup = nil
		session.pickupCommand = false
	}
	if item, found := rt.characterGround(division, c, q.GroundGID); found && item.ArenaPowerup != 0 {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	at := session.mover.AnyFollower().Position(now.UnixMilli())
	var sharedOwner uint32
	if item, ok := rt.characterGround(division, c, q.GroundGID); ok && item.OwnerJID != 0 && rt.CanPickupOwnedDrop != nil && rt.CanPickupOwnedDrop(division, c.Name, item.OwnerJID) {
		sharedOwner = item.OwnerJID
	}
	// The reference server's COS pickup refuses 0x189C at the grant while
	// the pet's owner is held busy by a Battle Arena flag action: the item
	// stays and the client's pet retries after its backoff. It asks once
	// the item and its share recipient are found; the port asks once the
	// item is found, ahead of the share (INFERENCE: the share's own
	// refusals are the rarer case for a busy owner's pet).
	if q.MovementType == wire.MoveTypeCosPickup && rt.battleArenaFlagBusy(division, c) {
		if _, found := rt.characterGround(division, c, q.GroundGID); found {
			return failureResult(cosPickupRetryBackoff)
		}
	}
	if shared, handled := rt.sharePetPickup(division, c, q, petPickupAt{at: at, sharedOwner: sharedOwner, now: now, command: attempt.command, doors: attempt.doors}); handled {
		return shared
	}
	result := failureResult(wire.ErrCodeInvalidRequest)
	var picked grounditem.Item
	// The refusal gates below answer one generic byte; which gate fired
	// is logged once per refusal (the B-11 rule the player bag already
	// follows), so a repeat report names the cause instead of the byte.
	refusalCause := ""
	attempt.doors.update(c, "cos-ground-item", func() bool {
		bag, inv, valid := rt.ownedCOSContainer(c, q.CosGID)
		if !valid || c.CompanionByGID(q.CosGID).Mounted || enterworld.CurrentHP(c) == 0 {
			refusalCause = "container-unavailable"
			return false
		}
		if q.MovementType == wire.MoveTypeCosDrop {
			// Port-only (forge.go, issue #1980): a bound forged item
			// never leaves for the ground, from a pet's bag either; nor
			// does a character-bound copy (port-only, custom, wave 1).
			if row, present := inv.At(q.SourceSlot); present && (row.ForgeBound || row.CharacterBound) {
				refusalCause = "forge-bound"
				return false
			}
			dropped, fault := inv.Drop(q.SourceSlot)
			if fault != nil {
				return false
			}
			added := rt.addCharacterGround(division, c, PlanItemDrop(dropped, dropped.Quantity, at, c.Name, now))
			if added.Gid == 0 {
				return false
			}
			bag.Rows = rowsFromInvItems(inv.Items())
			public := append(rt.groundReferences([]grounditem.Item{added}), wire.DropBroadcastFrames(added.SpawnRow(true))...)
			result = OpResult{Frames: append([]wire.Frame{{Opcode: wire.OpItemMoveResponse, Payload: wire.NewWriter(7).U8(1).U8(wire.MoveTypeCosDrop).U32(q.CosGID).U8(q.SourceSlot).Payload()}}, public...), Broadcast: public}
			return true
		}
		item, found := rt.characterGround(division, c, q.GroundGID)
		if !found {
			refusalCause = "not-found"
			return false
		}
		if item.OwnerJID != 0 && item.OwnerJID != enterworld.ObjectIDForCharacter(c) && item.OwnerJID != sharedOwner {
			refusalCause = "reserved"
			return false
		}
		// Port-only (forge.go, issue #1980): a pet may fetch a bound
		// forged drop only for the character that forged it.
		if item.ForgeBound && !strings.EqualFold(item.DroppedBy, c.Name) {
			refusalCause = "forge-bound"
			return false
		}
		// A trade good enters only a trade transport's cargo (#6276):
		// the v1.150 client refuses one into any other COS bag
		// (cosSpecialtyMoveRefused, 550300/830410) and the player's own
		// pickup sends goods to the transport alone, by the job rules
		// (tradepickup.go). 0xB1 retires the client's auto-pickup
		// target (77DD10), so the pet stops proposing the drop.
		if isPickupTradeGoods(item.TypeFlags) {
			rt.logCosRefusal(c, q, wire.ErrCodeCannotEnterCosBag, "trade-goods")
			result = failureResult(wire.ErrCodeCannotEnterCosBag)
			return false
		}
		item.Summon.RefreshRentalTimes(now.Unix())
		from := grounditem.Point{RegionID: at.RegionID, X: float32(at.X), Z: float32(at.Z)}
		distance := grounditem.Distance2D(from, item.Position)
		if !grounditem.SameWorld(from, item.Position) || math.IsNaN(distance) {
			refusalCause = "off-plane"
			return false
		}
		if distance > grounditem.ExecuteRange {
			if allowApproach {
				copy := q
				session.pickup = &copy
				session.pickupCommand = attempt.command
				// Entering PICKITEM is a state change.
				resetPetStuck(session)
				session.pickupDeadline = now.UnixMilli() + cosPickupApproachTimeoutMs
				result = OpResult{}
			}
			return false
		}
		if !item.IsGold() && !rt.groundItemPickable(item) {
			result = failureResult(wire.ErrCodeCannotBePicked)
			return false
		}
		anim := wire.PickupAnim{Gid: q.CosGID, Heading: wire.HeadingByteFromAngle(at.Angle)}
		var receipt []byte
		var gold *wire.Frame
		var remainder uint16
		if item.IsGold() {
			if goldOf(c) > uint64(math.MaxInt64)-uint64(item.GoldAmount) {
				return false
			}
			if _, ok := rt.Ground.Remove(division, item.Gid); !ok {
				return false
			}
			setGold(c, goldOf(c)+uint64(item.GoldAmount))
			receipt = wire.NewWriter(11).U8(1).U8(wire.MoveTypeCosPickup).U32(q.CosGID).U8(wire.PickupGoldSlot).U32(item.GoldAmount).Payload()
			gold = &wire.Frame{Opcode: wire.OpPointsUpdate, Payload: (wire.GoldRefresh{Balance: goldOf(c), Notify: true}).Encode()}
		} else {
			count := item.StackCount
			if count == 0 {
				count = 1
			}
			grant, fault := inv.GrantStack(inventory.Item{TradeOwner: item.TradeOwner, RecordID: item.RecordID, RefObjID: item.RefObjID, Codename: item.Codename, TypeFlags: item.TypeFlags, Quantity: count, Plus: item.Plus, VarianceBits: item.VarianceBits, Durability: item.Durability, MagicOptions: item.MagicOptions, Data: item.Data, Summon: domain.CloneCOS(item.Summon), LinkedStorage: domain.CloneCOSContainer(item.LinkedStorage), ForgeBound: item.ForgeBound, EarnedBought: item.EarnedBought}, rt.maxStackFor(item.TypeFlags, item.Codename))
			if fault != nil {
				code := fault.Code
				if code == wire.ErrCodeStorageFull {
					// The full bag here is the COS container: the
					// reference server's 0xB4 class (cospickup.go) is
					// what retires the client's auto-pickup target.
					// The player-bag byte (0x07) leaves it retrying
					// the drop until the ownership window lapses.
					code = cosPickupBagFull
				}
				rt.logCosRefusal(c, q, code, "grant-fault/"+fault.Reason)
				result = failureResult(code)
				return false
			}
			candidate := *c.CompanionByGID(q.CosGID)
			candidate.Container = &domain.COSContainer{Capacity: bag.Capacity, Rows: rowsFromInvItems(inv.Items())}
			refs := rt.deps.ItemReferences().(enterworld.CharacterRefSource)
			ref, ok := refs.CharacterRefByCodename(candidate.Codename)
			if !ok {
				refusalCause = "grant-build"
				return false
			}
			if _, err := enterworld.BuildCOSRecord(&candidate, ref, rt.deps.ItemReferences()); err != nil {
				refusalCause = "grant-build"
				return false
			}
			granted, ok := inv.At(grant.DestSlot)
			if !ok {
				refusalCause = "grant-build"
				return false
			}
			body := wire.ItemBody{TradeOwner: granted.TradeOwner, TypeFlags: granted.TypeFlags, RefObjID: granted.RefObjID, Quantity: granted.Quantity, Plus: granted.Plus, VarianceBits: granted.VarianceBits, Durability: granted.Durability, MagicOptions: granted.MagicOptions, Data: granted.Data, Summon: domain.CloneCOS(granted.Summon)}
			plain := wire.EncodePickupItemResult(grant.DestSlot, body)
			receipt = wire.NewWriter(len(plain) + 4).U8(1).U8(wire.MoveTypeCosPickup).U32(q.CosGID).Bytes(plain[2:]).Payload()
			remainder = grant.GroundRemainder
			if remainder > 0 {
				rt.Ground.SetStackCount(division, item.Gid, remainder)
			} else if _, ok := rt.Ground.Remove(division, item.Gid); !ok {
				return false
			}
			bag.Rows = candidate.Container.Rows
			picked = item
		}
		public := wire.PickupBroadcastFrames(anim, item.Gid, remainder)
		frames := []wire.Frame{{Opcode: wire.OpItemMoveResponse, Payload: receipt}}
		if gold != nil {
			frames = append(frames, *gold)
		}
		result = OpResult{Frames: append(frames, public...), Broadcast: public}
		return true
	})
	if refusalCause != "" {
		rt.logCosRefusal(c, q, wire.ErrCodeInvalidRequest, refusalCause)
	}
	if q.MovementType == wire.MoveTypeCosPickup && len(result.Broadcast) > 0 && picked.RefObjID != 0 && !picked.IsGold() {
		result.Recipients = append(result.Recipients, rt.partyLootNotice(division, c, c, picked)...)
	}
	return result
}

/*
================
petPickupAt

Where and when the pet stands for its pickup, and the reserved owner the
party lets it take from (0 when none).
================
*/
type petPickupAt struct {
	at          simulation.Spawn
	sharedOwner uint32
	now         time.Time
	command     bool
	doors       characterDoors
}

/*
================
sharePetPickup

A pet's pickup runs the party's item share as the owner's own pickup does:
The reference server's ground pickup serves move type 0x11 as it serves 6
(its item-move handler table holds the same player ground pickup for
both), and its party loot selection picks the recipient by the party's
rotation. It rotates while it selects, before the grant, so a refused
grant still spends the turn (#3423). Non-alchemy quest items (the reference server's pet pickup
recipient selection) also route to
the owner's player bag (0x1C -> the player's ground-pickup grant) and update
quest inventory rather than entering the pet container. When the rotation
names another member, the drop is a personal quest item, or the heap is
gold the party splits, the grant is the player pickup's (the recipient's
inventory, the gold shares), played by the pet. Otherwise the pet keeps
its own pickup into its bag, which the v1.150 client defines: its pickup
result table (client 77DD10) reports a full pet bag (B4). Trade goods never
share (the party loot selection's first branch). The rotation is asked once, here, after the
pet path's own admissions: a live, unmounted pet with its container, a live
owner, and a drop the owner may take (its own, unreserved, or reserved to a
member the party shares with).
================
*/
func (rt *Runtime) sharePetPickup(division string, c *enterworld.Character, q wire.ItemMoveRequest, p petPickupAt) (OpResult, bool) {
	at, now := p.at, p.now
	if q.MovementType != wire.MoveTypeCosPickup {
		return OpResult{}, false
	}
	// Trade goods never share; the pet path below refuses them (#6276).
	item, found := rt.characterGround(division, c, q.GroundGID)
	if !found || item.TradeOwner != "" || isPickupTradeGoods(item.TypeFlags) {
		return OpResult{}, false
	}
	// Port-only (forge.go, issue #1980): a bound forged drop never takes
	// the shared path - no rotation may hand it to another member. The
	// owner's own pet path below applies the bound rule.
	if item.ForgeBound {
		return OpResult{}, false
	}
	if item.OwnerJID != 0 && item.OwnerJID != enterworld.ObjectIDForCharacter(c) && item.OwnerJID != p.sharedOwner {
		return OpResult{}, false
	}
	admitted := false
	rt.deps.Read(division, func() {
		_, _, valid := rt.ownedCOSContainer(c, q.CosGID)
		admitted = valid && !c.CompanionByGID(q.CosGID).Mounted && enterworld.CurrentHP(c) != 0
	})
	if !admitted {
		return OpResult{}, false
	}
	from := grounditem.Point{RegionID: at.RegionID, X: float32(at.X), Z: float32(at.Z)}
	distance := grounditem.Distance2D(from, item.Position)
	if !grounditem.SameWorld(from, item.Position) || math.IsNaN(distance) || distance > grounditem.ExecuteRange {
		return OpResult{}, false
	}
	recipient := c
	if !item.IsGold() {
		recipient = rt.partyPickupRecipient(division, c, item, now.UnixMilli())
	}
	split := item.IsGold() && rt.partyGoldShares(division, recipient, item.GoldAmount, now.UnixMilli()) != nil
	if recipient == c && !split && !isPersonalQuestPickupItem(item) {
		return OpResult{}, false
	}
	actor := wire.PickupAnim{Gid: q.CosGID, Heading: wire.HeadingByteFromAngle(at.Angle)}
	if p.command && recipient != c {
		hasFreeSlot := false
		rt.deps.Read(division, func() {
			_, hasFreeSlot = bagOf(recipient).FirstFreeBagSlot()
		})
		if !hasFreeSlot {
			// The reference server's pet pickup recipient selection probes
			// the first empty slot (0x0D) of the rotated party recipient's bag
			// and spills to that recipient's pickup pet
			// whenever no empty slot exists (al == 0xFF), without attempting a
			// partial-stack merge in the recipient's player bag.
			return rt.grantPeerCosPickup(division, c, recipient, item, actor, p), true
		}
	}
	result := rt.grantPickupTo(pickupGrant{division: division, worldKey: simulation.WorldKey(division, c.Name), picker: c,
		recipient: recipient, snapshot: rt.characterSnapshot(division, c), item: item, actor: &actor}, p.doors)
	result.Frames = withoutActionState(result.Frames)
	if isPickupFault(result, wire.ErrCodeStorageFull) {
		if !p.command {
			if recipient != c {
				// The reference server's ground pickup on 0x706D routes
				// 0xB06D [2, 0x07] to the full recipient and 0xB06D [2, 0xDA] to
				// the picker (without player OpActionState on move type 0x11).
				// No fallback to the picker's pet or the next member: when
				// the grant for another member fails bag-full, the reference
				// server's ground pickup tells that member 0x1807 and answers
				// the picker 0x18DA (#3423). Only the pet-command path
				// spills, below.
				return OpResult{
					Frames:     []wire.Frame{{Opcode: wire.OpItemMoveResponse, Payload: []byte{2, wire.ErrCodePartyInventoryFull}}},
					Recipients: []RecipientFrames{{CharacterID: recipient.ID, Frames: result.Frames}},
				}, true
			}
			return result, true
		}
		if recipient != c {
			return rt.grantPeerCosPickup(division, c, recipient, item, actor, p), true
		}
		// Natively, when the owner's player bag is full on a personal
		// quest drop, an item-share party emits 0x189C (3 s retry
		// backoff); solo or non-item-share emits 0x18B5 (owner bag full).
		if rt.inSharedLootParty(division, c) {
			return failureResult(cosPickupRetryBackoff), true
		}
		return failureResult(cosPickupOwnerBagFull), true
	}
	return result, true
}

/*
================
withoutActionState

A pet pickup executes on the companion actor, never the player's
auto-command actor, so it never releases the player's 0xB2CD latch.
================
*/
func withoutActionState(frames []wire.Frame) []wire.Frame {
	out := make([]wire.Frame, 0, len(frames))
	for _, frame := range frames {
		if frame.Opcode != wire.OpActionState {
			out = append(out, frame)
		}
	}
	return out
}

/*
================
findPickupPetGID

The reference server's pickup-pet lookup: returns the GID of the character's
live, unmounted summoned pickup pet (band 4, vtable +0x43C == 1), or 0.
Must run inside the character authority door.
================
*/
func (rt *Runtime) findPickupPetGID(c *enterworld.Character) uint32 {
	if c == nil || c.DeletePending || enterworld.CurrentHP(c) == 0 {
		return 0
	}
	for _, pet := range c.Companions() {
		if pet == nil || !pet.Summoned || pet.Mounted || pet.CurrentHP == 0 || pet.GID == 0 {
			continue
		}
		ref, valid := rt.cosReferenceVerdict(pet)
		if !valid || ref.TidWord>>11 != 4 {
			continue
		}
		if _, _, ok := rt.ownedCOSContainer(c, pet.GID); ok {
			return pet.GID
		}
	}
	return 0
}

/*
================
grantPeerCosPickup

The reference server's pet pickup recipient selection and pet ground pickup:
when the rotated party member's player bag is full,
redirect the pickup to that member's summoned pickup pet. The v1.188
recipient selection probes the recipient's first free bag slot; when
there is none it looks the recipient's pickup pet up on their COS list
and returns 0x1807 when there is no pet, which the executor's answer
tail remaps to 0x18B4 - the bag-full class - for the picker's owner
(addresses in the #2378 evidence note). If the member's pickup pet
bag is also full (0x1807 -> 0x18B4), send 0xB4 for the member's pet
to the member and 0x9C for the picker pet to the picker's owner: that
spill can still land later, so it keeps the 3 s retry.
================
*/
func (rt *Runtime) grantPeerCosPickup(division string, picker, recipient *enterworld.Character, item grounditem.Item, anim wire.PickupAnim, p petPickupAt) OpResult {
	now := p.now
	result := failureResult(cosPickupRetryBackoff)
	var picked grounditem.Item
	var peerPetGID uint32
	var peerBagFull bool
	var peerPetMissing bool
	p.doors.update(recipient, "cos-ground-item", func() bool {
		peerPetGID = rt.findPickupPetGID(recipient)
		if peerPetGID == 0 {
			peerPetMissing = true
			return false
		}
		bag, inv, valid := rt.ownedCOSContainer(recipient, peerPetGID)
		if !valid {
			peerPetMissing = true
			return false
		}
		current, found := rt.characterGround(division, picker, item.Gid)
		if !found {
			result = failureResult(wire.ErrCodeTargetGone)
			return false
		}
		if current.TradeOwner != "" || current.OwnerJID != 0 && current.OwnerJID != enterworld.ObjectIDForCharacter(picker) && current.OwnerJID != p.sharedOwner {
			return false
		}
		current.Summon.RefreshRentalTimes(now.Unix())
		count := current.StackCount
		if count == 0 {
			count = 1
		}
		grant, fault := inv.GrantStack(inventory.Item{
			TradeOwner: current.TradeOwner, RecordID: current.RecordID, RefObjID: current.RefObjID,
			Codename: current.Codename, TypeFlags: current.TypeFlags, Quantity: count, Plus: current.Plus,
			VarianceBits: current.VarianceBits, Durability: current.Durability, MagicOptions: current.MagicOptions,
			Data: current.Data, Summon: domain.CloneCOS(current.Summon),
			LinkedStorage: domain.CloneCOSContainer(current.LinkedStorage),
			ForgeBound:    current.ForgeBound, EarnedBought: current.EarnedBought,
		}, rt.maxStackFor(current.TypeFlags, current.Codename))
		if fault != nil {
			peerBagFull = fault.Code == wire.ErrCodeStorageFull
			return false
		}
		candidate := *recipient.CompanionByGID(peerPetGID)
		candidate.Container = &domain.COSContainer{Capacity: bag.Capacity, Rows: rowsFromInvItems(inv.Items())}
		refs := rt.deps.ItemReferences().(enterworld.CharacterRefSource)
		ref, ok := refs.CharacterRefByCodename(candidate.Codename)
		if !ok {
			return false
		}
		if _, err := enterworld.BuildCOSRecord(&candidate, ref, rt.deps.ItemReferences()); err != nil {
			return false
		}
		granted, ok := inv.At(grant.DestSlot)
		if !ok {
			return false
		}
		body := wire.ItemBody{
			TradeOwner: granted.TradeOwner, TypeFlags: granted.TypeFlags, RefObjID: granted.RefObjID,
			Quantity: granted.Quantity, Plus: granted.Plus, VarianceBits: granted.VarianceBits,
			Durability: granted.Durability, MagicOptions: granted.MagicOptions,
			Data: granted.Data, Summon: domain.CloneCOS(granted.Summon),
		}
		plain := wire.EncodePickupItemResult(grant.DestSlot, body)
		receipt := wire.NewWriter(len(plain) + 4).U8(1).U8(wire.MoveTypeCosPickup).U32(peerPetGID).Bytes(plain[2:]).Payload()
		remainder := grant.GroundRemainder
		if remainder > 0 {
			rt.Ground.SetStackCount(division, current.Gid, remainder)
		} else if _, ok := rt.Ground.Remove(division, current.Gid); !ok {
			return false
		}
		bag.Rows = candidate.Container.Rows
		picked = current
		public := wire.PickupBroadcastFrames(anim, current.Gid, remainder)
		result = OpResult{
			Frames:    public,
			Broadcast: public,
			// The peer may never have seen the drop: its reference first (#1612).
			Recipients: []RecipientFrames{{
				CharacterID: recipient.ID,
				Frames: append(rt.groundReferences([]grounditem.Item{current}),
					wire.Frame{Opcode: wire.OpItemMoveResponse, Payload: receipt}),
			}},
		}
		return true
	})
	if len(result.Broadcast) > 0 {
		result.Recipients = append(result.Recipients, rt.partyLootNotice(division, picker, recipient, picked)...)
		return result
	}
	if peerPetMissing {
		// The spill has nowhere to land: with no live pickup pet (or no
		// container behind it) this drop can never be granted, so the
		// retry byte would re-propose it every 3 s for its whole ground
		// life. The native selection returns 0x1807 here and the answer
		// tail remaps it to 0x18B4, the bag-full class.
		result = failureResult(cosPickupBagFull)
	}
	if peerBagFull && peerPetGID != 0 {
		result.Recipients = append(result.Recipients, RecipientFrames{
			CharacterID: recipient.ID,
			Frames:      []wire.Frame{cosPickupAcknowledgement(wire.CosCommand{CosGid: peerPetGID, TargetGid: item.Gid}, cosPickupBagFull)},
		})
	}
	return result
}

// cosRefusalLogInterval paces the refusal warning per character and cause.
const cosRefusalLogInterval = time.Minute

/*
================
cosRefusalKey

One rollup row. It names the character and the cause, never the ground
item: item gids never stop arriving, so a per-item key would grow without
bound, and these two are bounded by the roster.
================
*/
type cosRefusalKey struct {
	character string
	cause     string
}

/*
================
cosRefusalWindow
================
*/
type cosRefusalWindow struct {
	mu       sync.Mutex
	lastLog  time.Time
	sinceLog uint64
}

/*
================
cosRefusalExpected

Whether a refusal cause is ordinary play rather than a fault. A drop
another client took first (not-found) and one still reserved for its
owner (reserved) are the steady state of any busy spot (#2298: 1,318
of 1,335 refusals in the live read), and so are trade goods the
client's pet proposes (trade-goods, #6276); the rest name a broken
grant or container.
================
*/
func cosRefusalExpected(cause string) bool {
	return cause == "not-found" || cause == "reserved" || cause == "trade-goods"
}

/*
================
countCosRefusal

The metric half of the refusal split: a running total per cause, so
the expected refusals stay countable after they stop warning. The
cause set is the closed literal set at the refusal gates (grant
faults append their one fault reason), so the map stays bounded.
================
*/
func (rt *Runtime) countCosRefusal(cause string) {
	entry, _ := rt.cosRefusalTotals.LoadOrStore(cause, &atomic.Uint64{})
	entry.(*atomic.Uint64).Add(1)
}

/*
================
logCosRefusal

Every refusal counts into the per-cause totals (countCosRefusal).
Expected causes (cosRefusalExpected) log at debug and the rest keep
the warning, both at most once a minute per character and cause with
the rolled-up count, the frameLimiter clamp-log shape
(transport/ratelimit.go). The reported ground is the refusal that
opened the window. Returns whether a line was written.
================
*/
func (rt *Runtime) logCosRefusal(c *enterworld.Character, q wire.ItemMoveRequest, code byte, cause string) bool {
	rt.countCosRefusal(cause)
	key := cosRefusalKey{character: strings.ToLower(c.Name), cause: cause}
	entry, _ := rt.cosRefusalLog.LoadOrStore(key, &cosRefusalWindow{})
	window := entry.(*cosRefusalWindow)
	now := rt.Now()
	window.mu.Lock()
	window.sinceLog++
	count := window.sinceLog
	due := window.lastLog.IsZero() || now.Sub(window.lastLog) >= cosRefusalLogInterval
	if due {
		window.lastLog = now
		window.sinceLog = 0
	}
	window.mu.Unlock()
	if !due {
		return false
	}
	line := log.WithField("character", c.Name).
		WithField("cos", q.CosGID).
		WithField("ground", q.GroundGID).
		WithField("move", q.MovementType).
		WithField("code", code).
		WithField("cause", cause).
		WithField("refusals", count)
	if cosRefusalExpected(cause) {
		line.Debug("cos ground refused")
	} else {
		line.Warn("cos ground refused")
	}
	return true
}

/*
================
cosPickupTargetRetired

Whether an approached drop can never be granted at arrival: reserved
for a character the party does not share with, or lying on another
plane. The approach retires it silently, exactly like a drop that
vanished mid-approach: the same refusal answer, without the walk to
the drop and without a log line. A party dissolving mid-approach is
the ordinary way here.

Inferred, BN owed (#2298): the native staged pickup revalidates at
arrival (the arrival gates in applyCosGroundAt mirror it); that the
native pet also re-evaluates mid-approach is not yet proven in the
v1.188 server ASM (post-cut/2298-cos-asm.md).
================
*/
func (rt *Runtime) cosPickupTargetRetired(division string, owner *enterworld.Character, pose simulation.Spawn, item grounditem.Item) bool {
	if item.OwnerJID != 0 && item.OwnerJID != enterworld.ObjectIDForCharacter(owner) &&
		(rt.CanPickupOwnedDrop == nil || !rt.CanPickupOwnedDrop(division, owner.Name, item.OwnerJID)) {
		return true
	}
	from := grounditem.Point{RegionID: pose.RegionID, X: float32(pose.X), Z: float32(pose.Z)}
	return !grounditem.SameWorld(from, item.Position)
}
