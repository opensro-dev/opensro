/*
===========================================================================

flagwar_practice.go - optional two-account practice before the usual quorum (port-only, custom)

===========================================================================
*/

package action

import "strings"

const (
	flagWarPracticePlayers = 2
	HonorKeyCTFPractice    = "ctf-practice"
	flagWarPracticeNotice  = "Capture the Flag - 1v1 practice. Contribution rewards only. No trophies or Gacha Cards."
)

/*
================
practicePair

Only the original sign-ups count. Never downgrade a larger lobby after a failed transfer.
================
*/
func (s FlagWarSettings) practicePair(rows []FlagWarRegistrant) bool {
	if !s.Practice || s.MinPlayers <= flagWarPracticePlayers || len(rows) != flagWarPracticePlayers {
		return false
	}
	a, b := strings.TrimSpace(rows[0].account), strings.TrimSpace(rows[1].account)
	return a != "" && b != "" && !strings.EqualFold(a, b) && rows[0].CharacterID != rows[1].CharacterID
}

/*
================
hasPracticePair

The scheduler drains all divisions together. Never pair players across divisions.
================
*/
func (s FlagWarSettings) hasPracticePair(rows []FlagWarRegistrant) bool {
	if !s.Practice || len(rows) < flagWarPracticePlayers {
		return false
	}
	groups := make(map[string][]FlagWarRegistrant)
	for _, row := range rows {
		groups[row.Division] = append(groups[row.Division], row)
	}
	for _, group := range groups {
		if s.practicePair(group) {
			return true
		}
	}
	return false
}
