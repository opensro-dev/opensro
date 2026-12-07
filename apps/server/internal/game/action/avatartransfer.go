package action

import (
	log "github.com/sirupsen/logrus"
	"slices"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/nasrun"
)

// The v1.150 avatar sockets the dress rule names (TID4): an attachment is
// worn only over a dress, and taking the dress off takes it off too.
const (
	avatarDressSocket      = 2
	avatarAttachmentSocket = 3
)

/*
================
applyAvatarTransfer

594980: avatar records occupy independent storage slots; their TID4 selects
the visible socket. Occupied costume sockets refuse replacement.

The Devil's Spirit (port-only, not native: SRO_NASRUN, #3456) is socketed
by its TID3 into a fifth socket, storage slot 4, which no v1.150 avatar may
take, and the mall balloon (#4668) owns the sixth, storage slot 5. The
storage is always read at all six slots, so a Spirit stored while the
switch was on survives a move made with it off; only wearing one needs
the switch, and taking one off never does.
================
*/
func (rt *Runtime) applyAvatarTransfer(divisionID string, c *enterworld.Character, q wire.ItemMoveRequest) OpResult {
	result := failureResult(wire.ErrCodeInvalidRequest)
	// Read before the commit door: the guild store has its own lock.
	fortressRole := rt.guildFortressRole(divisionID, c)
	rt.deps.Update(c, "avatar-transfer", func() bool {
		if c.DeletePending {
			return false
		}
		rows := []enterworld.InventoryRow(nil)
		if c.AvatarInventory != nil {
			rows = c.AvatarInventory.Rows
		}
		avatars, fault := inventory.NewContainer(invItemsFromRowsWithin(rows, nasrun.BalloonStorageSlots), nasrun.BalloonStorageSlots)
		if fault != nil {
			return false
		}
		player := bagOf(c)
		source, dest := player, avatars
		equip := q.MovementType == wire.MoveTypePlayerToAvatar
		if !equip {
			source, dest = avatars, player
		}
		item, ok := source.At(q.SourceSlot)
		if !ok {
			return false
		}
		socket, avatar := nasrun.Socket(item.TypeFlags, item.Codename)
		if !avatar {
			return false
		}
		spirit := socket == nasrun.SpiritSocket
		balloon := socket == nasrun.BalloonSocket
		if equip {
			if balloon && q.DestSlot != nasrun.BalloonSlot {
				return false
			}
			if spirit && (!rt.NasrunSocket || q.DestSlot != nasrun.SpiritSlot) {
				return false
			}
			// Only an awake Spirit is worn (the v1.188 server refuses 0x18F9);
			// a dormant one must be used first (nasrun/clock.go).
			if spirit && !nasrun.Awake(item.Data, rt.Now().Unix()) {
				result = failureResult(wire.ErrCodeSpiritAsleep)
				return false
			}
			// Slot 4 is the Spirit's alone, slot 5 the balloon's;
			// v1.150's avatars keep 0..3.
			if !spirit && !balloon && q.DestSlot >= nasrun.AvatarStorageSlots {
				return false
			}
			if _, occupied := dest.At(q.DestSlot); occupied {
				return false
			}
		} else {
			// The reference server owns destination selection, ignoring the
			// requested bag cell. Reserve it before finding an attachment cell.
			if q.DestSlot < inventory.EquipmentSlotEnd || q.DestSlot >= inventory.BagEnd(c) {
				return false
			}
			var free bool
			q.DestSlot, free = player.FirstFreeBagSlot()
			if !free {
				result = failureResult(wire.ErrCodeStorageFull)
				return false
			}
		}
		if equip {
			dress := false
			for _, worn := range avatars.Items() {
				wornSocket, _ := nasrun.Socket(worn.TypeFlags, worn.Codename)
				if wornSocket == socket {
					return false
				}
				if wornSocket == avatarDressSocket {
					dress = true
				}
			}
			if socket == avatarAttachmentSocket && !dress {
				return false
			}
			requirements := equipRequirements(rt.deps.ItemReferences(), c, fortressRole, rt.Now().Unix())
			if requirements != nil {
				if requirements.PreExclusivity(item) != nil || requirements.PostExclusivity(item) != nil {
					return false
				}
			}
		}
		// All mutations below are on private containers. Never publish a dress
		// removal unless its dependent attachment has somewhere to go too.
		if fault := source.TransferWholeTo(dest, q.SourceSlot, q.DestSlot, 1); fault != nil {
			return false
		}
		var attachment *inventory.Item
		var attachmentDestination uint8
		if !equip && socket == avatarDressSocket {
			for _, worn := range avatars.Items() {
				if wornSocket, _ := nasrun.Socket(worn.TypeFlags, worn.Codename); wornSocket != avatarAttachmentSocket {
					continue
				}
				free, ok := player.FirstFreeBagSlot()
				if !ok {
					result = failureResult(wire.ErrCodeStorageFull)
					return false
				}
				if fault := avatars.TransferWholeTo(player, worn.Slot, free, 1); fault != nil {
					return false
				}
				attachment, attachmentDestination = &worn, free
				break
			}
		}

		nextBag := rowsFromInvItems(player.Items())
		// Five slots while the switch is on, or while a Spirit stored with
		// it on still sits in slot 4, and six while a balloon sits in
		// slot 5: a saved row never lies past its container's capacity.
		capacity := int64(nasrun.AvatarStorageSlots)
		if _, held := avatars.At(nasrun.SpiritSlot); rt.NasrunSocket || held {
			capacity = nasrun.StorageSlots
		}
		if _, held := avatars.At(nasrun.BalloonSlot); held {
			capacity = nasrun.BalloonStorageSlots
		}
		nextAvatars := &domain.AvatarInventory{Capacity: capacity, Rows: rowsFromInvItems(avatars.Items())}
		// The Spirit's abilities ride the same snapshot (spiritability.go).
		nextAvatars.Spirit = rt.deriveSpirit(nextAvatars, rt.Now().Unix())
		detached := c.AvatarInventory != nil && c.AvatarInventory.Spirit != nil && nextAvatars.Spirit == nil
		previousSkills := spiritSkills(c.AvatarInventory)
		// The reference server installs or removes the avatar's contributions
		// and the actor's stats refresh, as for equipment: the
		// blessed options count only while the avatar is worn. Derived on
		// the next snapshot so a broken record refuses before anything moves.
		next := c.Snapshot()
		next.MissionInventory, next.AvatarInventory = nextBag, nextAvatars
		// The worn balloon's buff settles on the next storage before the
		// stats read it (ballooneffect.go).
		balloonPublic, balloonActor := rt.syncBalloonEffect(divisionID, c, nextAvatars, rt.Now().UnixMilli())
		display, err := rt.PlayerBaseStats(divisionID, next)
		if err != nil {
			log.Warnf("action: avatar move %d->%d refused - %v", q.SourceSlot, q.DestSlot, err)
			return false
		}
		statFrame := wire.Frame{Opcode: wire.OpBaseStats, Payload: enterworld.BuildLoginStatBlock(next, display)}
		c.MissionInventory = nextBag
		c.AvatarInventory = nextAvatars
		rt.indexSpirit(divisionID, c)
		visual := wire.UnequipVisualFrame(wire.UnequipVisual{Gid: enterworld.ObjectIDForCharacter(c), Slot: q.SourceSlot, RefObjID: item.RefObjID})
		if equip {
			visual = wire.EquipVisualFrame(wire.EquipVisual{Gid: enterworld.ObjectIDForCharacter(c), RefObjID: item.RefObjID, TypeFlags: item.TypeFlags, OptLevel: item.Plus})
		}
		count := uint8(0)
		if attachment != nil {
			count = 1
		}
		payload := wire.NewWriter(12).U8(1).U8(q.MovementType).U8(q.SourceSlot).U8(q.DestSlot).U16(1).U8(count)
		if attachment != nil {
			payload.U8(wire.MoveTypeAvatarToPlayer).U8(attachment.Slot).U8(attachmentDestination).U16(1)
		}
		result = OpResult{Frames: []wire.Frame{{Opcode: wire.OpItemMoveResponse, Payload: payload.Payload()}}}
		// The reference server removes the attachment before the main dress continuation.
		if attachment != nil {
			result.Frames = append(result.Frames, wire.UnequipVisualFrame(wire.UnequipVisual{Gid: enterworld.ObjectIDForCharacter(c), Slot: attachment.Slot, RefObjID: attachment.RefObjID}))
		}
		// Every audience, the owner included, gets a worn avatar's reference
		// right before the visual names it (peer_references.go): 777800
		// resolves the item for any gid, and a browser that lacks it ends
		// the session ("Unknown peer equipment reference").
		if equip {
			result.Frames = append(result.Frames, rt.itemReferenceFrames([]inventory.Item{item})...)
		}
		result.Frames = append(result.Frames, visual)
		// Viewers see the dress change as the owner does (applyInventoryMove).
		// A copy: the owner's stats frame is appended to Frames below.
		result.Broadcast = append([]wire.Frame(nil), result.Frames[1:]...)
		// The stats are the owner's alone, after the move and visuals.
		hp, mp := rt.clampStoredGaugeToKeeper(divisionID, c)
		result.Frames = append(result.Frames, statFrame)
		result.Frames = append(result.Frames, rt.gaugeDropFrames(divisionID, c, hp, mp, false)...)
		if detached {
			public, actor := rt.spiritDetachFrames(divisionID, c, rt.Now().UnixMilli())
			result.Frames = append(append(result.Frames, public...), actor...)
			result.Broadcast = append(result.Broadcast, public...)
		}
		if len(balloonPublic) != 0 || len(balloonActor) != 0 {
			result.Frames = append(append(result.Frames, balloonPublic...), balloonActor...)
			result.Broadcast = append(result.Broadcast, balloonPublic...)
		}
		// The owner's Spirit skill strip follows the worn Spirit (#4384).
		if skills := spiritSkills(nextAvatars); !slices.Equal(skills, previousSkills) {
			result.Frames = append(result.Frames, wire.SpiritSkillsFrame(skills))
		}
		return true
	})
	return result
}
