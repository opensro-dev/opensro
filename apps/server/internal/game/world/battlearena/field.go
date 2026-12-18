/*
===========================================================================

field.go - the Battle Arena matcher: who fights whom, and where

Port-only, not native to v1.150 (#3910). A window's close hands its
applications to the matcher by (mode, rule) bucket (book.go). The
reference shard manager fields them per mode, and this file follows it:

  - Every applicant has a level band (LevelBand): under 20 refused,
    then 20-35, 36-50, 51-65, 66-80, 81-90 and 91 and up.
  - Random: the applicants sorted by level, highest first (equal
    levels by identity, lowest first: the shard manager walks its
    applications keyed by object id into a list it stable-sorts on the
    level), cut into matches of sixteen, eight a side, always on the
    size-8 world. An odd last group drops its last fighter: the lowest
    level, of equals the highest identity. A match needs eight fighters, or four when its
    average band is 2 or lower (level 50 and under). A coin flip picks
    the first fighter's side, then the sorted list is dealt as a snake
    draft: A, B, B, A, A, B, B, A...
  - Party: each applying party is one side on the size-8 world. The
    parties are ranked by their highest member's level, highest first,
    and paired in that order (first with second, third with fourth); a
    coin flip gives the first of a pair its side. No size or balance
    check: the size is the application's (admission.go).
  - Guild: each guild's entrants are one side (sixteen at most), ranked
    and paired as the parties are; two guilds meet on the size-16 world
    when more than sixteen fight in all, else on the size-8 world.
  - Job: the Hunters (trader and hunter suits) against the Thieves,
    each sorted as the random applicants are; the side size halves from 32 down to 2 while
    both sides hold it, and 2 only when the strongest fighter is level
    50 or lower. 32 a side is the size-32 world, 16 the size-16, less
    the size-8.

Every rule above is the v1.188 shard manager's matcher, read in its
binary (#3910, 2026-11-26). Leftovers end with the window and hear
{0xFF, 6}, the client's "game cancelled" (Unmatched, CancelRecipients):
the shard manager's matchers send 6 to the fighter an odd random group
drops, to every fighter of a random group under its minimum, to every
member of a party or guild left without an opponent and to the job
fighters past the last side size, and the later client prints it as
UIIT_MSG_FLAGWAR_GAME_CANCEL in its arena handler (client 89C940). The
job matcher seats no fighter whose level has no band and sends them 5
instead (CancelCode; UIIT_MSG_FLAGWAR_GAME_JOIN_LEVEL_ERORR,
client 89CDA1). A match whose world layer cannot be opened sends 7 to every
unit it would have held (RefuseNoMatchWorld).

===========================================================================
*/
package battlearena

import (
	"sort"
)

// The level bands (the shard manager's band of a level).
const (
	minimumArenaLevel = 20
	bandCount         = 6
)

// bandFloors are each band's lowest level: band n starts at
// bandFloors[n-1].
var bandFloors = [bandCount]int{20, 36, 51, 66, 81, 91}

// The size classes: the arena worlds come in three sizes per rule.
const (
	SizeSmall  = 1 // eight a side (INS_ARENA_*_8)
	SizeMedium = 2 // sixteen a side
	SizeLarge  = 3 // thirty-two a side
)

// The matchers' numbers (the shard manager's).
const (
	randomMatchFighters   = 16 // one random match: eight a side
	randomMinimumFighters = 8  // four a side
	randomLowMinimum      = 4  // two a side, at an average band of 2 or lower
	lowLevelBandCeiling   = 2  // bands 1-2: level 50 and under
	guildMediumOver       = 16 // more fighters than this take the size-16 world
	jobLargestSide        = 32
	jobSmallestSide       = 2
	jobLowSideLevelCap    = 50 // a two-a-side job match needs the strongest at 50 or lower
	sizeMediumSide        = 16
	sizeLargeSide         = 32
)

/*
================
LevelBand

The band of a level: 0 below the arena floor (refused), else 1-6.
================
*/
func LevelBand(level int) int {
	if level < minimumArenaLevel {
		return 0
	}
	band := 1
	for index, floor := range bandFloors {
		if level >= floor {
			band = index + 1
		}
	}
	return band
}

/*
================
Fighter

One fighter the matcher fields: the application it came from (its
division, character and identity), its level at the close and its job
alias, the name the job arena shows. PORT INFERENCE: the alias is taken
at the close where the reference server reads it at each send; it can
change only at a job guild NPC with the suit off, outside the arena.
================
*/
type Fighter struct {
	Division    string
	CharacterID int64
	Name        string
	Gid         uint32
	Level       int
	Alias       string
}

/*
================
Plan

One match the matcher fields: its mode and rule, the world size, the
level band its monsters follow (averageBand), and its two sides.
================
*/
type Plan struct {
	Division string
	Mode     int
	Rule     int
	Size     int
	Band     int
	Sides    [2][]Fighter
}

/*
================
Coin

The matcher's coin flip: true sends the first dealt fighter to side
0. Injected so a test can pin it; the runtime flips a real coin.
================
*/
type Coin func() bool

/*
================
FieldBucket

Fields one bucket's applications: plans for one division only (an
arena world is a division's layer, so applicants of different
divisions never meet). The entries are the book's, in sign-up order;
the resolver turns an identity into a fighter (a party member or guild
entrant who is no longer there resolves to false and has no seat).
================
*/
func FieldBucket(mode, rule int, entries []Entry, resolve func(division string, gid uint32) (Fighter, bool), flip Coin) []Plan {
	byDivision := map[string][]Entry{}
	var divisions []string
	for _, entry := range entries {
		if _, seen := byDivision[entry.Division]; !seen {
			divisions = append(divisions, entry.Division)
		}
		byDivision[entry.Division] = append(byDivision[entry.Division], entry)
	}
	sort.Strings(divisions)
	var plans []Plan
	for _, division := range divisions {
		divisionEntries := byDivision[division]
		var fielded []Plan
		switch mode {
		case ModeRandom:
			fielded = fieldRandom(entryFighters(divisionEntries), flip)
		case ModeParty:
			fielded = fieldUnits(partyUnits(division, divisionEntries, resolve), SizeSmall, flip)
		case ModeGuild:
			fielded = fieldGuilds(guildUnits(division, divisionEntries, resolve), flip)
		case ModeJob:
			fielded = fieldJob(divisionEntries, flip)
		}
		for index := range fielded {
			fielded[index].Division = division
			fielded[index].Mode = mode
			fielded[index].Rule = rule
		}
		plans = append(plans, fielded...)
	}
	return plans
}

/*
================
entryFighters

The applicants themselves, as fighters.
================
*/
func entryFighters(entries []Entry) []Fighter {
	fighters := make([]Fighter, 0, len(entries))
	for _, entry := range entries {
		fighters = append(fighters, Fighter{
			Division: entry.Division, CharacterID: entry.CharacterID,
			Name: entry.Name, Gid: entry.Gid, Level: entry.Level, Alias: entry.Alias,
		})
	}
	return fighters
}

/*
================
sortByLevel

Strongest first; equal levels keep their incoming (sign-up) order.
================
*/
func sortByLevel(fighters []Fighter) {
	sort.SliceStable(fighters, func(i, j int) bool { return fighters[i].Level > fighters[j].Level })
}

/*
================
sortApplicants

The random and job matchers' order: strongest first, equal levels by
identity, lowest first. The shard manager keeps those applications in
a map keyed by the fighter's object id, copies them out in key order
and stable-sorts the copy on the level.
================
*/
func sortApplicants(fighters []Fighter) {
	sort.SliceStable(fighters, func(i, j int) bool {
		if fighters[i].Level != fighters[j].Level {
			return fighters[i].Level > fighters[j].Level
		}
		return fighters[i].Gid < fighters[j].Gid
	})
}

/*
================
averageBand

The band of a fighter list's average level (the integer mean). The
random matcher's low-level minimum reads it, and it is every match's
monster band: the reference shard manager sends the game server the
band of the fielded fighters' average level with the arena, in every
mode (both sides' fighters together). The official guide's "the
highest-level character" is not what the binary does.
================
*/
func averageBand(fighters []Fighter) int {
	if len(fighters) == 0 {
		return 0
	}
	total := 0
	for _, fighter := range fighters {
		total += fighter.Level
	}
	return LevelBand(total / len(fighters))
}

/*
================
dealSides

Deals a sorted fighter list onto two sides as the shard manager's
random matcher does: the coin picks the first fighter's side, then the
side turns after every second fighter, a snake draft (A, B, B, A, A,
B, B, A...), so neither side takes every stronger half of a pair.
================
*/
func dealSides(fighters []Fighter, flip Coin) [2][]Fighter {
	var sides [2][]Fighter
	side := 1
	if flip() {
		side = 0
	}
	for index, fighter := range fighters {
		sides[side] = append(sides[side], fighter)
		// Turn after the first fighter, then after every second one.
		if index%2 == 0 {
			side = 1 - side
		}
	}
	return sides
}

/*
================
fieldRandom

Keep the first full matches. Split the final oversized group only
when the tail would otherwise be rejected. Both matches must still
meet their own level minimum. The last odd applicant is unpaired.
================
*/
func fieldRandom(fighters []Fighter, flip Coin) []Plan {
	fighters = randomCandidates(fighters)
	var plans []Plan
	for len(fighters) > 0 {
		n := randomDrawSize(fighters)
		chunk := fighters[:n]
		fighters = fighters[n:]
		if len(chunk) < randomMinimum(chunk) {
			continue
		}
		plans = append(plans, Plan{Size: SizeSmall, Band: averageBand(chunk), Sides: dealSides(append([]Fighter(nil), chunk...), flip)})
	}
	return plans
}

/*
================
randomCandidates
================
*/
func randomCandidates(fighters []Fighter) []Fighter {
	sortApplicants(fighters)
	return fighters[:len(fighters)/2*2]
}

/*
================
RandomMinimum

Minimum to open the first match for these entries in one division.
Use the same even team selection and level bands as fieldRandom.
================
*/
func RandomMinimum(entries []Entry) int {
	fighters := entryFighters(entries)
	if len(fighters) > 1 {
		fighters = randomCandidates(fighters)
	}
	return randomMinimum(fighters[:randomDrawSize(fighters)])
}

/*
================
randomMinimum
================
*/
func randomMinimum(fighters []Fighter) int {
	if averageBand(fighters) <= lowLevelBandCeiling {
		return randomLowMinimum
	}
	return randomMinimumFighters
}

/*
================
randomDrawSize
================
*/
func randomDrawSize(fighters []Fighter) int {
	if len(fighters) <= randomMatchFighters {
		return len(fighters)
	}
	tail := fighters[randomMatchFighters:]
	if len(tail) >= randomMinimumFighters || len(tail) >= randomMinimum(tail) {
		return randomMatchFighters
	}
	return len(fighters) - randomMinimumFighters
}

/*
================
unit

A party or a guild fielded whole: its fighters, strongest first.
================
*/
type unit struct {
	fighters []Fighter
}

/*
================
partyUnits

One unit per applying party: the members it brought (an application
records its party's members at the time), each resolved now. A member
who applied on their own counts once: the first application of a
party's member fields the party.
================
*/
func partyUnits(division string, entries []Entry, resolve func(string, uint32) (Fighter, bool)) []unit {
	seated := map[uint32]bool{}
	var units []unit
	for _, entry := range entries {
		if seated[entry.Gid] {
			continue
		}
		var fighters []Fighter
		for _, gid := range entry.PartyMembers {
			if seated[gid] {
				continue
			}
			if fighter, ok := resolve(division, gid); ok {
				fighters = append(fighters, fighter)
				seated[gid] = true
			}
		}
		if len(fighters) == 0 {
			continue
		}
		sortByLevel(fighters)
		units = append(units, unit{fighters: fighters})
	}
	return units
}

/*
================
guildUnits

One unit per applying guild: its master's chosen entrants, resolved
now, sixteen at most. The shard manager files guild applications by
applicant, not by guild (its duplicate check refuses only the same
character, code 2), so a second member of a fielded guild may hold an
application too. PORT INFERENCE: a guild fights once a round, the
first application fielding it, so no fighter stands in two units; the
later ones fall to the leftovers like any unfielded application.
================
*/
func guildUnits(division string, entries []Entry, resolve func(string, uint32) (Fighter, bool)) []unit {
	seenGuild := map[int64]bool{}
	var units []unit
	for _, entry := range entries {
		if entry.GuildID == 0 || seenGuild[entry.GuildID] {
			continue
		}
		seenGuild[entry.GuildID] = true
		var fighters []Fighter
		for _, gid := range entry.GuildEntrants {
			if fighter, ok := resolve(division, gid); ok && len(fighters) < MaxGuildEntrants {
				fighters = append(fighters, fighter)
			}
		}
		if len(fighters) == 0 {
			continue
		}
		sortByLevel(fighters)
		units = append(units, unit{fighters: fighters})
	}
	return units
}

/*
================
fieldUnits

Pairs whole units onto one world size as the shard manager does:
ranked by their highest fighter's level, highest first (equal ranks
keep their order), then two at a time. A unit left without an
opponent has no match.
================
*/
func fieldUnits(units []unit, size int, flip Coin) []Plan {
	// Each unit's fighters are sorted strongest first, so the first is
	// its rank.
	sort.SliceStable(units, func(i, j int) bool { return units[i].fighters[0].Level > units[j].fighters[0].Level })
	var plans []Plan
	for index := 0; index+1 < len(units); index += 2 {
		a, b := units[index].fighters, units[index+1].fighters
		sides := [2][]Fighter{a, b}
		if !flip() {
			sides = [2][]Fighter{b, a}
		}
		all := append(append([]Fighter(nil), a...), b...)
		plans = append(plans, Plan{Size: size, Band: averageBand(all), Sides: sides})
	}
	return plans
}

/*
================
fieldGuilds

Guild pairs: the size-16 world when more than sixteen fight in all,
else the size-8 world.
================
*/
func fieldGuilds(units []unit, flip Coin) []Plan {
	plans := fieldUnits(units, SizeSmall, flip)
	for index := range plans {
		if len(plans[index].Sides[0])+len(plans[index].Sides[1]) > guildMediumOver {
			plans[index].Size = SizeMedium
		}
	}
	return plans
}

/*
================
jobSide

A job applicant's side: a thief suit fights for the Thieves (side 1),
a trader or hunter suit for the Hunters (side 0). The book carries
only whether a suit is worn; the side is the entry's rule-free job,
read by the caller into JobThief.
================
*/
func jobSide(entry Entry) int {
	if entry.JobThief {
		return 1
	}
	return 0
}

/*
================
fieldJob

The job matcher: both sides sorted (sortApplicants), the side size halving
from 32 while both sides hold it; repeated while fighters remain. A
fighter with no level band (jobBandless) joins neither side: the shard
manager answers them RefuseLevel instead (CancelCode).
================
*/
func fieldJob(entries []Entry, flip Coin) []Plan {
	var pools [2][]Fighter
	for _, entry := range entries {
		if jobBandless(entry) {
			continue
		}
		side := jobSide(entry)
		pools[side] = append(pools[side], entryFighters([]Entry{entry})...)
	}
	sortApplicants(pools[0])
	sortApplicants(pools[1])
	var plans []Plan
	for size := jobLargestSide; size >= jobSmallestSide; {
		if len(pools[0]) < size || len(pools[1]) < size {
			size /= 2
			continue
		}
		if size == jobSmallestSide && max(pools[0][0].Level, pools[1][0].Level) > jobLowSideLevelCap {
			break
		}
		sides := [2][]Fighter{pools[0][:size], pools[1][:size]}
		pools[0], pools[1] = pools[0][size:], pools[1][size:]
		if !flip() {
			sides = [2][]Fighter{sides[1], sides[0]}
		}
		all := append(append([]Fighter(nil), sides[0]...), sides[1]...)
		plans = append(plans, Plan{Size: jobSize(size), Band: averageBand(all), Sides: sides})
	}
	return plans
}

/*
================
jobSize

The world size for a job side size.
================
*/
func jobSize(side int) int {
	switch {
	case side >= sizeLargeSide:
		return SizeLarge
	case side >= sizeMediumSide:
		return SizeMedium
	}
	return SizeSmall
}

/*
================
Unmatched

The applications a bucket's plans left without a seat: an entry is
matched when its applicant or any member it brought (a party's
members, a guild's entrants) stands on a side of one of the plans.
The close tells the rest the game is cancelled (RefuseGameCancelled).
================
*/
func Unmatched(entries []Entry, plans []Plan) []Entry {
	seated := map[string]map[uint32]bool{}
	for _, plan := range plans {
		if seated[plan.Division] == nil {
			seated[plan.Division] = map[uint32]bool{}
		}
		for _, side := range plan.Sides {
			for _, fighter := range side {
				seated[plan.Division][fighter.Gid] = true
			}
		}
	}
	var out []Entry
	for _, entry := range entries {
		division := seated[entry.Division]
		matched := division[entry.Gid]
		for _, gid := range append(append([]uint32(nil), entry.PartyMembers...), entry.GuildEntrants...) {
			matched = matched || division[gid]
		}
		if !matched {
			out = append(out, entry)
		}
	}
	return out
}

/*
================
jobBandless

Whether a job application's level has no band (LevelBand 0): the shard
manager's job matcher takes the band of each Hunter and each Thief as
it builds the two sides, and queues {0xFF, 5} for one with none in
place of a seat (#3910, read 2026-11-27).
================
*/
func jobBandless(entry Entry) bool {
	return entry.Mode == ModeJob && LevelBand(entry.Level) == 0
}

/*
================
CancelCode

The {0xFF, code} an unmatched application's recipients hear
(CancelRecipients): RefuseLevel for a job fighter with no level band,
whom the job matcher never seats, else RefuseGameCancelled.
================
*/
func CancelCode(entry Entry) uint8 {
	if jobBandless(entry) {
		return RefuseLevel
	}
	return RefuseGameCancelled
}

/*
================
CancelRecipients

Who hears an unmatched application's {0xFF, 6} (RefuseGameCancelled),
as the shard manager's matchers send it (#3910, read 2026-11-27): they
queue the code per fielding unit, then answer every identity the unit
holds, and the game server relays each answer to that character alone
(nothing to one who has left). A random or job application is its
applicant; a party is every member it holds at the close
(battleArenaPartiesAtClose) and a guild every entrant its master
listed. A party application that lapsed at the close holds no members:
the shard manager drops it before the matcher without a word, so it
hears nothing.
================
*/
func CancelRecipients(entry Entry) []uint32 {
	switch entry.Mode {
	case ModeParty:
		return entry.PartyMembers
	case ModeGuild:
		return entry.GuildEntrants
	}
	return []uint32{entry.Gid}
}
