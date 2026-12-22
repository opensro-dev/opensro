/*
===========================================================================

enraged_notices.go - an Enraged unique's ranking in the message log

Port-only, custom (SRO_SERVER_MISSIONS; owner, Phase 4 PR B,
2026-12-22). Two texts, both in the bottom-right message log alone, no
banner (owner, 2026-12-22):

  - the ranking, once per answered death: one line per rewarded place
    ("1. Rebrax's Party — 42.6%"), a party named by its leader and a
    player alone by name, each with its share of all the damage struck.
    The event hears it (Runtime.EnragedUniqueRanked) and announces it
    under the unique's name; it hears an empty ranking when nobody was
    eligible, so it never waits for one;
  - two private lines to every beneficiary once its honor is paid: its
    rank and share, then the Activity Honor actually credited (after the
    caps; no honor sentence with Activity Honor off), or why there
    was none, and the reservation. Two, because the client shows only the first
    chat.MaxChatNoticeUnits of a notice.

===========================================================================
*/
package action

import (
	"fmt"
	"strings"
	"time"

	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/wire"
)

const (
	// permilleWhole is all the damage in tenths of a percent.
	permilleWhole = 1000
	// permillePerPercent splits a share into its percent and its tenth.
	permillePerPercent = 10
	// secondsPerMinute formats the reservation.
	secondsPerMinute = 60
	// enragedPartyLabel names a party entry by its leader.
	enragedPartyLabel = "%s's Party"
	// enragedRankingLine is one place of the ranking.
	enragedRankingLine = "%d. %s — %s"
	// enragedNoticeParty and enragedNoticeSolo open the private line.
	enragedNoticeParty = "[%s] Your party ranked #%d with %s of total damage."
	enragedNoticeSolo  = "[%s] You ranked #%d with %s of total damage."
	// enragedNoticeHonor tells the honor actually credited.
	enragedNoticeHonor = "You earned %d Honor Points. "
	// enragedNoticeHonorCapped tells a credit the daily caps cut.
	enragedNoticeHonorCapped = "You earned %d Honor Points (daily cap reached). "
	// enragedNoticeIdle and enragedNoticeAccount tell a ranked member why
	// it earned no honor.
	enragedNoticeIdle    = "No Honor: it takes %g%% party damage or %g%% boss damage healed. "
	enragedNoticeAccount = "No Honor: another character of your account earned it. "
	// enragedNoticeLoot tells the reservation.
	enragedNoticeLoot = "Loot reserved for %s."
)

/*
================
enragedNote

What a rank's beneficiary is told: the unique, the rank, whether it is a
party's, its share, the reservation, and why it earned no honor ("" when
it did, or the rank pays none).
================
*/
type enragedNote struct {
	division      string
	unique        string
	rank          int
	party         bool
	sharePermille uint64
	reservation   time.Duration
	noHonor       string
}

/*
================
reportEnragedRanking

Tells the event what the death ranked (no line: nobody eligible).
================
*/
func (rt *Runtime) reportEnragedRanking(division string, gid uint32, places []enragedPlace) {
	if rt.EnragedUniqueRanked == nil {
		return
	}
	lines := make([]string, 0, len(places))
	for _, place := range places {
		lines = append(lines, fmt.Sprintf(enragedRankingLine, place.rank, place.label, formatShare(place.sharePermille)))
	}
	rt.EnragedUniqueRanked(EnragedRanking{Division: division, Gid: gid, Lines: lines})
}

/*
================
enragedEntryLabel

A party by its leader's name (its representative's when the leader is
not in the kill's roster), a player alone by name; a suited one by its
job alias (publicName), as the whole server reads the line.
================
*/
func enragedEntryLabel(in enragedRankInput, p *RewardParty, place enragedPlace) string {
	name := publicName(place.representative.character)
	if place.entry.Party == 0 {
		return name
	}
	if p != nil {
		if leader, ok := in.roster.actors[p.LeaderID]; ok {
			name = publicName(leader.character)
		}
	}
	return fmt.Sprintf(enragedPartyLabel, name)
}

/*
================
enragedUniqueLabel

The unique's name without its build ("[STR] Enraged Tiger Girl" reads
"Enraged Tiger Girl").
================
*/
func enragedUniqueLabel(name string) string {
	if !strings.HasPrefix(name, "[") {
		return name
	}
	if i := strings.Index(name, "] "); i >= 0 {
		return name[i+len("] "):]
	}
	return name
}

/*
================
tellEnragedRank

The beneficiary's private lines, after its honor was paid.
================
*/
func (rt *Runtime) tellEnragedRank(plan killHonorPlan, paid honor.AwardResult, honorOn bool) {
	note := plan.note
	format := enragedNoticeSolo
	if note.party {
		format = enragedNoticeParty
	}
	ranked := fmt.Sprintf(format, note.unique, note.rank, formatShare(note.sharePermille))
	earned := ""
	if honorOn {
		earned = note.noHonor
	}
	if honorOn && plan.points > 0 {
		sentence := enragedNoticeHonor
		if paid.Capped {
			sentence = enragedNoticeHonorCapped
		}
		earned = fmt.Sprintf(sentence, paid.Granted)
	}
	earned += fmt.Sprintf(enragedNoticeLoot, formatReservation(note.reservation))
	// Status lines: the message log alone, the player's own (as the
	// honor engine's earned line), no banner (owner, 2026-12-22).
	frames := []wire.Frame{wire.StatusNotificationFrame(ranked), wire.StatusNotificationFrame(earned)}
	rt.queueMonsterLegFrames(recipientDivisionFrames(note.division, []RecipientFrames{{CharacterID: plan.character.ID, Frames: frames}}))
}

/*
================
formatShare

A share in tenths of a percent ("42.6%").
================
*/
func formatShare(permille uint64) string {
	return fmt.Sprintf("%d.%d%%", permille/permillePerPercent, permille%permillePerPercent)
}

/*
================
formatReservation

"2 minutes", "1 minute", or seconds when not whole minutes.
================
*/
func formatReservation(d time.Duration) string {
	seconds := int64(d / time.Second)
	if seconds%secondsPerMinute != 0 {
		return fmt.Sprintf("%d seconds", seconds)
	}
	if minutes := seconds / secondsPerMinute; minutes != 1 {
		return fmt.Sprintf("%d minutes", minutes)
	}
	return "1 minute"
}
