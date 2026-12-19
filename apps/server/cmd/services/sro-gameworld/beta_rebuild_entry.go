/*
===========================================================================

beta_rebuild_entry.go - private login help for beta mastery refunds

===========================================================================
*/
package main

import (
	"fmt"
	"sync"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
)

const (
	rebuildMessage = "Mastery reset: all spent SP refunded. Your mastery limit is %d."
	rebuildWaiting = "Stat Recall pending. Leave one bag slot free at the next server restart."
)

/*
================
wireRebuildEntry

Only a real login gets this private seed. Teleports and replay snapshots
never run this hook. The boot receipts are immutable, with no login SQL.
================
*/
func (game *gameplayPlane) wireRebuildEntry(receipts map[int64]store.RebuildReceipt) {
	if len(receipts) == 0 {
		return
	}
	// Only the first successful mastery purchase persists the unlock. A
	// reconnect before then protects the untouched refund again.
	var confirmed sync.Map
	game.trainingLocked = func(division string, c *domain.Character) bool {
		if division != game.divisionID || c == nil {
			return false
		}
		if _, migrated := receipts[c.ID]; !migrated || !emptyRebuild(c) {
			return false
		}
		_, ready := confirmed.Load(c.ID)
		return !ready
	}
	game.confirmTraining = func(division string, c *domain.Character) string {
		if c == nil || division != game.divisionID {
			return wire.NoPendingRebuild
		}
		ready := false
		game.deps.Read(division, func() {
			if !c.DeletePending && game.trainingLocked(division, c) {
				confirmed.Store(c.ID, true)
				ready = true
			}
		})
		if ready {
			return "Training unlocked. Open Skills to rebuild your masteries."
		}
		return wire.NoPendingRebuild
	}
	if game.chat != nil {
		game.chat.ConfirmRebuild = game.confirmTraining
		game.chat.RebuildPending = func(division string, c *domain.Character) bool {
			if c == nil || division != game.divisionID {
				return false
			}
			pending := false
			game.deps.Read(division, func() {
				pending = !c.DeletePending && game.trainingLocked(division, c)
			})
			return pending
		}
	}
	previous := game.deps.EntryEventFrames
	game.deps.EntryEventFrames = func(division string, c *enterworld.Character) []enterworld.Packet {
		var packets []enterworld.Packet
		if previous != nil {
			packets = previous(division, c)
		}
		if c == nil || division != game.divisionID {
			return packets
		}
		receipt, ok := receipts[c.ID]
		if !ok {
			return packets
		}
		// Once a player has rebuilt, a voluntary reset during play must
		// not lock the Skills window without a login notice.
		if emptyRebuild(c) {
			confirmed.Delete(c.ID)
		} else {
			confirmed.Store(c.ID, true)
		}
		return appendRebuildHelp(packets, c, receipt)
	}
}

/*
================
appendRebuildHelp

Keep the reminder while the build is empty, so a failed connection
cannot consume it. A trained character may still need the bag reminder.
================
*/
func appendRebuildHelp(packets []enterworld.Packet, c *domain.Character, receipt store.RebuildReceipt) []enterworld.Packet {
	if !emptyRebuild(c) {
		return appendPendingScroll(packets, receipt)
	}
	text := fmt.Sprintf(rebuildMessage, progression.NativeMasteryLimit(c))
	notice := wire.NotificationFrame(text)
	packets = append(packets, enterworld.NewPacket(notice.Opcode, notice.Payload))
	help := wire.GuideNotificationFrame(progression.RebuildProtection)
	packets = append(packets, enterworld.NewPacket(help.Opcode, help.Payload))
	return appendPendingScroll(packets, receipt)
}

/*
================
appendPendingScroll
================
*/
func appendPendingScroll(packets []enterworld.Packet, receipt store.RebuildReceipt) []enterworld.Packet {
	if !receipt.WaitingForSlot {
		return packets
	}
	help := wire.GuideNotificationFrame(rebuildWaiting)
	return append(packets, enterworld.NewPacket(help.Opcode, help.Payload))
}

/*
================
emptyRebuild
================
*/
func emptyRebuild(c *domain.Character) bool {
	for _, m := range c.Masteries {
		if m.Level > 0 {
			return false
		}
	}
	return true
}
