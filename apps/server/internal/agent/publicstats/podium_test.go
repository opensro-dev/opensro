package publicstats

import (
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
