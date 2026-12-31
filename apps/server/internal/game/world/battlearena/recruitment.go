/*
===========================================================================

recruitment.go - count registrations for the public link in one arena bucket

===========================================================================
*/

package battlearena

import "sort"

const partiesRequired = 2

/*
================
Recruitment

Party mode counts teams. In job mode surplus players on one side cannot fill the other.
================
*/
type Recruitment struct {
	Count, Goal, Missing int
	Parties              bool
	Hunters, Thieves     int
}

/*
================
Recruitment
================
*/
func (b *Book) Recruitment(division string, mode, rule int) Recruitment {
	b.mu.Lock()
	var entries []Entry
	for _, e := range b.entries {
		if e.Division == division && e.Mode == mode && e.Rule == rule {
			entries = append(entries, e)
		}
	}
	b.mu.Unlock()
	switch mode {
	case ModeParty:
		return Recruitment{Count: len(entries), Goal: partiesRequired, Missing: partiesRequired - len(entries), Parties: true}
	case ModeJob:
		return jobRecruitment(entries)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Seq < entries[j].Seq })
	required := RandomMinimum(entries)
	return Recruitment{Count: len(entries), Goal: required, Missing: required - len(entries)}
}

/*
================
jobRecruitment
================
*/
func jobRecruitment(entries []Entry) Recruitment {
	var counts [2]int
	size := jobSmallestSide
	for _, e := range entries {
		if jobBandless(e) {
			continue
		}
		counts[jobSide(e)]++
		if e.Level > jobLowSideLevelCap {
			size = jobSmallestSide * 2
		}
	}
	missing := max(0, size-counts[0]) + max(0, size-counts[1])
	return Recruitment{Count: counts[0] + counts[1], Goal: size * 2, Missing: missing, Hunters: counts[0], Thieves: counts[1]}
}
