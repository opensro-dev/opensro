package publicstats

import (
	"maps"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/title"
	"opensro.online/server/internal/platform/pvprating"
	"slices"
	"testing"
	"time"
)

// --- Closed month, ties, hidden accounts, absent names and played PvP modes. ---
func TestPodiumPublicWinners(t *testing.T) {
	jan := time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC)
	s := New(Sources{
		Now: func() time.Time { return jan },
		Characters: func() []*domain.Character {
			return []*domain.Character{
				{ID: 1, Name: "Alpha"}, {ID: 2, Name: "Bravo"}, {ID: 3, Name: "Cora", PublicHidden: true}, {ID: 4, Name: "Delta"},
			}
		},
		MonthlyKills: func(start, end int64) ([]domain.UniqueKill, error) {
			if start != jan.AddDate(0, -1, 0).UnixMilli() || end != jan.UnixMilli() {
				t.Fatal("wrong boundaries")
			}
			return []domain.UniqueKill{{KillerCharID: 1}, {KillerCharID: 2}, {KillerCharID: 3}, {KillerCharID: 3}}, nil
		},
		PvpBoard: func(mode int) []pvprating.Rating {
			return []pvprating.Rating{{CharacterID: 3, Wins: 10}, {CharacterID: 2, Wins: 1}}
		},
	})
	a, err := s.Podium([]string{"Alpha", "Cora", "Bravo", "Delta"})
	if err != nil {
		t.Fatal(err)
	}
	want := title.Awards{}
	want.Add(1, title.MonthChampion, 1)
	want.Add(2, title.MonthChampion, 1)
	want.Add(1, title.Bugs, 1)
	want.Add(2, title.Bugs, 3)
	want.Add(2, title.Duel, 1)
	want.Add(2, title.Pairs, 1)
	if len(a) != len(want) || !slices.Equal(a[1], want[1]) || !slices.Equal(a[2], want[2]) {
		t.Fatalf("got %#v want %#v", a, want)
	}
}

// --- The master leads, members defend; hidden members and other guilds get nothing. ---
func TestFortressOwnersEarnTitles(t *testing.T) {
	fortresses := []FortressEntry{{Town: "jangan", Owner: "Silk", OwnerID: 5}, {Town: "hotan"}}
	s := New(Sources{
		Characters: func() []*domain.Character {
			return []*domain.Character{
				{ID: 1, Name: "Alpha"}, {ID: 2, Name: "Bravo"}, {ID: 3, Name: "Cora", PublicHidden: true}, {ID: 4, Name: "Delta"},
			}
		},
		Fortresses: func() []FortressEntry { return fortresses },
		Guilds: func() []GuildEntry {
			return []GuildEntry{
				{ID: 5, Name: "Silk", Members: []GuildEntryMember{{CharID: 1}, {CharID: 2, Grade: 10}, {CharID: 3, Grade: 10}}},
				{ID: 6, Name: "Road", Members: []GuildEntryMember{{CharID: 4}}},
			}
		},
	})
	check := func(want title.Awards) {
		t.Helper()
		a := title.Awards{}
		s.mu.Lock()
		defer s.mu.Unlock()
		s.awardFortresses(s.loadRoster(), a)
		if !maps.EqualFunc(a, want, slices.Equal[[]uint32]) {
			t.Fatalf("got %#v want %#v", a, want)
		}
	}
	want := title.Awards{}
	want.Add(1, title.JanganFortress, title.FortressLord)
	want.Add(2, title.JanganFortress, title.FortressDefender)
	check(want)
	fortresses = []FortressEntry{{Town: "jangan", Owner: "Road", OwnerID: 6}}
	want = title.Awards{}
	want.Add(4, title.JanganFortress, title.FortressLord)
	check(want)
	fortresses = []FortressEntry{{Town: "jangan"}}
	check(title.Awards{})
}
