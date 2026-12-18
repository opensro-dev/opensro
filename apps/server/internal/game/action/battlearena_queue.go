/*
===========================================================================

battlearena_queue.go - explain unmatched queues at registration close

===========================================================================
*/

package action

import (
	"fmt"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/world/battlearena"
)

/*
================
reportArenaField

Count applications per division, mode and rule. Plans describe pairing,
before any world creation or transfer failure. Never log identities.
================
*/
func (rt *Runtime) reportArenaField(registered, entries []battlearena.Entry, plans []battlearena.Plan) {
	unmatched := battlearena.Unmatched(entries, plans)
	details := arenaQueueDetails(registered, entries, plans, unmatched)
	for _, entry := range unmatched {
		detail := ""
		if rt.EventCalls && battlearena.CancelCode(entry) == battlearena.RefuseGameCancelled {
			detail = details[entry.Division]
		}
		rt.battleArenaRelay(entry.Division, rt.battleArenaCancelled(entry, detail))
	}
}

/*
================
arenaQueueDetails
================
*/
func arenaQueueDetails(registered, entries []battlearena.Entry, plans []battlearena.Plan, unmatched []battlearena.Entry) map[string]string {
	totals := make(map[string]int)
	ready := make(map[string][]battlearena.Entry)
	formed := make(map[string]int)
	left := make(map[string]int)
	for _, entry := range registered {
		totals[entry.Division]++
	}
	for _, entry := range entries {
		ready[entry.Division] = append(ready[entry.Division], entry)
	}
	for _, plan := range plans {
		formed[plan.Division]++
	}
	for _, entry := range unmatched {
		left[entry.Division]++
	}
	details := make(map[string]string)
	for division, count := range totals {
		mode, rule := registered[0].Mode, registered[0].Rule
		log.WithFields(log.Fields{
			"division": division, "mode": mode, "rule": rule,
			"applications": count, "checked": len(ready[division]),
			"plans": formed[division], "unmatched": left[division],
		}).Info("battle arena: matchmaking")
		if left[division] > 0 && battlearena.RunningRules[rule] {
			details[division] = arenaQueueReason(mode, ready[division], formed[division])
		}
	}
	return details
}

/*
================
arenaQueueReason
================
*/
func arenaQueueReason(mode int, entries []battlearena.Entry, plans int) string {
	switch mode {
	case battlearena.ModeRandom:
		if plans == 0 {
			return fmt.Sprintf("Battle Arena: %d eligible. These teams needed at least %d players. Registration cleared.", len(entries), battlearena.RandomMinimum(entries))
		}
		return fmt.Sprintf("Battle Arena: %d eligible. No place on two equal teams. Registration cleared.", len(entries))
	case battlearena.ModeParty:
		return "Battle Arena: no matching opposing party. Registration cleared."
	case battlearena.ModeJob:
		return "Battle Arena: could not form opposing job teams. Registration cleared."
	}
	return ""
}
