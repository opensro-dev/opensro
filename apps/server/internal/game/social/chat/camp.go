/*
===========================================================================

camp.go - who hears a training-camp chat line

===========================================================================
*/
package chat

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

// campLookup is the slice of the training-camp store this lane reads.
type campLookup interface {
	CampOfCharacter(divisionID string, characterID int64) (int64, bool)
	Camp(divisionID string, campID int64) (domain.TrainingCampRecord, []domain.TrainingCampMemberRecord, bool)
}

// campNameSource resolves one member id to the live character.
type campNameSource interface {
	CharacterByID(divisionID string, characterID int64) *enterworld.Character
}

type campAudience struct {
	camps campLookup
	names campNameSource
}

/*
================
NewCampAudience

The camp chat view wired from the authority store. A nil store answers
as if the sender were in no camp.
================
*/
func NewCampAudience(camps campLookup, names campNameSource) CampView {
	return campAudience{camps: camps, names: names}
}

/*
================
CampChatAudience
================
*/
func (a campAudience) CampChatAudience(divisionID string, sender *enterworld.Character) ([]string, bool) {
	if a.camps == nil || sender == nil {
		return nil, false
	}
	campID, joined := a.camps.CampOfCharacter(divisionID, sender.ID)
	if !joined {
		return nil, false
	}
	_, members, ok := a.camps.Camp(divisionID, campID)
	if !ok {
		return nil, false
	}
	names := make([]string, 0, len(members))
	for _, member := range members {
		if member.CharID == sender.ID || a.names == nil {
			continue
		}
		character := a.names.CharacterByID(divisionID, member.CharID)
		if character != nil && character.Name != "" {
			names = append(names, character.Name)
		}
	}
	return names, true
}
