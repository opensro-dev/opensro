/*
===========================================================================

views.go - the public read API's answers (P1-P6, P9)

Each builder reads the injected sources once and applies the privacy rule
(publicstats.go header) against the characters' current publicHidden.

===========================================================================
*/
package publicstats

import (
	"maps"
	"net/http"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"opensro.online/server/internal/domain"
)

/*
================
roster

The shard's characters indexed by id and by lower-case name. Those waiting
for their deletion are in none of the three: only their own account sees
them (ownCharacters).
================
*/
type roster struct {
	byID     map[int64]*domain.Character
	byName   map[string]*domain.Character
	all      []*domain.Character
	deleting []*domain.Character
}

/*
================
loadRoster

The shared roster: one copy of the shard's characters per snapshotMaxAge,
whatever names and searches the visitors ask for. Called only while cached
holds s.mu.
================
*/
func (s *Service) loadRoster() roster {
	now := s.now()
	if s.snap.rosterUntil.IsZero() || !now.Before(s.snap.rosterUntil) {
		s.snap.roster = s.copyRoster()
		s.snap.rosterUntil = now.Add(snapshotMaxAge)
	}
	return s.snap.roster
}

/*
================
copyRoster
================
*/
func (s *Service) copyRoster() roster {
	out := roster{byID: map[int64]*domain.Character{}, byName: map[string]*domain.Character{}}
	if s.src.Characters == nil {
		return out
	}
	out.add(s.src.Characters())
	return out
}

/*
================
roster.add

Takes the characters in, those waiting for their deletion apart.
================
*/
func (r *roster) add(characters []*domain.Character) {
	for _, c := range characters {
		if c == nil {
			continue
		}
		if c.DeletePending {
			r.deleting = append(r.deleting, c)
			continue
		}
		r.byID[c.ID] = c
		r.byName[strings.ToLower(c.Name)] = c
		r.all = append(r.all, c)
	}
}

/*
================
killers

The roster an answer about these kills needs: their killers alone. The
unique board renews every few seconds while it is open, and copied every
character of the shard for the few names it shows.
================
*/
func (s *Service) killers(kills []domain.UniqueKill) roster {
	if s.src.CharactersByID == nil {
		return s.loadRoster()
	}
	seen := map[int64]bool{}
	ids := make([]int64, 0, len(kills))
	for _, kill := range kills {
		if seen[kill.KillerCharID] {
			continue
		}
		seen[kill.KillerCharID] = true
		ids = append(ids, kill.KillerCharID)
	}
	out := roster{byID: map[int64]*domain.Character{}, byName: map[string]*domain.Character{}}
	out.add(s.src.CharactersByID(ids))
	return out
}

/*
================
killerOf

The public name and guild of a kill's killer: "(hidden)" (no guild) when
the kill was masked at settlement, the owner hides now or no longer exists.
================
*/
func (s *Service) killerOf(r roster, kill domain.UniqueKill) (name, guild string) {
	if kill.KillerName == domain.HiddenUniqueKiller {
		return HiddenName, ""
	}
	c := r.byID[kill.KillerCharID]
	if c == nil || c.PublicHidden {
		return HiddenName, ""
	}
	if s.src.GuildOf != nil {
		guild, _ = s.src.GuildOf(c)
	}
	return c.Name, guild
}

/*
================
uniqueName
================
*/
func (s *Service) uniqueName(ref uint32, codename string) string {
	if s.src.UniqueName != nil {
		if name := s.src.UniqueName(ref); name != "" {
			return name
		}
	}
	return codename
}

/*
================
allKills

The kills at or after sinceMs from the shared kill list: every kill ever
recorded, oldest first, caught up at most once per snapshotMaxAge by
reading only the sequences after the last one held. The result is read
only: asked for all of them it is the shared list itself. Called only
while cached holds s.mu.
================
*/
func (s *Service) allKills(sinceMs int64) ([]domain.UniqueKill, error) {
	if s.src.Kills == nil {
		return nil, nil
	}
	now := s.now()
	if s.snap.killsUntil.IsZero() || !now.Before(s.snap.killsUntil) {
		if err := s.catchUpKills(); err != nil {
			return nil, err
		}
		s.snap.killsUntil = now.Add(snapshotMaxAge)
	}
	if sinceMs <= 0 {
		return slices.Clip(s.snap.kills), nil
	}
	var out []domain.UniqueKill
	for _, kill := range s.snap.kills {
		if kill.AtMs >= sinceMs {
			out = append(out, kill)
		}
	}
	return out, nil
}

/*
================
catchUpKills

Appends every kill recorded since the last read, page by page.
================
*/
func (s *Service) catchUpKills() error {
	for {
		page, err := s.src.Kills(s.snap.lastSeq)
		if err != nil {
			return err
		}
		for _, kill := range page {
			if kill.Seq > s.snap.lastSeq {
				s.snap.kills = append(s.snap.kills, kill)
				s.snap.lastSeq = kill.Seq
			}
		}
		if len(page) == 0 || s.src.KillPage <= 0 || len(page) < s.src.KillPage {
			return nil
		}
	}
}

/*
================
uniques

P1: every unique with its live state and last kill.
================
*/
func (s *Service) uniques(*http.Request) (any, error) {
	kills, err := s.allKills(0)
	if err != nil {
		return nil, err
	}
	last := map[uint32]domain.UniqueKill{}
	for _, kill := range kills {
		last[kill.RefObjID] = kill
	}
	r := s.killers(slices.Collect(maps.Values(last)))
	out := UniquesResponse{ServerTime: s.now().UTC().Format("2006-01-02T15:04:05Z07:00"), Uniques: []Unique{}}
	if s.src.Uniques == nil {
		return out, nil
	}
	for _, state := range s.src.Uniques() {
		u := Unique{
			RefObjID: state.RefObjID, Name: s.uniqueName(state.RefObjID, state.Codename), Level: state.Level,
			RegionID: state.RegionID, Alive: state.Alive, SpawnedAt: optionalTime(state.SpawnedAtMs),
			Copies: make([]UniqueCopy, 0, len(state.Copies)),
		}
		for _, c := range state.Copies {
			u.Copies = append(u.Copies, UniqueCopy{RegionID: c.RegionID, SpawnedAt: rfc3339(c.SpawnedAtMs)})
		}
		u.LastKill = s.lastKill(r, state.LastKill, last)
		for _, version := range state.Versions {
			u.Versions = append(u.Versions, UniqueVersion{Build: s.uniqueBuild(version.RefObjID), Alive: version.Alive,
				LastKill: s.lastKill(r, version.LastKill, last)})
		}
		out.Uniques = append(out.Uniques, u)
	}
	return out, nil
}

/*
================
lastKill

The kill a unique or one of its versions picks out of the newest ones, as
the API shows it.
================
*/
func (s *Service) lastKill(r roster, pick func(map[uint32]domain.UniqueKill) (domain.UniqueKill, bool), newest map[uint32]domain.UniqueKill) *LastKill {
	kill, ok := pick(newest)
	if !ok {
		return nil
	}
	name, guild := s.killerOf(r, kill)
	return &LastKill{At: rfc3339(kill.AtMs), Killer: name, Guild: guild, Build: s.uniqueBuild(kill.RefObjID)}
}

/*
================
uniqueBase

The unique a kill counts for: a copy's is its normal unique's.
================
*/
func (s *Service) uniqueBase(ref uint32) uint32 {
	if s.src.UniqueBase == nil {
		return ref
	}
	return s.src.UniqueBase(ref)
}

/*
================
uniqueBuild
================
*/
func (s *Service) uniqueBuild(ref uint32) string {
	if s.src.UniqueBuild == nil {
		return ""
	}
	return s.src.UniqueBuild(ref)
}

/*
================
uniqueCodenames

Reference id to codename, for kills of uniques the nests no longer list.
================
*/
func (s *Service) uniqueCodenames() map[uint32]string {
	out := map[uint32]string{}
	if s.src.Uniques != nil {
		for _, state := range s.src.Uniques() {
			out[state.RefObjID] = state.Codename
		}
	}
	return out
}

/*
================
kills

P2: the newest kills, newest first.
================
*/
func (s *Service) kills(req *http.Request) (any, error) {
	limit, err := boundedInt(req.URL.Query().Get("limit"), defaultKillLimit, maxKillLimit)
	if err != nil {
		return nil, err
	}
	kills, err := s.allKills(0)
	if err != nil {
		return nil, err
	}
	newest := kills[max(0, len(kills)-limit):]
	r, names := s.killers(newest), s.uniqueCodenames()
	out := KillsResponse{Kills: []Kill{}}
	for _, kill := range slices.Backward(newest) {
		name, guild := s.killerOf(r, kill)
		out.Kills = append(out.Kills, Kill{At: rfc3339(kill.AtMs), RefObjID: s.uniqueBase(kill.RefObjID),
			Name: s.uniqueName(kill.RefObjID, names[s.uniqueBase(kill.RefObjID)]), Killer: name, Guild: guild})
	}
	return out, nil
}

/*
================
leaderboard

P3: the top unique hunters of all time or of the last seven days. Hidden
and deleted characters are left out, not renamed.
================
*/
func (s *Service) leaderboard(req *http.Request) (any, error) {
	period := req.URL.Query().Get("period")
	if period == "" {
		period = "all"
	}
	var sinceMs int64
	switch period {
	case "all":
	case monthPeriod, previousMonthPeriod:
		return s.monthlyBoard(period, leaderboardSize)
	case "week":
		sinceMs = s.now().UnixMilli() - weekMs
	default:
		return nil, errBadRequest
	}
	kills, err := s.allKills(sinceMs)
	if err != nil {
		return nil, err
	}
	return s.rankUniqueKills(period, kills, leaderboardSize), nil
}

// --- Use UTC calendar months, including year rollover and leap days. ---
func (s *Service) monthlyBoard(period string, limit int) (LeaderboardResponse, error) {
	if s.src.MonthlyKills == nil {
		return LeaderboardResponse{}, errNotFound
	}
	now := s.now().UTC()
	start := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	if period == previousMonthPeriod {
		start = start.AddDate(0, -1, 0)
	}
	kills, err := s.src.MonthlyKills(start.UnixMilli(), start.AddDate(0, 1, 0).UnixMilli())
	if err != nil {
		return LeaderboardResponse{}, err
	}
	return s.rankUniqueKills(period, kills, limit), nil
}

// --- Share roster privacy, scoring and ordering with the title grants. ---
func (s *Service) rankUniqueKills(period string, kills []domain.UniqueKill, limit int) LeaderboardResponse {
	r := s.loadRoster()
	type tally struct {
		c        *domain.Character
		kills    int
		byUnique map[string]int
	}
	tallies := map[int64]*tally{}
	for _, kill := range kills {
		c := r.byID[kill.KillerCharID]
		if c == nil || c.PublicHidden {
			continue
		}
		t := tallies[c.ID]
		if t == nil {
			t = &tally{c: c, byUnique: map[string]int{}}
			tallies[c.ID] = t
		}
		t.kills++
		t.byUnique[strconv.FormatUint(uint64(s.uniqueBase(kill.RefObjID)), 10)]++
	}
	ranked := make([]*tally, 0, len(tallies))
	for _, t := range tallies {
		ranked = append(ranked, t)
	}
	sort.Slice(ranked, func(i, j int) bool {
		if ranked[i].kills != ranked[j].kills {
			return ranked[i].kills > ranked[j].kills
		}
		return ranked[i].c.Name < ranked[j].c.Name
	})
	out := LeaderboardResponse{Period: period, Rows: []LeaderboardRow{}}
	for i, t := range ranked {
		if limit > 0 && i == limit {
			break
		}
		race, _ := raceGender(t.c.ModelCodename)
		guild := ""
		if s.src.GuildOf != nil {
			guild, _ = s.src.GuildOf(t.c)
		}
		out.Rows = append(out.Rows, LeaderboardRow{Rank: i + 1, Name: t.c.Name, Guild: guild, Level: level(t.c),
			Race: race, Kills: t.kills, ByUnique: t.byUnique})
	}
	return out
}

/*
================
firsts

P4: the first character to reach each milestone level and the first to
kill each unique. A hidden winner keeps the slot as "(hidden)".
================
*/
func (s *Service) firsts(*http.Request) (any, error) {
	r := s.loadRoster()
	out := FirstsResponse{Levels: []LevelFirst{}, Uniques: []UniqueFirst{}, Shard: s.src.Shard}
	for _, milestone := range domain.PublicLevelMilestones {
		var best *domain.Character
		var bestAt int64
		for _, c := range r.all {
			at, ok := c.LevelReachedAt[milestone]
			if !ok || at <= 0 {
				continue
			}
			if best == nil || at < bestAt || at == bestAt && c.ID < best.ID {
				best, bestAt = c, at
			}
		}
		if best == nil {
			continue
		}
		name := best.Name
		if best.PublicHidden {
			name = HiddenName
		}
		out.Levels = append(out.Levels, LevelFirst{Level: milestone, Name: name, At: rfc3339(bestAt)})
	}
	kills, err := s.allKills(0)
	if err != nil {
		return nil, err
	}
	names, seen := s.uniqueCodenames(), map[uint32]bool{}
	for _, kill := range kills {
		base := s.uniqueBase(kill.RefObjID)
		if seen[base] {
			continue
		}
		seen[base] = true
		killer, _ := s.killerOf(r, kill)
		out.Uniques = append(out.Uniques, UniqueFirst{RefObjID: base, Name: s.uniqueName(base, names[base]),
			Killer: killer, At: rfc3339(kill.AtMs)})
	}
	return out, nil
}

/*
================
search

P5: characters whose name starts with q (case-insensitive), hidden ones
absent, in name order.
================
*/
func (s *Service) search(req *http.Request) (any, error) {
	query := req.URL.Query()
	prefix := strings.ToLower(strings.TrimSpace(query.Get("q")))
	if prefix == "" || utf8.RuneCountInString(prefix) > maxNameLength {
		return nil, errBadRequest
	}
	limit, err := boundedInt(query.Get("limit"), defaultSearchLimit, maxSearchLimit)
	if err != nil {
		return nil, err
	}
	r := s.loadRoster()
	var matches []*domain.Character
	for _, c := range r.all {
		if !c.PublicHidden && strings.HasPrefix(strings.ToLower(c.Name), prefix) {
			matches = append(matches, c)
		}
	}
	sort.Slice(matches, func(i, j int) bool { return strings.ToLower(matches[i].Name) < strings.ToLower(matches[j].Name) })
	out := CharactersResponse{Characters: []CharacterSummary{}}
	for _, c := range matches {
		if len(out.Characters) == limit {
			break
		}
		race, _ := raceGender(c.ModelCodename)
		guild := ""
		if s.src.GuildOf != nil {
			guild, _ = s.src.GuildOf(c)
		}
		out.Characters = append(out.Characters, CharacterSummary{Name: c.Name, Level: level(c), Race: race, Guild: guild})
	}
	return out, nil
}

/*
================
profile

P6: one character's public profile; 404 for a hidden or unknown name.
================
*/
func (s *Service) profile(req *http.Request) (any, error) {
	name := req.PathValue("name")
	if name == "" || utf8.RuneCountInString(name) > maxNameLength {
		return nil, errNotFound
	}
	r := s.loadRoster()
	c := r.byName[strings.ToLower(name)]
	if c == nil || c.PublicHidden {
		return nil, errNotFound
	}
	race, gender := raceGender(c.ModelCodename)
	p := Profile{
		Name: c.Name, Race: race, Gender: gender, Level: level(c),
		Job: jobName(c.Job.Type), JobLevel: c.Job.Grade, Masteries: []Mastery{},
		Look:      Look{BodyCodename: c.ModelCodename, Worn: []WornItem{}, Avatar: []WornItem{}},
		LastLogin: optionalTime(c.LastLoginAtMs),
	}
	if s.src.GuildOf != nil {
		if guild, rank := s.src.GuildOf(c); guild != "" {
			p.Guild = &Guild{Name: guild, Rank: rank}
		}
	}
	for _, m := range c.Masteries {
		p.Masteries = append(p.Masteries, Mastery{RefID: m.ID, Level: m.Level})
	}
	if c.Strength != nil {
		p.Stats.Str = *c.Strength
	}
	if c.Intellect != nil {
		p.Stats.Int = *c.Intellect
	}
	if s.src.Vitals != nil {
		p.Stats.HP, p.Stats.MP = s.src.Vitals(c)
	}
	if s.src.ModelRef != nil {
		p.Look.BodyRefObjID = s.src.ModelRef(c)
	}
	for _, row := range c.MissionInventory {
		if row.Slot >= 0 && row.Slot < equipmentSlots && row.RefObjID != 0 {
			p.Look.Worn = append(p.Look.Worn, s.wornItem(row))
		}
	}
	if c.AvatarInventory != nil {
		for _, row := range c.AvatarInventory.Rows {
			if row.RefObjID != 0 {
				item := s.wornItem(row)
				// An avatar socket has no plus or durability in the tooltip.
				item.Plus, item.Durability = 0, nil
				p.Look.Avatar = append(p.Look.Avatar, item)
			}
		}
	}
	if c.PublicGearHidden {
		// The items stay (the 3D view draws them); their own stats do not.
		p.GearHidden = true
		for i := range p.Look.Worn {
			p.Look.Worn[i].Variance, p.Look.Worn[i].Durability, p.Look.Worn[i].MagicOptions = "", nil, nil
		}
		for i := range p.Look.Avatar {
			p.Look.Avatar[i].Variance, p.Look.Avatar[i].MagicOptions = "", nil
		}
	}
	sort.Slice(p.Look.Worn, func(i, j int) bool { return p.Look.Worn[i].Slot < p.Look.Worn[j].Slot })
	sort.Slice(p.Look.Avatar, func(i, j int) bool { return p.Look.Avatar[i].Slot < p.Look.Avatar[j].Slot })
	kills, err := s.allKills(0)
	if err != nil {
		return nil, err
	}
	for _, kill := range kills {
		if kill.KillerCharID == c.ID {
			p.UniqueKills++
		}
	}
	if s.src.Online != nil {
		p.Online = s.src.Online(c.ID)
	}
	return p, nil
}

// equipmentSlots are the worn sockets 0..12 a profile shows.
const equipmentSlots = 13

/*
================
rules

P9: the boot rules plus the reloadable Server Missions setting.
================
*/
func (s *Service) rules(*http.Request) (any, error) {
	out := s.src.Rules
	if s.src.MissionRule != nil {
		// Cap the slice so concurrent readers never write to shared storage.
		out.Rules = append(out.Rules[:len(out.Rules):len(out.Rules)], s.src.MissionRule())
	}
	if out.Rules == nil {
		out.Rules = []Rule{}
	}
	if out.Deviations == nil {
		out.Deviations = []Deviation{}
	}
	return out, nil
}

/*
================
boundedInt

A query integer in 1..max, def when absent.
================
*/
func boundedInt(text string, def, max int) (int, error) {
	if text == "" {
		return def, nil
	}
	n, err := strconv.Atoi(text)
	if err != nil || n < 1 || n > max {
		return 0, errBadRequest
	}
	return n, nil
}

/*
================
wornItem

One worn row as the profile shows it: the socket, the reference, and what
the item tooltip prints from the item itself. Durability goes out only for
an item whose reference has some: native counts an item as razed only when
its reference carries durability and the instance reads 0 (the equip gate
at client 0x00789cc7, action/requirements.go), so a quiver of arrows at 0 is not
broken.
================
*/
func (s *Service) wornItem(row domain.InventoryRow) WornItem {
	item := WornItem{Slot: row.Slot, RefItemID: row.RefObjID, Plus: row.Plus}
	if s.src.HasDurability == nil || s.src.HasDurability(row.RefObjID) {
		durability := row.Durability
		item.Durability = &durability
	}
	if row.VarianceBits != "" && row.VarianceBits != "0" {
		item.Variance = row.VarianceBits
	}
	for _, v := range row.MagicOptions {
		item.MagicOptions = append(item.MagicOptions, strconv.FormatUint(v, 10))
	}
	return item
}
