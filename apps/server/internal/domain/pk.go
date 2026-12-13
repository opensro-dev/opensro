/*
===========================================================================

pk.go - durable criminal records and transient relation projections

===========================================================================
*/
package domain

// PKRecord is the durable criminal record. Event teams and equipment-derived
// free-battle groups are deliberately separate identities. Mutations belong in
// the same character-store transaction as the combat consequence that caused
// them; serializers only read the record.
/*
================
PKRecord
================
*/
type PKRecord struct {
	DailyCount uint8  `json:"dailyCount"`
	TotalCount uint16 `json:"totalCount"`
	Penalty    uint32 `json:"penalty"`
	// TotalDecayAt is the server's penalty keeper timed job (type 2): the
	// unix second at which TotalCount next drops by one.
	// Zero while no keeper runs.
	TotalDecayAt int64 `json:"totalDecayAt,omitempty"`
	// DailyDay is the local day (yyyymmdd) DailyCount belongs to; a count
	// from an earlier day is reset (pk.ResetDailyIfStale).
	DailyDay int32 `json:"dailyDay,omitempty"`
}

// PVPState is CICUser+4F4. The aggression list is transient; a durable penalty
// takes priority on entry (as the research server's PVP state read does).
/*
================
PVPState
================
*/
func (c *Character) PVPState() uint8 {
	if c == nil {
		return 0
	}
	if c.PK != nil && c.PK.Penalty != 0 {
		return 2
	}
	// The server's aggression tick leaves the last target protected for one
	// tick after its grey state clears. The next scheduled tick removes
	// that final count.
	if len(c.Aggressions) == 1 {
		for _, remaining := range c.Aggressions {
			if remaining == 1 {
				return 0
			}
		}
	}
	if len(c.Aggressions) != 0 {
		return 1
	}
	return 0
}

// EventMembership is a projection of an event owner's enrolled participant.
// It is runtime-only: a restart must not recreate an event from a character's
// saved color or a default numeric team. ID zero is never an active event.
// ID is the packed instance layer the event runs on: a character whose
// world changes to any other layer leaves the event (the action package's
// setCharacterWorld), so no teleport out carries the team home.
/*
================
EventMembership
================
*/
type EventMembership struct {
	Duel uint32 `json:"-"`
	// Round is a ranked duel's private reuse clock. It ends with the seat and never persists.
	Round *RoundSkills `json:"-"`
	ID    uint32
	Team  uint8
}

/*
================
EventTeam
================
*/
func (c *Character) EventTeam() uint8 {
	if c == nil || c.EventMembership == nil || c.EventMembership.ID == 0 {
		return 0xff
	}
	return c.EventMembership.Team
}
