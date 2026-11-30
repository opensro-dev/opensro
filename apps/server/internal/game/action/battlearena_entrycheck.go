/*
===========================================================================

battlearena_entrycheck.go - the Battle Arena's entry check at the close

Native (#3910). When a window closes, the reference shard manager asks
the game server about every fighter it holds an application for (the
applicant of a random or job application, each member of a party
application, each entrant of a guild one) before it fields anything,
and the game server answers each with the entry conditions' code, the
same check its application runs (battlearena.EntryRefusal: 9 for one
who cannot enter, 0xD for the wrong suit), with the fighter's highest
level reached as it stands now. The shard manager then:

  - drops, without a word, a fighter it no longer holds in the game
    (logged out since the application);
  - drops a fighter the check refused and sends them its code, which
    the game server relays as {0xFF, code};
  - keeps the rest, files the answer's level over the one the
    application recorded (a party's or guild's unit too), and only then
    fields them on it: a fighter who levelled up while the window was
    open is sorted, banded and dealt at their new level.

A refused random or job applicant loses the application; a refused
party member or guild entrant leaves the unit, which goes on without
them (and a later cancellation reaches only those still in it). So a
fighter refused at the close never takes a place on a side: the
matcher deals the fighters who passed, and the transfer asks no entry
condition again (battleArenaStartMatch).

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
battleArenaPresent

Whether a character is on the server at all, wherever they stand: an
admitted session. The reference server finds a fighter's live object
by its id for every send and for the rank rows' names; a logged-out
fighter has none. Lock-free (the admissions map), so a match may ask it
under its own lock.
================
*/
func (rt *Runtime) battleArenaPresent(division, name string) bool {
	_, admitted := rt.characterAdmissions.Load(simulation.WorldKey(division, name))
	return admitted
}

/*
================
battleArenaCheckEntries

One bucket's applications through the close's entry check, in their
order: the entries that still stand, each unit holding only the
members who passed. Every refused fighter hears their code before any
fielding runs.
================
*/
func (rt *Runtime) battleArenaCheckEntries(entries []battlearena.Entry) []battlearena.Entry {
	out := make([]battlearena.Entry, 0, len(entries))
	for _, entry := range entries {
		var refusals []battleArenaRefusal
		switch entry.Mode {
		case battlearena.ModeParty:
			entry.PartyMembers, refusals = rt.battleArenaCheckUnit(entry, entry.PartyMembers)
		case battlearena.ModeGuild:
			entry.GuildEntrants, refusals = rt.battleArenaCheckUnit(entry, entry.GuildEntrants)
		default:
			unlock := rt.lockDivision(entry.Division)
			character := rt.findCharacter(entry.Division, entry.Name)
			code, held := rt.battleArenaEntryAnswer(entry, character)
			if held && code == battlearena.AnswerAccepted {
				// The answer carries the fighter's level now, which the
				// shard manager files over the application's and fields on.
				rt.deps.Read(entry.Division, func() {
					entry.Level, entry.Alias = battleArenaFieldLevel(character), character.Job.Alias
				})
			}
			unlock()
			if !held {
				continue
			}
			if code != battlearena.AnswerAccepted {
				rt.battleArenaRelay(entry.Division, []battleArenaRefusal{{name: entry.Name, code: code}})
				continue
			}
		}
		rt.battleArenaRelay(entry.Division, refusals)
		out = append(out, entry)
	}
	return out
}

/*
================
battleArenaCheckUnit

A party's members or a guild's entrants, by identity, through the
check: the identities that passed, and the refusals owed. A member no
longer on the server drops out silently.
================
*/
func (rt *Runtime) battleArenaCheckUnit(entry battlearena.Entry, gids []uint32) ([]uint32, []battleArenaRefusal) {
	if len(gids) == 0 {
		return gids, nil
	}
	kept := make([]uint32, 0, len(gids))
	var refusals []battleArenaRefusal
	for _, gid := range gids {
		unlock := rt.lockDivision(entry.Division)
		character := rt.findCharacterByGid(entry.Division, gid)
		code, held := rt.battleArenaEntryAnswer(entry, character)
		unlock()
		switch {
		case !held:
		case code != battlearena.AnswerAccepted:
			refusals = append(refusals, battleArenaRefusal{name: character.Name, code: code})
		default:
			kept = append(kept, gid)
		}
	}
	return kept, refusals
}

/*
================
battleArenaEntryAnswer

One fighter's answer: held is false for a fighter the shard manager no
longer holds in the game (no record, or no session), else the entry
conditions' code for the entry's mode. The caller holds the division
door.
================
*/
func (rt *Runtime) battleArenaEntryAnswer(entry battlearena.Entry, character *enterworld.Character) (uint8, bool) {
	if character == nil || !rt.battleArenaPresent(entry.Division, character.Name) {
		return 0, false
	}
	code := battlearena.RefuseEntrance
	rt.deps.Read(entry.Division, func() {
		code = battlearena.EntryRefusal(entry.Mode, rt.battleArenaCanEnter(entry.Division, character),
			enterworld.DressedJob(character) != 0)
	})
	return code, true
}
