/*
===========================================================================

siegeobjecthostility_test.go - the siege-object rule toward a player (#4969)

A guard or tablet monster of guild 7 (in a union with guild 9; guild 8 is
at guild war with 7) judges one player under every guild relation, at
fortress war and in peace.

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/guildwar"
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/world/fortress"
)

/*
================
siegeUnionStore

One stored union: guilds 7 and 9.
================
*/
type siegeUnionStore struct{ domain.AllianceStore }

/*
================
Alliances
================
*/
func (siegeUnionStore) Alliances(string) ([]domain.AllianceRecord, error) {
	return []domain.AllianceRecord{{AllianceID: 1, Guilds: [8]int64{7, 9}}}, nil
}

/*
================
TestSiegeObjectHostileToPlayer
================
*/
func TestSiegeObjectHostileToPlayer(t *testing.T) {
	const ownerGuild = 7
	for _, tc := range []struct {
		name     string
		war      bool
		guild    int64 // zero: guildless
		murderer bool
		body     bool
		owner    uint32
		want     bool
	}{
		{name: "war enemy guild", war: true, guild: 8, body: true, owner: ownerGuild, want: true},
		{name: "war guildless", war: true, body: true, owner: ownerGuild, want: true},
		{name: "war own guild", war: true, guild: 7, body: true, owner: ownerGuild},
		{name: "war union guild", war: true, guild: 9, body: true, owner: ownerGuild},
		{name: "war body refused", war: true, guild: 8, owner: ownerGuild},
		{name: "war no owner guild", war: true, guild: 8, body: true},
		{name: "peace plain player", guild: 10, body: true, owner: ownerGuild},
		{name: "peace murderer", guild: 10, murderer: true, owner: ownerGuild, want: true},
		{name: "peace guild war", guild: 8, owner: ownerGuild, want: true},
		{name: "peace union murderer", guild: 9, murderer: true, owner: ownerGuild},
		{name: "peace own guild murderer", guild: 7, murderer: true, owner: ownerGuild},
		{name: "peace no owner guild", guild: 8, murderer: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, _, _, player := newPvpPair(t)
			var err error
			if rt.GuildWars, err = guildwar.New(testDivision, warRelationStore{}); err != nil {
				t.Fatal(err)
			}
			rt.Unions = union.New()
			if err := rt.Unions.Restore(testDivision, siegeUnionStore{}); err != nil {
				t.Fatal(err)
			}
			rt.Fortresses = fortress.New([]fortress.Catalog{{ID: 1}})
			if tc.war {
				rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
			}
			player.GuildID = nil
			if tc.guild != 0 {
				player.GuildID = testInt64(tc.guild)
			}
			player.PK = nil
			if tc.murderer {
				player.PK = &domain.PKRecord{Penalty: 10}
			}
			gid := enterworld.ObjectIDForCharacter(player)
			if got := rt.SiegeObjectHostile(testDivision, tc.owner, gid, tc.body); got != tc.want {
				t.Fatalf("hostile = %v, want %v", got, tc.want)
			}
		})
	}
}
