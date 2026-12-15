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
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/platform/pvprating"
)

const (
	// pvpDuelTeamJoin joins a pair of teammate names.
	pvpDuelTeamJoin = " & "
	// inviteCooldown limits automatic invitations from one account.
	inviteCooldown = time.Minute
	// duelAdText matches the direct 1v1 link in chat-layout.ts.
	duelAdText = "PVP Arena is open! Click here to queue up"
)

/*
================
announceDuelQueue

Port-only, custom. Only player-initiated accepted entries reach here.
Coalesce repeated announcements per account without delaying the queue.
The normal division drain delivers the frame outside the gameplay lock.
================
*/
func (rt *Runtime) announceDuelQueue(division string, c *enterworld.Character, mode int) {
	if !rt.pvpDuel.inviteDue(c.AccountID, rt.Now().UnixMilli()) {
		return
	}
	label := "1v1"
	if mode == pvprating.Mode2v2 {
		label = "2v2"
	}
	text := fmt.Sprintf("%s is queuing for %s PvP! Click here to join!", c.Name, label)
	rt.queueDuelInvite(division, text)
}

/*
================
AdvertiseDuel

AdvertiseDuel uses only the chat channel, including for the issuing GM.
================
*/
func (rt *Runtime) AdvertiseDuel(division string) bool {
	if rt.pvpDuel == nil || rt.pvpDuel.draining.Load() || division == "" {
		return false
	}
	rt.queueDuelInvite(division, duelAdText)
	return true
}

/*
================
queueDuelInvite
================
*/
func (rt *Runtime) queueDuelInvite(division, text string) {
	frame := wire.PvpInviteFrame(text)
	a := &rt.announcer
	a.mu.Lock()
	a.queued = append(a.queued, simulation.DivisionFrames{DivisionID: division, Frames: []simulation.Frame{{Opcode: frame.Opcode, Payload: frame.Payload}}})
	a.mu.Unlock()
}

/*
================
inviteDue
================
*/
func (event *pvpDuelEvent) inviteDue(account string, now int64) bool {
	event.mu.Lock()
	defer event.mu.Unlock()
	if account == "" || event.invited[account] > now {
		return false
	}
	if event.invited == nil {
		event.invited = make(map[string]int64)
	}
	for key, until := range event.invited {
		if until <= now {
			delete(event.invited, key)
		}
	}
	event.invited[account] = now + inviteCooldown.Milliseconds()
	return true
}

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
	if !match.completed {
		return fmt.Sprintf("[%s] won a ranked %s duel by forfeit.", strings.Join(winners, pvpDuelTeamJoin), mode)
	}
	return fmt.Sprintf("[%s] defeated [%s] in a ranked %s duel (%d:%d)!",
		strings.Join(winners, pvpDuelTeamJoin), strings.Join(losers, pvpDuelTeamJoin), mode,
		match.wins[match.verdict], match.wins[1-match.verdict])
}
