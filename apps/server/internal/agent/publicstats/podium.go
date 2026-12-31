// Cosmetic leaderboard awards. Runs outside the world tick on the shared public data.
package publicstats

import (
	"strings"

	"opensro.online/server/internal/game/title"
)

const (
	monthPeriod         = "month"
	previousMonthPeriod = "previous-month"
)

var characterBoards = []struct {
	key   string
	board title.Board
}{
	{rankByGear, title.Gear}, {rankByPK, title.PK}, {rankByTrader, title.Trader},
	{rankByHunter, title.Hunter}, {rankByThief, title.Thief}, {rankByOnline, title.Online},
}

// The fortress boards by the town the public API names a fortress with.
var fortressBoards = map[string]title.Board{
	"jangan": title.JanganFortress, "hotan": title.HotanFortress,
	"bijeokdan": title.BanditFortress, "constantinople": title.ConstantinopleFortress,
}

// --- Resolve a public row through the current roster, never a job alias. ---
func (r roster) award(a title.Awards, name string, b title.Board, place int) {
	c := r.byName[strings.ToLower(name)]
	if c != nil && !c.PublicHidden && c.Name != HiddenName {
		a.Add(c.ID, b, place)
	}
}

// --- Zero-value rows on otherwise empty boards are not achievements. ---
func participated(row RankingRow, b title.Board) bool {
	switch b {
	case title.Gear:
		return row.Gear.Points > 0
	case title.Online:
		return row.OnlineSeconds > 0
	case title.PK:
		return row.PKKills > 0
	default:
		return row.JobLevel > 1 || row.JobExp > 0
	}
}

// --- Use published places, not a second scoring or tie-breaking formula. ---
func (s *Service) awardCharacters(r roster, a title.Awards) error {
	for _, spec := range characterBoards {
		rows, err := s.rankedRows(rankingKey{by: spec.key})
		if err != nil {
			return err
		}
		awardRows(r, a, rows, spec.board)
	}
	return nil
}

// --- Keep the rank even if an earlier row has no qualifying play. ---
func awardRows(r roster, a title.Awards, rows []RankingRow, b title.Board) {
	for _, row := range rows[:min(len(rows), title.PodiumSize)] {
		if participated(row, b) {
			r.award(a, row.Name, b, row.Rank)
		}
	}
}

// --- All tied leaders of the completed month earn the same title for this month. ---
func (s *Service) awardUniques(r roster, a title.Awards) error {
	month, err := s.monthlyBoard(previousMonthPeriod, 0)
	if err != nil {
		return err
	}
	for _, row := range month.Rows {
		if row.Kills != month.Rows[0].Kills {
			break
		}
		r.award(a, row.Name, title.MonthChampion, 1)
	}
	kills, err := s.allKills(0)
	if err != nil {
		return err
	}
	for _, row := range s.rankUniqueKills("all", kills, title.PodiumSize).Rows {
		r.award(a, row.Name, title.Uniques, row.Rank)
	}
	return nil
}

// --- Both ranked modes are independent. Require a played match. ---
func (s *Service) awardDuels(r roster, a title.Awards, mode string, b title.Board) {
	if s.src.PvpBoard == nil {
		return
	}
	rows := s.visibleRatings(r, pvpModes[mode])
	for i, row := range rows[:min(len(rows), title.PodiumSize)] {
		if row.Wins+row.Losses > 0 {
			a.Add(row.CharacterID, b, i+1)
		}
	}
}

// --- Guild power recognizes the current public master, never a hidden member. ---
func (s *Service) awardGuilds(r roster, a title.Awards) {
	rows := powerRows(s.loadGuilds())
	for _, row := range rows[:min(len(rows), title.PodiumSize)] {
		if row.GearPoints > 0 {
			r.award(a, row.Master, title.Guild, row.Rank)
		}
	}
}

// --- A held fortress names its guild's master its lord and every other member a defender. ---
func (s *Service) awardFortresses(r roster, a title.Awards) {
	if s.src.Fortresses == nil || s.src.Guilds == nil {
		return
	}
	held := map[int64][]title.Board{}
	for _, entry := range s.src.Fortresses() {
		if board, ok := fortressBoards[entry.Town]; ok && entry.OwnerID != 0 {
			held[entry.OwnerID] = append(held[entry.OwnerID], board)
		}
	}
	if len(held) == 0 {
		return
	}
	for _, guild := range s.src.Guilds() {
		for _, board := range held[guild.ID] {
			awardHolders(r, a, guild.Members, board)
		}
	}
}

// --- Hidden characters carry no public title, as on every board. ---
func awardHolders(r roster, a title.Awards, members []GuildEntryMember, board title.Board) {
	for _, member := range members {
		c := r.byID[member.CharID]
		if c == nil || c.PublicHidden {
			continue
		}
		rank := title.FortressDefender
		if member.Grade == guildMasterGrade {
			rank = title.FortressLord
		}
		a.Add(c.ID, board, rank)
	}
}

// --- Current combined Job Honor standings use the ledger's private ids. ---
func (s *Service) awardHonor(a title.Awards) error {
	if s.src.JobHonorCurrent == nil {
		return nil
	}
	standings, err := s.src.JobHonorCurrent()
	if err != nil {
		return err
	}
	for _, row := range s.visibleHonorRows(standings, 0) {
		if row.Points > 0 {
			a.Add(row.CharacterID, title.Honor, row.Rank)
		}
	}
	return nil
}

// --- Publish only complete snapshots. The website owns bug report scoring. ---
func (s *Service) Podium(bugs []string) (title.Awards, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	a := title.Awards{}
	r := s.loadRoster()
	if err := s.awardUniques(r, a); err != nil {
		return nil, err
	}
	if err := s.awardCharacters(r, a); err != nil {
		return nil, err
	}
	for i, name := range bugs {
		r.award(a, name, title.Bugs, i+1)
	}
	s.awardDuels(r, a, pvpMode1v1, title.Duel)
	s.awardDuels(r, a, pvpMode2v2, title.Pairs)
	s.awardGuilds(r, a)
	s.awardFortresses(r, a)
	if err := s.awardHonor(a); err != nil {
		return nil, err
	}
	return a, nil
}
