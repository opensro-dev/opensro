/*
===========================================================================

fortress_payment_test.go - the fortress manager's two payers

===========================================================================
*/
package store

import (
	"math"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestSiegeDungeonEntryChargesBothPayersOrNeither

Every short case moves nothing, the exact price empties both payers, and
the refund returns exactly that price.
================
*/
func TestSiegeDungeonEntryChargesBothPayersOrNeither(t *testing.T) {
	t.Parallel()
	price := domain.FortressPrice{Gold: 600_000, GuildPoints: 3_000}
	s := openTest(t, t.TempDir(), newTestClock())
	leader, member := guildTestCharacter("cavemaster"), guildTestCharacter("cavemember")
	for _, character := range []*domain.Character{leader, member} {
		if err := s.CreateCharacter(testDivision, "test-account", character); err != nil {
			t.Fatal(err)
		}
	}
	guildID, _, _ := seedTestGuild(t, s, leader, member)
	door := s.Guilds().(domain.FortressPaymentStore)
	fund := func(gold int64, points uint32) {
		t.Helper()
		if !s.UpdateCharacters([]*domain.Character{member}, "fixture-gold", func() bool { member.Gold = &gold; return true }) ||
			!updateTestGuild(s, leader.ID, "fixture-points", func(g domain.GuildRecord, m []domain.GuildMemberRecord) (domain.GuildRecord, []domain.GuildMemberRecord) {
				g.GP = points
				return g, m
			}) {
			t.Fatal("fixture balances refused")
		}
	}
	want := func(step string, gold int64, points uint32) {
		t.Helper()
		guild, _ := s.Guilds().GuildRecord(testDivision, guildID)
		if *member.Gold != gold || guild.GP != points {
			t.Fatalf("%s: gold %d, points %d; want %d, %d", step, *member.Gold, guild.GP, gold, points)
		}
	}
	for _, tc := range []struct {
		name   string
		gold   int64
		points uint32
		want   domain.FortressPayment
	}{
		{"both short", 0, 0, domain.FortressGoldShort},
		{"gold short", price.Gold - 1, price.GuildPoints, domain.FortressGoldShort},
		{"points short", price.Gold, price.GuildPoints - 1, domain.FortressPointsShort},
	} {
		fund(tc.gold, tc.points)
		if _, got := door.PayFortressService(testDivision, member.ID, domain.FortressServiceDungeon, price); got != tc.want {
			t.Fatalf("%s answered %d, want %d", tc.name, got, tc.want)
		}
		want(tc.name, tc.gold, tc.points)
	}
	if _, got := door.PayFortressService(testDivision, member.ID+1000, domain.FortressServiceDungeon, price); got != domain.FortressPaymentRefused {
		t.Fatalf("an unknown entrant answered %d, want refused", got)
	}

	fund(price.Gold, price.GuildPoints)
	snapshot, got := door.PayFortressService(testDivision, member.ID, domain.FortressServiceDungeon, price)
	if got != domain.FortressPaid || snapshot.Guild.ID != guildID || len(snapshot.Members) != 2 {
		t.Fatalf("paid entry = %+v, %d", snapshot, got)
	}
	want("paid", 0, 0)
	if !door.RefundFortressService(testDivision, member.ID, domain.FortressServiceDungeon, price) {
		t.Fatal("refund refused")
	}
	want("refunded", price.Gold, price.GuildPoints)

	fund(0, math.MaxUint32)
	if door.RefundFortressService(testDivision, member.ID, domain.FortressServiceDungeon, price) {
		t.Fatal("a refund past the points limit was accepted")
	}
	want("refused refund", 0, math.MaxUint32)
}
