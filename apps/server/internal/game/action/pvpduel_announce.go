/*
===========================================================================

pvpduel_announce.go - the shard's notice of a ranked duel's winner

Port-only, custom (SRO_PVP_QUEUE, pvpduel.go; owner, 2026-12-12: "also
announce on the server like Seal of Moon drops, when someone beats
someone in duel on center top"). A match with a winner sends every
session of the division one top-center notice naming both sides, the
mode and the round score. It rides the job-kill channel
(wire.JobKillNotificationFrame): a PvP line, shown as the native
notice (channel 7) and hidden with the kill notices' Experimental row.
It has its own per-minute bucket (announcePvpDuelWin), so a run of
duels never starves the kill notices. A void draw announces nothing.

===========================================================================
*/

package action

import (
	"fmt"
	"strings"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/platform/pvprating"
)

// pvpDuelTeamJoin joins a 2v2 side's names.
const pvpDuelTeamJoin = " & "

/*
================
pvpDuelAnnounceWin

The winner's notice, once the verdict stands. The caller has set the
match's verdict.
================
*/
func (rt *Runtime) pvpDuelAnnounceWin(match *pvpDuelMatch, nowMs int64) {
	if match.verdict == pvpDuelVoid {
		return
	}
	rt.announce(match.division, announcePvpDuelWin, pvpDuelWinText(match), wire.NoticeLink{}, 0, nowMs)
}

/*
================
pvpDuelWinText

"[Winner] defeated [Loser] in a ranked 1v1 duel (3:1)!", a 2v2 side's
two names joined in one bracket. The score is the winner's first.
================
*/
func pvpDuelWinText(match *pvpDuelMatch) string {
	var winners, losers []string
	for _, f := range match.fighters {
		if f.side == match.verdict {
			winners = append(winners, f.name)
		} else {
			losers = append(losers, f.name)
		}
	}
	mode := "1v1"
	if match.mode == pvprating.Mode2v2 {
		mode = "2v2"
	}
	return fmt.Sprintf("[%s] defeated [%s] in a ranked %s duel (%d:%d)!",
		strings.Join(winners, pvpDuelTeamJoin), strings.Join(losers, pvpDuelTeamJoin), mode,
		match.wins[match.verdict], match.wins[1-match.verdict])
}
