/*
===========================================================================

beta_rebuild_entry.go - private login help for beta mastery refunds

===========================================================================
*/
package main

import (
	"fmt"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
)

const (
	rebuildMessage = "Mastery reset: all spent SP refunded. Open Skills to retrain. Your limit is %d."
	rebuildGuide   = "Stat Recall is optional. Check your hotbar and macro before fighting."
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
	for _, m := range c.Masteries {
		if m.Level > 0 {
			return appendPendingScroll(packets, receipt)
		}
	}
	text := fmt.Sprintf(rebuildMessage, progression.NativeMasteryLimit(c))
	notice := wire.NotificationFrame(text)
	packets = append(packets, enterworld.NewPacket(notice.Opcode, notice.Payload))
	help := wire.GuideNotificationFrame(rebuildGuide)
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
