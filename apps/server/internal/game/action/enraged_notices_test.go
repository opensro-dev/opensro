/*
===========================================================================

enraged_notices_test.go - an Enraged unique's ranking in the chat

The event hears every ranked death's lines (a party by its leader, a
player alone by name, each with its share of all the damage) and an
empty ranking when nobody ranked; every beneficiary is told its rank,
its share, the honor it was actually credited and the reservation,
once, after the honor is paid.

===========================================================================
*/
package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/social/party"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// noticeTestUnique is the fixture unique's name, its build first.
	noticeTestUnique = "[STR] Enraged Tiger Girl"
)

/*
================
rankingHeard

Installs a ranking hook on the fixture and returns what it heard.
================
*/
func rankingHeard(f *enragedFixture) *[]EnragedRanking {
	heard := &[]EnragedRanking{}
	f.rt.EnragedUniqueRanked = func(r EnragedRanking) { *heard = append(*heard, r) }
	return heard
}

/*
================
formKillerParty

The killer leads a party with the rival, both past the tenure.
================
*/
func formKillerParty(t *testing.T, f *enragedFixture) uint64 {
	t.Helper()
	registry := party.NewRegistry()
	registry.Now = func() int64 { return f.clock.NowMs() - 120_000 }
	if _, refusal := registry.Form(testDivision, party.Member{MemberID: f.gid(f.killer), Name: f.killer.Name},
		party.Member{MemberID: f.gid(f.rival), Name: f.rival.Name}, 0); refusal != "" {
		t.Fatal(refusal)
	}
	snapshot := registry.RewardSnapshots(testDivision)[0]
	f.rt.RewardParties = func(string) []RewardParty {
		p := RewardParty{Order: snapshot.ObjectOrder, Options: snapshot.OptionBits, Key: snapshot.Key,
			LeaderID: snapshot.LeaderID, JoinedAtMs: snapshot.JoinedAtMs}
		for _, m := range snapshot.Members {
			p.Members = append(p.Members, m.MemberID)
		}
		return []RewardParty{p}
	}
	return snapshot.Key
}

/*
================
noticesTo

Every chat notice queued for one character, as payloads.
================
*/
func noticesTo(rt *Runtime, characterID int64) [][]byte {
	var out [][]byte
	for _, batch := range rt.monsterLegRecipients {
		if batch.OnlyCharacterID != characterID {
			continue
		}
		for _, frame := range batch.Frames {
			if frame.Opcode == chat.OpChatBroadcast {
				out = append(out, frame.Payload)
			}
		}
	}
	return out
}

/*
================
TestEnragedRankingReachesTheEvent
================
*/
func TestEnragedRankingReachesTheEvent(t *testing.T) {
	f := enragedHonorFixture(t)
	heard := rankingHeard(f)
	f.settleRivalFirst()
	if len(*heard) != 1 {
		t.Fatalf("the event heard %d rankings", len(*heard))
	}
	got := (*heard)[0]
	want := []string{"1. Rival — 90.0%", "2. " + f.killer.Name + " — 10.0%"}
	if got.Division != testDivision || got.Gid != f.mob.Gid || len(got.Lines) != 2 || got.Lines[0] != want[0] || got.Lines[1] != want[1] {
		t.Fatalf("ranking = %+v, want %q", got, want)
	}
}

/*
================
TestEnragedRankingNamesAPartyByItsLeader
================
*/
func TestEnragedRankingNamesAPartyByItsLeader(t *testing.T) {
	f := enragedHonorFixture(t)
	heard := rankingHeard(f)
	key := formKillerParty(t, f)
	f.settle([]simulation.EnragedTally{{Entry: simulation.EnragedEntry{Party: key}, Damage: 900, FirstHitMs: 1,
		ByCredit: map[uint32]uint64{f.gid(f.rival): 900}}})
	want := "1. " + f.killer.Name + "'s Party — 100.0%"
	if len(*heard) != 1 || len((*heard)[0].Lines) != 1 || (*heard)[0].Lines[0] != want {
		t.Fatalf("ranking = %+v, want %q", *heard, want)
	}
}

/*
================
TestEnragedRankingReportsNobodyRanked

An answered death nobody is eligible for still reaches the event, with
no line, so the event never waits for it.
================
*/
func TestEnragedRankingReportsNobodyRanked(t *testing.T) {
	f := enragedHonorFixture(t)
	heard := rankingHeard(f)
	f.settle([]simulation.EnragedTally{{Entry: simulation.EnragedEntry{Solo: 0xABCDEF}, Damage: 900, FirstHitMs: 1,
		ByCredit: map[uint32]uint64{0xABCDEF: 900}}})
	if len(*heard) != 1 || len((*heard)[0].Lines) != 0 {
		t.Fatalf("ranking = %+v, want one empty ranking", *heard)
	}
}

/*
================
TestEnragedNoticeTellsEachBeneficiary

Each beneficiary is told its rank, share, credited honor and the
reservation once; a repeated payment tells nobody again.
================
*/
func TestEnragedNoticeTellsEachBeneficiary(t *testing.T) {
	f := enragedHonorFixture(t)
	f.mob.Ref.Name = noticeTestUnique
	f.rt.HonorAwards = &fakeHonorAwards{}
	out := f.settleRivalFirst()
	again := out
	again.uniqueHonor = append([]killHonorPlan(nil), out.uniqueHonor...)
	f.rt.payNasrunUniqueHonor(f.killer, &out, f.clock.NowMs())
	f.rt.payNasrunUniqueHonor(f.killer, &again, f.clock.NowMs())
	rival := chat.EncodeChatNotice("[Enraged Tiger Girl] You ranked #1 with 90.0% of total damage. You earned 6 Honor Points. Loot reserved for 2 minutes.")
	killer := chat.EncodeChatNotice("[Enraged Tiger Girl] You ranked #2 with 10.0% of total damage. You earned 4 Honor Points. Loot reserved for 2 minutes.")
	if got := noticesTo(f.rt, f.rival.ID); len(got) != 1 || !bytes.Equal(got[0], rival) {
		t.Fatalf("rival notices = %d, want the rank 1 line once", len(got))
	}
	if got := noticesTo(f.rt, f.killer.ID); len(got) != 1 || !bytes.Equal(got[0], killer) {
		t.Fatalf("killer notices = %d, want the rank 2 line once", len(got))
	}
}

/*
================
TestEnragedNoticeWithoutActivityHonor

With Activity Honor off the notice names no honor; a party member is
told its party's rank.
================
*/
func TestEnragedNoticeWithoutActivityHonor(t *testing.T) {
	f := enragedHonorFixture(t)
	f.mob.Ref.Name = noticeTestUnique
	key := formKillerParty(t, f)
	out := f.settle([]simulation.EnragedTally{{Entry: simulation.EnragedEntry{Party: key}, Damage: 900, FirstHitMs: 1,
		ByCredit: map[uint32]uint64{f.gid(f.rival): 900}}})
	f.rt.payNasrunUniqueHonor(f.killer, &out, f.clock.NowMs())
	want := chat.EncodeChatNotice("[Enraged Tiger Girl] Your party ranked #1 with 100.0% of total damage. Loot reserved for 2 minutes.")
	for _, c := range []int64{f.killer.ID, f.rival.ID} {
		if got := noticesTo(f.rt, c); len(got) != 1 || !bytes.Equal(got[0], want) {
			t.Fatalf("character %d notices = %d, want the party line once", c, len(got))
		}
	}
}

/*
================
cappedAwards

An honor engine whose daily cap leaves one point of every award.
================
*/
type cappedAwards struct {
	fakeHonorAwards
}

/*
================
cappedAwards.Award
================
*/
func (*cappedAwards) Award(honor.Award) (honor.AwardResult, error) {
	return honor.AwardResult{Granted: 1, Capped: true}, nil
}

/*
================
TestEnragedNoticeTellsTheCreditedHonor

A capped award is told as credited, with the cap named.
================
*/
func TestEnragedNoticeTellsTheCreditedHonor(t *testing.T) {
	f := enragedHonorFixture(t)
	f.mob.Ref.Name = noticeTestUnique
	f.rt.HonorAwards = &cappedAwards{}
	out := f.settleRivalFirst()
	f.rt.payNasrunUniqueHonor(f.killer, &out, f.clock.NowMs())
	want := chat.EncodeChatNotice("[Enraged Tiger Girl] You ranked #1 with 90.0% of total damage. You earned 1 Honor Points (daily cap reached). Loot reserved for 2 minutes.")
	if got := noticesTo(f.rt, f.rival.ID); len(got) != 1 || !bytes.Equal(got[0], want) {
		t.Fatalf("rival notices = %d, want the capped line", len(got))
	}
}
