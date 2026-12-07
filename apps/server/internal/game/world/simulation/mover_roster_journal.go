/*
===========================================================================

mover_roster_journal.go - which movers arrived or left since the
statics last looked

The mover storage notes every gid whose row it adds or removes; the
division's static interest rows (monster_statics.go) take the list
and drop only the regions those gids are listed in.

===========================================================================
*/

package simulation

// maxRosterJournal bounds the roster journal between statics reads; a
// division nobody views would otherwise grow it without end, and past
// it the statics drop every row once (monster_statics.go).
const maxRosterJournal = 4096

/*
================
noteRoster
================
*/
func (s *moverStorage) noteRoster(gid uint32) {
	s.blocks.rosterGeneration++
	if s.rosterOverflow {
		return
	}
	if len(s.rosterJournal) >= maxRosterJournal {
		s.rosterJournal, s.rosterOverflow = s.rosterJournal[:0], true
		return
	}
	s.rosterJournal = append(s.rosterJournal, gid)
}

/*
================
takeRosterJournal

The gids whose row arrived or left since the last take, and whether
the journal overflowed (the reader must then assume any did). The
slice is valid until the next roster change.
================
*/
func (s *moverStorage) takeRosterJournal() ([]uint32, bool) {
	if s == nil {
		return nil, false
	}
	changed, overflowed := s.rosterJournal, s.rosterOverflow
	s.rosterJournal, s.rosterOverflow = s.rosterJournal[:0], false
	return changed, overflowed
}
