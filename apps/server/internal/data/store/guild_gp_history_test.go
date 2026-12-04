/*
===========================================================================

guild_gp_history_test.go - every GP debit records its spend in the
guild's history (v1.696, #3917)

One file per spender family: the doors that debit inside their own
commit (level-up, mercenary attribute, fortress staff, fortress forge)
record with the debit, and RecordGuildGPSpend serves the callers whose
debit another door committed. A refused or refunded spend records
nothing, and dissolution takes the history with the guild.

===========================================================================
*/
package store

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/fortress"
)

/*
================
gpHistoryOf
================
*/
func gpHistoryOf(s *Store, guildID int64) []domain.GuildGPHistoryEntry {
	return s.Guilds().GuildGPHistory(testDivision, guildID)
}

/*
================
TestGuildLevelUpRecordsAGrowthSpend

Levelling 2 to 3 spends 50,400 GP: the spend lands in the history as a
growth entry naming the master, and it is still there after a reopen.
================
*/
func TestGuildLevelUpRecordsAGrowthSpend(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	clock := newTestClock()
	s := openTest(t, dir, clock)
	leader := guildTestCharacter("growthmaster")
	member := guildTestCharacter("growthhelper")
	for _, character := range []*domain.Character{leader, member} {
		if err := s.CreateCharacter(testDivision, "test-account", character); err != nil {
			t.Fatal(err)
		}
	}
	guildID, _, _ := seedTestGuild(t, s, leader, member)
	gold := int64(9000100)
	if !s.UpdateCharacters([]*domain.Character{leader}, "fixture-gold", func() bool { leader.Gold = &gold; return true }) {
		t.Fatal("fixture gold refused")
	}
	if !updateTestGuild(s, leader.ID, "fixture-gp", func(g domain.GuildRecord, m []domain.GuildMemberRecord) (domain.GuildRecord, []domain.GuildMemberRecord) {
		g.GP = 60000
		return g, m
	}) {
		t.Fatal("fixture GP refused")
	}
	if _, refusal := s.Guilds().LevelUpGuildAs(testDivision, leader.ID); refusal.Refused() {
		t.Fatalf("level up refused: %v", refusal)
	}
	history := gpHistoryOf(s, guildID)
	if len(history) != 1 {
		t.Fatalf("history holds %d entries, want 1", len(history))
	}
	entry := history[0]
	if entry.Category != domain.GuildGPHistoryGrowth || entry.Amount != 50400 ||
		entry.CharacterID != leader.ID || entry.Name != leader.Name {
		t.Fatalf("growth entry = %+v", entry)
	}
	s.Close()
	reopened := openTest(t, dir, clock)
	if got := gpHistoryOf(reopened, guildID); len(got) != 1 || got[0] != entry {
		t.Fatalf("reopened history = %+v", got)
	}
}

/*
================
TestRecordGuildGPSpendRoundTrips

The generic door: an unknown guild records nothing and answers false;
105 spends against a real guild keep the newest 100, and the trimming
survives a reopen.
================
*/
func TestRecordGuildGPSpendRoundTrips(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	clock := newTestClock()
	s := openTest(t, dir, clock)
	spend := domain.GuildGPHistoryEntry{
		CharacterID: 7, Name: "Spender", Amount: 1,
		Category: domain.GuildGPHistoryItemBuy, AtMs: 1}
	if s.Guilds().RecordGuildGPSpend(testDivision, 424242, spend) {
		t.Fatal("a spend against no guild was recorded")
	}
	leader := guildTestCharacter("roundmaster")
	member := guildTestCharacter("roundmember")
	for _, character := range []*domain.Character{leader, member} {
		if err := s.CreateCharacter(testDivision, "test-account", character); err != nil {
			t.Fatal(err)
		}
	}
	guildID, _, _ := seedTestGuild(t, s, leader, member)
	for index := 1; index <= 105; index++ {
		spend.Amount = uint32(index)
		// Inside the thirty-day window around the test clock, as a
		// live shard's stamps would be: the read hides older spends.
		spend.AtMs = 1_700_000_000_000 + int64(index)
		if !s.Guilds().RecordGuildGPSpend(testDivision, guildID, spend) {
			t.Fatalf("spend %d refused", index)
		}
	}
	history := gpHistoryOf(s, guildID)
	if len(history) != domain.GuildGPHistoryRows {
		t.Fatalf("history holds %d entries, want the cap %d", len(history), domain.GuildGPHistoryRows)
	}
	if history[0].Amount != 105 || history[len(history)-1].Amount != 6 {
		t.Fatalf("kept spends run %d..%d, want 105..6", history[0].Amount, history[len(history)-1].Amount)
	}
	s.Close()
	reopened := openTest(t, dir, clock)
	got := gpHistoryOf(reopened, guildID)
	if len(got) != len(history) || got[0] != history[0] || got[len(got)-1] != history[len(history)-1] {
		t.Fatalf("reopened history runs %+v..%+v", got[0], got[len(got)-1])
	}
}

/*
================
TestGuildGPHistoryLoadPrunesSpendsPastTheWindow

A spend older than thirty days falls off as the store loads, even
though no newer spend landed to prune it: the window applies at the
load, the way the reference read loads (UsedTime >= GETDATE() - 30).
================
*/
func TestGuildGPHistoryLoadPrunesSpendsPastTheWindow(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	clock := newTestClock()
	s := openTest(t, dir, clock)
	leader := guildTestCharacter("windowmaster")
	member := guildTestCharacter("windowmember")
	for _, character := range []*domain.Character{leader, member} {
		if err := s.CreateCharacter(testDivision, "test-account", character); err != nil {
			t.Fatal(err)
		}
	}
	guildID, _, _ := seedTestGuild(t, s, leader, member)
	aged := domain.GuildGPHistoryEntry{
		CharacterID: leader.ID, Name: leader.Name, Amount: 10,
		Category: domain.GuildGPHistoryEtc, AtMs: 1_700_000_000_000 - domain.GuildGPHistoryWindowMs - 1}
	if !s.Guilds().RecordGuildGPSpend(testDivision, guildID, aged) {
		t.Fatal("aged spend refused")
	}
	s.Close()
	reopened := openTest(t, dir, clock)
	if got := gpHistoryOf(reopened, guildID); len(got) != 0 {
		t.Fatalf("reopened history answers %d spends past the window, want 0", len(got))
	}
	fresh := aged
	fresh.AtMs = 1_700_000_000_000
	if !reopened.Guilds().RecordGuildGPSpend(testDivision, guildID, fresh) {
		t.Fatal("fresh spend refused")
	}
	if got := gpHistoryOf(reopened, guildID); len(got) != 1 || got[0] != fresh {
		t.Fatalf("history = %+v, want only the fresh spend", got)
	}
}

/*
================
TestDissolvedGuildLosesItsGPHistory

The history is the guild's own record: dissolving the guild deletes
it, and a reopen does not bring it back.
================
*/
func TestDissolvedGuildLosesItsGPHistory(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	clock := newTestClock()
	s := openTest(t, dir, clock)
	leader := guildTestCharacter("gonemaster")
	member := guildTestCharacter("gonemember")
	for _, character := range []*domain.Character{leader, member} {
		if err := s.CreateCharacter(testDivision, "test-account", character); err != nil {
			t.Fatal(err)
		}
	}
	guildID, _, _ := seedTestGuild(t, s, leader, member)
	if !s.Guilds().RecordGuildGPSpend(testDivision, guildID, domain.GuildGPHistoryEntry{
		CharacterID: leader.ID, Name: leader.Name, Amount: 10,
		Category: domain.GuildGPHistoryEtc, AtMs: 1_700_000_000_000}) {
		t.Fatal("spend refused")
	}
	if got := gpHistoryOf(s, guildID); len(got) != 1 {
		t.Fatalf("history holds %d entries, want 1", len(got))
	}
	if _, refusal := s.Guilds().DissolveGuildAs(testDivision, leader.ID, false); refusal.Refused() {
		t.Fatalf("dissolve refused: %v", refusal)
	}
	if got := gpHistoryOf(s, guildID); len(got) != 0 {
		t.Fatalf("dissolved guild kept %d entries", len(got))
	}
	s.Close()
	reopened := openTest(t, dir, clock)
	if got := gpHistoryOf(reopened, guildID); len(got) != 0 {
		t.Fatalf("reopened store revived %d entries", len(got))
	}
}

/*
================
TestFortressStaffHireRecordsAnNPCEmploymentSpend

Hiring the aide charges the guild's points: the history gains one NPC
employment entry for the hiring master.
================
*/
func TestFortressStaffHireRecordsAnNPCEmploymentSpend(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	clock := newTestClock()
	s := openTest(t, dir, clock)
	leader := guildTestCharacter("staffmaster")
	member := guildTestCharacter("staffmember")
	for _, character := range []*domain.Character{leader, member} {
		if err := s.CreateCharacter(testDivision, "test-account", character); err != nil {
			t.Fatal(err)
		}
	}
	guildID, _, _ := seedTestGuild(t, s, leader, member)
	a := fortress.New([]fortress.Catalog{{ID: 1}})
	if err := a.Restore(testDivision, s.Fortresses()); err != nil {
		t.Fatal(err)
	}
	a.Occupy(testDivision, 1, guildID)
	gold := int64(90000)
	if !s.UpdateCharacters([]*domain.Character{leader}, "hire-fixture", func() bool { leader.Gold = &gold; return true }) {
		t.Fatal("fixture gold refused")
	}
	if !updateTestGuild(s, leader.ID, "hire-fixture", func(g domain.GuildRecord, m []domain.GuildMemberRecord) (domain.GuildRecord, []domain.GuildMemberRecord) {
		g.GP = 9000
		return g, m
	}) {
		t.Fatal("fixture GP refused")
	}
	if code, err := a.HireStaff(testDivision, 1, leader.ID, 1); err != nil || code != 0 {
		t.Fatalf("hire: %d %v", code, err)
	}
	history := gpHistoryOf(s, guildID)
	if len(history) != 1 {
		t.Fatalf("history holds %d entries, want 1", len(history))
	}
	entry := history[0]
	if entry.Category != domain.GuildGPHistoryNPCEmployment || entry.Amount != domain.FortressStaffGP ||
		entry.CharacterID != leader.ID || entry.Name != leader.Name {
		t.Fatalf("employment entry = %+v", entry)
	}
	s.Close()
	reopened := openTest(t, dir, clock)
	if got := gpHistoryOf(reopened, guildID); len(got) != 1 || got[0] != entry {
		t.Fatalf("reopened history = %+v", got)
	}
}

/*
================
TestFortressItemForgeStartRecordsAnItemCreateSpend

Starting a paid smith order records an item creation entry; a refused
start records nothing, and neither does a start that charges no points.
================
*/
func TestFortressItemForgeStartRecordsAnItemCreateSpend(t *testing.T) {
	t.Parallel()
	s, a, leader, member, guildID := forgeFixture(t, t.TempDir())
	order := domain.FortressItemForgeRecord{FortressID: 1, ItemRefID: 19227, Count: 10, StartedAtMs: 1000, EndsAtMs: 601000}
	start := func(gp uint32) uint8 {
		t.Helper()
		code, err := a.StartItemForge(testDivision, forgeTestSmith,
			domain.FortressItemForgeStart{Forge: order, ActorID: member.ID, Role: 0x08, Gold: 324170, GP: gp})
		if err != nil {
			t.Fatal(err)
		}
		return code
	}
	setForgeRole(t, s, leader, member, 0x10, 500)
	if code := start(500); code != domain.FortressForgeErrRole {
		t.Fatalf("trainer role on the smith: %#x", code)
	}
	if got := gpHistoryOf(s, guildID); len(got) != 0 {
		t.Fatalf("a refused start recorded %d entries", len(got))
	}
	setForgeRole(t, s, leader, member, 0x08, 500)
	gold := int64(400000)
	if !s.UpdateCharacters([]*domain.Character{member}, "forge-fixture", func() bool { member.Gold = &gold; return true }) {
		t.Fatal("fixture gold refused")
	}
	if code := start(500); code != 0 {
		t.Fatalf("start: %#x", code)
	}
	history := gpHistoryOf(s, guildID)
	if len(history) != 1 {
		t.Fatalf("history holds %d entries, want 1", len(history))
	}
	entry := history[0]
	if entry.Category != domain.GuildGPHistoryItemCreate || entry.Amount != 500 ||
		entry.CharacterID != member.ID || entry.Name != member.Name {
		t.Fatalf("creation entry = %+v", entry)
	}

	plain, plainAuthority, plainLeader, plainMember, plainGuildID := forgeFixture(t, t.TempDir())
	setForgeRole(t, plain, plainLeader, plainMember, 0x08, 0)
	plainGold := int64(400000)
	if !plain.UpdateCharacters([]*domain.Character{plainMember}, "forge-fixture", func() bool { plainMember.Gold = &plainGold; return true }) {
		t.Fatal("fixture gold refused")
	}
	code, err := plainAuthority.StartItemForge(testDivision, forgeTestSmith,
		domain.FortressItemForgeStart{Forge: order, ActorID: plainMember.ID, Role: 0x08, Gold: 324170, GP: 0})
	if err != nil || code != 0 {
		t.Fatalf("points-free start: %#x %v", code, err)
	}
	if got := gpHistoryOf(plain, plainGuildID); len(got) != 0 {
		t.Fatalf("a points-free start recorded %d entries", len(got))
	}
}

/*
================
TestMercenaryAttributePurchaseRecordsAMiscSpend

The mercenary attribute has no closer v1.696 category than misc: the
purchase records one such entry for the buying master.
================
*/
func TestMercenaryAttributePurchaseRecordsAMiscSpend(t *testing.T) {
	t.Parallel()
	s := openTest(t, t.TempDir(), newTestClock())
	leader := guildTestCharacter("mercmaster")
	member := guildTestCharacter("mercmember")
	for _, character := range []*domain.Character{leader, member} {
		if err := s.CreateCharacter(testDivision, "test-account", character); err != nil {
			t.Fatal(err)
		}
	}
	guildID, _, _ := seedTestGuild(t, s, leader, member)
	if !updateTestGuild(s, leader.ID, "merc-fixture", func(g domain.GuildRecord, m []domain.GuildMemberRecord) (domain.GuildRecord, []domain.GuildMemberRecord) {
		g.Level = 4
		g.GP = 60000
		return g, m
	}) {
		t.Fatal("fixture guild refused")
	}
	gold := int64(600000)
	if !s.UpdateCharacters([]*domain.Character{leader}, "merc-fixture", func() bool { leader.Gold = &gold; return true }) {
		t.Fatal("fixture gold refused")
	}
	if _, code := s.Guilds().(domain.MercenaryStore).PurchaseMercenaryAttribute(testDivision, leader.ID, 1); code != 0 {
		t.Fatalf("purchase answered %#x", code)
	}
	history := gpHistoryOf(s, guildID)
	if len(history) != 1 {
		t.Fatalf("history holds %d entries, want 1", len(history))
	}
	entry := history[0]
	if entry.Category != domain.GuildGPHistoryEtc || entry.Amount != 50000 ||
		entry.CharacterID != leader.ID || entry.Name != leader.Name {
		t.Fatalf("misc entry = %+v", entry)
	}
}
