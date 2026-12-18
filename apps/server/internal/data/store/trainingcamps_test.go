/*
===========================================================================

trainingcamps_test.go - the training-camp door: opening, admission,
notice authority and persistence

===========================================================================
*/
package store

import (
	"reflect"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
)

/*
================
openTestCamp

The master's camp opened at the NPC with no fee and the lowest level floor,
so a test reaches admission without staging gold or levels.
================
*/
func openTestCamp(t *testing.T, s *Store, master *domain.Character) domain.TrainingCampRecord {
	t.Helper()
	opened, refusal := s.TrainingCamps().OpenCamp(testDivision, domain.TrainingCampOpening{MasterCharID: master.ID, MinLevel: 1, KeeperInReach: true})
	if refusal != domain.TrainingCampOpenAccepted {
		t.Fatalf("open camp refused: %d", refusal)
	}
	return opened.Camp
}

/*
================
TestTrainingCampNoticeAuthorityAndPersistence
================
*/
func TestTrainingCampNoticeAuthorityAndPersistence(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTest(t, dir, clock)
	master, student, outsider := guildTestCharacter("noticemaster"), guildTestCharacter("notestudent"), guildTestCharacter("noteoutsider")
	for _, c := range []*domain.Character{master, student, outsider} {
		if err := s.CreateCharacter(testDivision, "test-account", c); err != nil {
			t.Fatal(err)
		}
	}
	opened := openTestCamp(t, s, master)
	a, ok := s.TrainingCamps().AdmitStudent(testDivision, domain.TrainingCampAdmission{MasterCharID: master.ID, StudentCharID: student.ID, ExpectedCampID: opened.ID, MasterMinLevel: 1, MemberKind: 2, MemberMinLevel: 1, MemberMaxLevel: 140, MemberLimit: 5})
	if !ok {
		t.Fatal("admission failed")
	}
	for _, request := range []struct {
		division     string
		author, camp int64
	}{{testDivision, student.ID, a.Camp.ID}, {testDivision, outsider.ID, a.Camp.ID}, {testDivision, master.ID, a.Camp.ID + 1}, {"other", master.ID, a.Camp.ID}} {
		if _, _, ok := s.TrainingCamps().UpdateNotice(request.division, request.author, request.camp, "unauthorized", "text"); ok {
			t.Fatalf("accepted %+v", request)
		}
	}
	unchanged, _, _ := s.TrainingCamps().Camp(testDivision, a.Camp.ID)
	if unchanged != a.Camp {
		t.Fatal("refusals changed camp")
	}
	camp, members, ok := s.TrainingCamps().UpdateNotice(testDivision, master.ID, a.Camp.ID, "Welcome", "Meet at the gate.\nRésumé")
	if !ok || camp.Subject != "Welcome" || camp.Contents != "Meet at the gate.\nRésumé" || !reflect.DeepEqual(members, a.Members) {
		t.Fatalf("update: %+v %+v %v", camp, members, ok)
	}
	members[0].Kind = 2
	_, live, _ := s.TrainingCamps().Camp(testDivision, a.Camp.ID)
	if !reflect.DeepEqual(live, a.Members) {
		t.Fatal("returned members alias authority")
	}
	s.MutateCharacter(master, "test-delete-pending", func() { master.DeletePending = true })
	if _, _, ok := s.TrainingCamps().UpdateNotice(testDivision, master.ID, a.Camp.ID, "bad", "bad"); ok {
		t.Fatal("delete-pending author accepted")
	}
	s.MutateCharacter(master, "test-restore", func() { master.DeletePending = false })
	s.MutateCharacter(master, "test-notice-death-race", func() { hp := int64(0); master.CurrentHP = &hp })
	if _, _, ok := s.TrainingCamps().UpdateNotice(testDivision, master.ID, a.Camp.ID, "bad", "bad"); ok {
		t.Fatal("dead author committed a notice")
	}
	s.MutateCharacter(master, "test-notice-revive", func() { master.CurrentHP = nil })
	s.Close()
	reopened := openTest(t, dir, clock)
	stored, storedMembers, ok := reopened.TrainingCamps().Camp(testDivision, a.Camp.ID)
	if !ok || stored != camp || !reflect.DeepEqual(storedMembers, a.Members) {
		t.Fatalf("reopened: %+v %+v %v", stored, storedMembers, ok)
	}
}

/*
================
TestTrainingCampDeletionInvariant
================
*/
func TestTrainingCampDeletionInvariant(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	clock := newTestClock()
	s := openTest(t, dir, clock)

	master := guildTestCharacter("campmaster")
	student := guildTestCharacter("campstudent")
	outsider := guildTestCharacter("campoutside")
	for _, c := range []*domain.Character{master, student, outsider} {
		if err := s.CreateCharacter(testDivision, "test-account", c); err != nil {
			t.Fatal(err)
		}
	}
	opened := openTestCamp(t, s, master)
	admission, ok := s.TrainingCamps().AdmitStudent(testDivision, domain.TrainingCampAdmission{
		MasterCharID:   master.ID,
		StudentCharID:  student.ID,
		ExpectedCampID: opened.ID,
		MasterMinLevel: 1,
		MemberKind:     2,
		MemberMinLevel: 1,
		MemberMaxLevel: 140,
		MemberLimit:    5,
	})
	if !ok {
		t.Fatal("initial student admission refused")
	}
	camp := admission.Camp

	stamp := clock.Now().UTC().Format(time.RFC3339)
	if s.ReserveDeletionResult(student, stamp) != DeletionGroupMember || student.DeletePending {
		t.Fatal("training-camp member entered delete-pending state")
	}
	if student.DeletePending {
		t.Fatal("refused reservation mutated the student")
	}
	if !s.ReserveCharacterDeletion(outsider, stamp) {
		t.Fatal("guildless/campless character reservation refused")
	}
	if _, admitted := s.TrainingCamps().AdmitStudent(testDivision, domain.TrainingCampAdmission{
		MasterCharID:   master.ID,
		StudentCharID:  outsider.ID,
		ExpectedCampID: camp.ID,
		MasterMinLevel: 1,
		MemberKind:     2,
		MemberMinLevel: 1,
		MemberMaxLevel: 140,
		MemberLimit:    5,
	}); admitted {
		t.Fatal("delete-pending character joined a training camp")
	}
	s.MutateCharacter(outsider, "delete-restore", func() {
		outsider.DeletePending = false
		outsider.DeleteReservedAt = ""
	})

	// Simulate an impossible pre-invariant record and prove the reaper does
	// not turn it into a dangling MasterCharID.
	s.MutateCharacter(master, "invalid-delete-reserve", func() {
		master.DeletePending = true
		master.DeleteReservedAt = stamp
	})
	clock.Advance(DeleteReservationWindow + time.Hour)
	if reaped := s.ReapMaturedDeletions(); len(reaped) != 0 {
		t.Fatalf("reaped training-camp master(s) %v, want fail-closed none", reaped)
	}
	if gotCamp, gotMembers, ok := s.TrainingCamps().Camp(testDivision, camp.ID); !ok ||
		gotCamp.MasterCharID != master.ID || len(gotMembers) != 2 {
		t.Fatalf("camp after refused reap = %+v members=%+v ok=%v", gotCamp, gotMembers, ok)
	}
	s.MutateCharacter(master, "restore-impossible-reservation", func() {
		master.DeletePending = false
		master.DeleteReservedAt = ""
	})
	s.Close()

	s2 := openTest(t, dir, clock)
	if gotCamp, gotMembers, ok := s2.TrainingCamps().Camp(testDivision, camp.ID); !ok ||
		gotCamp.MasterCharID != master.ID || len(gotMembers) != 2 {
		t.Fatalf("reopened camp = %+v members=%+v ok=%v", gotCamp, gotMembers, ok)
	}
	if got := len(s2.Characters().CharactersForDivision(testDivision)); got != 3 {
		t.Fatalf("reopened live characters = %d, want 3", got)
	}
}

/*
================
TestTrainingCampAdmissionRefusesInvalidAggregateCommands
================
*/
func TestTrainingCampAdmissionRefusesInvalidAggregateCommands(t *testing.T) {
	t.Parallel()
	s := openTest(t, t.TempDir(), newTestClock())
	master := guildTestCharacter("campvalid")
	student := guildTestCharacter("studentvalid")
	for _, character := range []*domain.Character{master, student} {
		if err := s.CreateCharacter(testDivision, "test-account", character); err != nil {
			t.Fatal(err)
		}
	}

	cases := []struct {
		name      string
		admission domain.TrainingCampAdmission
	}{
		{"unknown student", domain.TrainingCampAdmission{MasterCharID: master.ID, StudentCharID: 999, MasterMinLevel: 1, MemberKind: 2, MemberMinLevel: 1, MemberMaxLevel: 140, MemberLimit: 5}},
		{"self admission", domain.TrainingCampAdmission{MasterCharID: master.ID, StudentCharID: master.ID, MasterMinLevel: 1, MemberKind: 2, MemberMinLevel: 1, MemberMaxLevel: 140, MemberLimit: 5}},
		{"invalid master floor", domain.TrainingCampAdmission{MasterCharID: master.ID, StudentCharID: student.ID, MasterMinLevel: 0, MemberKind: 2, MemberMinLevel: 1, MemberMaxLevel: 140, MemberLimit: 5}},
		{"invalid member band", domain.TrainingCampAdmission{MasterCharID: master.ID, StudentCharID: student.ID, MasterMinLevel: 1, MemberKind: 2, MemberMaxLevel: 0, MemberLimit: 5}},
		{"invalid student limit", domain.TrainingCampAdmission{MasterCharID: master.ID, StudentCharID: student.ID, MasterMinLevel: 1, MemberKind: 2, MemberMinLevel: 1, MemberMaxLevel: 140, MemberLimit: 8}},
		{"stale existing camp", domain.TrainingCampAdmission{MasterCharID: master.ID, StudentCharID: student.ID, ExpectedCampID: master.ID + 99, MasterMinLevel: 1, MemberKind: 2, MemberMinLevel: 1, MemberMaxLevel: 140, MemberLimit: 5}},
		// An admission never creates a camp: only OpenCamp does (0x72EC).
		{"campless master", domain.TrainingCampAdmission{MasterCharID: master.ID, StudentCharID: student.ID, MasterMinLevel: 1, MemberKind: 2, MemberMinLevel: 1, MemberMaxLevel: 140, MemberLimit: 5}},
		{"campless master naming its own id", domain.TrainingCampAdmission{MasterCharID: master.ID, StudentCharID: student.ID, ExpectedCampID: master.ID, MasterMinLevel: 1, MemberKind: 2, MemberMinLevel: 1, MemberMaxLevel: 140, MemberLimit: 5}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, ok := s.TrainingCamps().AdmitStudent(testDivision, tc.admission); ok {
				t.Fatal("invalid training-camp admission accepted")
			}
		})
	}
}

/*
================
TestTrainingCampOpenChecksThenBurnsTheFee

The server's camp open check refuses in its order (dead, level, gold, already in a camp, and
last the storage keeper) and changes nothing; an accepted opening burns
the fee, installs the camp and its one master row, books an academy_fee
ledger row, and survives a reopen.
================
*/
func TestTrainingCampOpenChecksThenBurnsTheFee(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTest(t, dir, clock)
	master, other := guildTestCharacter("openmaster"), guildTestCharacter("openother")
	for _, c := range []*domain.Character{master, other} {
		if err := s.CreateCharacter(testDivision, "test-account", c); err != nil {
			t.Fatal(err)
		}
	}
	const fee, floor = 100000, 60
	opening := domain.TrainingCampOpening{MasterCharID: master.ID, MinLevel: floor, Fee: fee, KeeperInReach: true}
	set := func(level, gold, hp int64) {
		s.MutateCharacter(master, "test-open-stage", func() {
			master.Level, master.Gold = &level, &gold
			if hp < 0 {
				master.CurrentHP = nil
			} else {
				master.CurrentHP = &hp
			}
		})
	}
	for _, tc := range []struct {
		name            string
		level, gold, hp int64
		want            domain.TrainingCampOpenRefusal
	}{
		// The dead test comes first, ahead of a level and gold that also fail.
		{"dead", 1, 0, 0, domain.TrainingCampOpenDead},
		{"level", floor - 1, fee, -1, domain.TrainingCampOpenLevel},
		{"gold", floor, fee - 1, -1, domain.TrainingCampOpenGold},
	} {
		set(tc.level, tc.gold, tc.hp)
		if _, refusal := s.TrainingCamps().OpenCamp(testDivision, opening); refusal != tc.want {
			t.Fatalf("%s: refusal %d, want %d", tc.name, refusal, tc.want)
		}
		if _, joined := s.TrainingCamps().CampOfCharacter(testDivision, master.ID); joined {
			t.Fatalf("%s: a refused opening made a camp", tc.name)
		}
		if *master.Gold != tc.gold {
			t.Fatalf("%s: a refused opening moved gold", tc.name)
		}
	}

	set(floor, fee+5, -1)
	opened, refusal := s.TrainingCamps().OpenCamp(testDivision, opening)
	if refusal != domain.TrainingCampOpenAccepted || opened.Gold != 5 || *master.Gold != 5 {
		t.Fatalf("open: %+v refusal %d gold %d", opened, refusal, *master.Gold)
	}
	if opened.Camp.ID != master.ID || opened.Camp.MasterCharID != master.ID ||
		opened.Camp.CreatedAtMs != clock.Now().UnixMilli() ||
		!reflect.DeepEqual(opened.Members, []domain.TrainingCampMemberRecord{{
			CharID:     master.ID,
			Kind:       0,
			JoinedAtMs: clock.Now().UnixMilli(),
			JoinLevel:  floor,
		}}) {
		t.Fatalf("opened camp %+v", opened)
	}
	rows := ledgerRows(t, s)
	last := rows[len(rows)-1]
	if last.charID != master.ID || last.reason != "academy_fee" || last.gold != -fee || last.balance != 5 {
		t.Fatalf("ledger row %+v", last)
	}

	set(floor, 10*fee, -1)
	if _, refusal := s.TrainingCamps().OpenCamp(testDivision, opening); refusal != domain.TrainingCampOpenInCamp {
		t.Fatalf("second opening: refusal %d", refusal)
	}
	if *master.Gold != 10*fee {
		t.Fatal("a refused second opening moved gold")
	}

	// The keeper test runs last: away from the storage keeper a sound
	// candidate is refused without a debit or a camp, and a candidate
	// failing an earlier check still gets that check's answer.
	setOther := func(level, gold int64) {
		s.MutateCharacter(other, "test-open-keeper", func() {
			other.Level, other.Gold = &level, &gold
		})
	}
	setOther(floor, fee)
	away := domain.TrainingCampOpening{MasterCharID: other.ID, MinLevel: floor, Fee: fee}
	if _, refusal := s.TrainingCamps().OpenCamp(testDivision, away); refusal != domain.TrainingCampOpenNoKeeper {
		t.Fatalf("opening away from the keeper: refusal %d", refusal)
	}
	if *other.Gold != fee {
		t.Fatal("the keeper refusal moved gold")
	}
	if _, joined := s.TrainingCamps().CampOfCharacter(testDivision, other.ID); joined {
		t.Fatal("the keeper refusal made a camp")
	}
	setOther(floor-1, fee)
	if _, refusal := s.TrainingCamps().OpenCamp(testDivision, away); refusal != domain.TrainingCampOpenLevel {
		t.Fatalf("short level away from the keeper: refusal %d", refusal)
	}

	s.Close()
	reopened := openTest(t, dir, clock)
	camp, members, ok := reopened.TrainingCamps().Camp(testDivision, opened.Camp.ID)
	if !ok || camp != opened.Camp || !reflect.DeepEqual(members, opened.Members) {
		t.Fatalf("reopened camp %+v %+v %v", camp, members, ok)
	}
}

/*
================
TestTrainingCampHonorLifecycleAndPersistence

Verifies DisbandCamp (7d creation wait, SQLite removal, 7d reopen wait),
LeaveCamp (24h join wait), KickMember (24h join wait, campless vs non-master
refusals, case-insensitive lookup, level-40 kick allowed), Graduate and
CompulsoryGraduate (level-41 floor, 24h join wait, mentor honor points, camp
evaluation points, Top-50 tier rankings, and SpendHonorPoints).
================
*/
func TestTrainingCampHonorLifecycleAndPersistence(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTest(t, dir, clock)

	master := guildTestCharacter("honormaster")
	student1 := guildTestCharacter("honorstud1")
	student2 := guildTestCharacter("honorstud2")
	student3 := guildTestCharacter("honorstud3")
	outsider := guildTestCharacter("honorout")
	for i, c := range []*domain.Character{master, student1, student2, student3, outsider} {
		acct := "test-account"
		if i >= 4 {
			acct = "test-account-2"
		}
		if err := s.CreateCharacter(testDivision, acct, c); err != nil {
			t.Fatal(err)
		}
	}
	setLevel := func(c *domain.Character, lvl int64) {
		s.MutateCharacter(c, "test-level", func() {
			c.Level = &lvl
		})
	}
	setLevel(master, 60)
	setLevel(student1, 10)
	setLevel(student2, 20)
	setLevel(student3, 30)

	now0 := clock.Now().UnixMilli()
	opened, refusal := s.TrainingCamps().OpenCamp(testDivision, domain.TrainingCampOpening{
		MasterCharID:  master.ID,
		MinLevel:      60,
		Fee:           0,
		KeeperInReach: true,
		NowMs:         now0,
	})
	if refusal != domain.TrainingCampOpenAccepted {
		t.Fatalf("open camp refused: %d", refusal)
	}

	// Disband before 7 days (604,800 s, the reference server's disband-wait check) refuses with TrainingCampDisbandWait and remaining seconds.
	disbandEarly := s.TrainingCamps().DisbandCamp(testDivision, master.ID, now0+3600_000)
	if disbandEarly.Refusal != domain.TrainingCampDisbandWait || disbandEarly.RemainingSeconds != 604800-3600 {
		t.Fatalf("early disband = %+v", disbandEarly)
	}

	// Admit three students at levels 10, 20, 30.
	for _, st := range []*domain.Character{student1, student2, student3} {
		if _, ok := s.TrainingCamps().AdmitStudent(testDivision, domain.TrainingCampAdmission{
			MasterCharID:   master.ID,
			StudentCharID:  st.ID,
			ExpectedCampID: opened.Camp.ID,
			MasterMinLevel: 60,
			MemberKind:     2,
			MemberMinLevel: 1,
			MemberMaxLevel: 39,
			MemberLimit:    5,
			NowMs:          now0,
		}); !ok {
			t.Fatalf("admit %s failed", st.Name)
		}
	}

	// Master cannot leave via LeaveCamp; student 3 cannot leave before 24h (the server's leave handler asks its join-cooldown check).
	if res := s.TrainingCamps().LeaveCamp(testDivision, master.ID, now0); res.Refusal != domain.TrainingCampLeaveIsMaster {
		t.Fatalf("master leave = %+v", res)
	}
	if res := s.TrainingCamps().LeaveCamp(testDivision, student3.ID, now0+1000); res.Refusal != domain.TrainingCampLeaveWait24h {
		t.Fatalf("student3 early leave = %+v, want TrainingCampLeaveWait24h", res)
	}
	now24h := now0 + campCompulsoryWaitMs
	leaveRes := s.TrainingCamps().LeaveCamp(testDivision, student3.ID, now24h)
	if leaveRes.Refusal != domain.TrainingCampLeaveAccepted || leaveRes.RemovedMember.CharID != student3.ID {
		t.Fatalf("student3 leave after 24h = %+v", leaveRes)
	}

	// Re-admit student 3 at now24h, then level student 1, student 2, and student 3 to 40.
	if _, ok := s.TrainingCamps().AdmitStudent(testDivision, domain.TrainingCampAdmission{
		MasterCharID:   master.ID,
		StudentCharID:  student3.ID,
		ExpectedCampID: opened.Camp.ID,
		MasterMinLevel: 60,
		MemberKind:     2,
		MemberMinLevel: 1,
		MemberMaxLevel: 39,
		MemberLimit:    5,
		NowMs:          now24h,
	}); !ok {
		t.Fatal("re-admit student3 failed")
	}
	setLevel(student1, 40)
	setLevel(student2, 40)
	setLevel(student3, 40)

	// Kick checks:
	//   - campless caller -> TrainingCampKickNotInCamp (0x680B)
	//   - non-master in camp -> TrainingCampKickNotMaster (0x6816)
	//   - target joined < 24h ago -> TrainingCampKickWait24h (0x6820)
	//   - target joined >= 24h ago -> succeeds even at level 40 (and matches name case-insensitively).
	if kickOut := s.TrainingCamps().KickMember(testDivision, outsider.ID, student3.Name, now24h); kickOut.Refusal != domain.TrainingCampKickNotInCamp {
		t.Fatalf("outsider kick = %+v, want TrainingCampKickNotInCamp", kickOut)
	}
	if kickNotMaster := s.TrainingCamps().KickMember(testDivision, student1.ID, student3.Name, now24h); kickNotMaster.Refusal != domain.TrainingCampKickNotMaster {
		t.Fatalf("student kick = %+v, want TrainingCampKickNotMaster", kickNotMaster)
	}
	if kickEarly := s.TrainingCamps().KickMember(testDivision, master.ID, student3.Name, now24h+1000); kickEarly.Refusal != domain.TrainingCampKickWait24h {
		t.Fatalf("early kick = %+v, want TrainingCampKickWait24h", kickEarly)
	}
	now48h := now24h + campCompulsoryWaitMs
	kick40 := s.TrainingCamps().KickMember(testDivision, master.ID, "HONORSTUD3", now48h)
	if kick40.Refusal != domain.TrainingCampKickAccepted || kick40.RemovedMember.CharID != student3.ID {
		t.Fatalf("kick level-40 student3 after 24h = %+v", kick40)
	}

	// Student 1 (joinLevel=10) graduates voluntarily with satisfaction 4 (Very Satisfied):
	// Master honor = 40-10 = 30, camp evaluation = +5 (the reference server's satisfaction ladder -3, -1, 1, 3, 5 at index 4), GraduateCount = 1, Rank = 1 (ranking 1 <= 5).
	grad1 := s.TrainingCamps().Graduate(testDivision, student1.ID, 4, now0+10_000)
	if grad1.Refusal != domain.TrainingCampGraduateAccepted || !grad1.AwardedExp ||
		grad1.Camp.GraduateCount != 1 || grad1.Camp.EvaluationPoints != 5 || grad1.Camp.EvaluationRank != 1 ||
		len(grad1.HonorDeltas) != 1 || grad1.HonorDeltas[0].HonorPoints != 30 {
		t.Fatalf("grad1 = %+v", grad1)
	}

	// Compulsory graduation of student 2:
	//   - at level 40 (< 41: the server compares the level with 0x28 and refuses with 0x6822) refuses with TrainingCampGraduateCompulsoryLevelLow;
	//   - at level 41 succeeds with satisfaction 2 (+1 evaluation point, as the server's compulsory graduation grants, +20 honor points).
	if compLvl40 := s.TrainingCamps().CompulsoryGraduate(testDivision, master.ID, student2.Name, now24h); compLvl40.Refusal != domain.TrainingCampGraduateCompulsoryLevelLow {
		t.Fatalf("level-40 compulsory grad = %+v, want TrainingCampGraduateCompulsoryLevelLow", compLvl40)
	}
	setLevel(student2, 41)
	grad2 := s.TrainingCamps().CompulsoryGraduate(testDivision, master.ID, "HONORSTUD2", now24h)
	if grad2.Refusal != domain.TrainingCampGraduateAccepted || grad2.AwardedExp ||
		grad2.Camp.GraduateCount != 2 || grad2.Camp.EvaluationPoints != 6 ||
		len(grad2.HonorDeltas) != 1 || grad2.HonorDeltas[0].HonorPoints != 50 {
		t.Fatalf("grad2 = %+v", grad2)
	}

	// Spend 18 honor points -> 32 remaining.
	remHonor, _, ok := s.TrainingCamps().SpendHonorPoints(testDivision, master.ID, 18)
	if !ok || remHonor != 32 || s.TrainingCamps().HonorPoints(testDivision, master.ID) != 32 {
		t.Fatalf("spend honor = %d ok=%v", remHonor, ok)
	}

	rankings := s.TrainingCamps().HonorRankings(testDivision)
	if len(rankings) != 1 || rankings[0].Ranking != 1 || rankings[0].Rank != 1 ||
		rankings[0].MasterName != master.Name || rankings[0].GraduateCount != 2 {
		t.Fatalf("rankings = %+v", rankings)
	}

	// Disband after 7 days removes the camp from memory and SQLite, and arms the 7-day reopen cooldown.
	now7d := now0 + campDisbandCooldownSec*1000
	disband := s.TrainingCamps().DisbandCamp(testDivision, master.ID, now7d)
	if disband.Refusal != domain.TrainingCampDisbandAccepted {
		t.Fatalf("disband = %+v", disband)
	}
	if _, ok := s.TrainingCamps().CampOfCharacter(testDivision, master.ID); ok {
		t.Fatal("master still in camp after disband")
	}
	reopenWait, refWait := s.TrainingCamps().OpenCamp(testDivision, domain.TrainingCampOpening{
		MasterCharID: master.ID,
		MinLevel:     60,
		Fee:          0,
		NowMs:        now7d + 1000_000,
	})
	if refWait != domain.TrainingCampOpenReopenWait || reopenWait.RemainingSeconds != 604800-1000 {
		t.Fatalf("reopen wait = %+v ref=%d", reopenWait, refWait)
	}

	s.Close()
	reopened := openTest(t, dir, clock)
	if _, _, ok := reopened.TrainingCamps().Camp(testDivision, opened.Camp.ID); ok {
		t.Fatal("disbanded camp survived reopen")
	}
}

/*
================
TestTrainingCampLeaveAndKickNeedNoLife

The shared leave-or-ban command asks for no life (#5713): a dead
member may leave and a dead master may ban, where the port used to
refuse both with the dead answer.
================
*/
func TestTrainingCampLeaveAndKickNeedNoLife(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTest(t, dir, clock)

	master := guildTestCharacter("lifemaster")
	student := guildTestCharacter("lifestud")
	for _, c := range []*domain.Character{master, student} {
		if err := s.CreateCharacter(testDivision, "test-account", c); err != nil {
			t.Fatal(err)
		}
	}
	s.MutateCharacter(master, "test-level", func() { lvl := int64(60); master.Level = &lvl })

	now0 := clock.Now().UnixMilli()
	opened, refusal := s.TrainingCamps().OpenCamp(testDivision, domain.TrainingCampOpening{
		MasterCharID:  master.ID,
		MinLevel:      60,
		Fee:           0,
		KeeperInReach: true,
		NowMs:         now0,
	})
	if refusal != domain.TrainingCampOpenAccepted {
		t.Fatalf("open camp refused: %d", refusal)
	}
	admit := func(atMs int64) {
		if _, ok := s.TrainingCamps().AdmitStudent(testDivision, domain.TrainingCampAdmission{
			MasterCharID:   master.ID,
			StudentCharID:  student.ID,
			ExpectedCampID: opened.Camp.ID,
			MasterMinLevel: 60,
			MemberKind:     2,
			MemberMinLevel: 1,
			MemberMaxLevel: 39,
			MemberLimit:    5,
			NowMs:          atMs,
		}); !ok {
			t.Fatal("admit student failed")
		}
	}
	admit(now0)
	now24h := now0 + campCompulsoryWaitMs

	// A dead member leaves.
	s.MutateCharacter(student, "test-death", func() { hp := int64(0); student.CurrentHP = &hp })
	if res := s.TrainingCamps().LeaveCamp(testDivision, student.ID, now24h); res.Refusal != domain.TrainingCampLeaveAccepted {
		t.Fatalf("dead member leave = %+v, want TrainingCampLeaveAccepted", res)
	}

	// A dead master bans.
	admit(now24h)
	s.MutateCharacter(student, "test-revive", func() { student.CurrentHP = nil })
	s.MutateCharacter(master, "test-death", func() { hp := int64(0); master.CurrentHP = &hp })
	if res := s.TrainingCamps().KickMember(testDivision, master.ID, student.Name, now24h+campCompulsoryWaitMs); res.Refusal != domain.TrainingCampKickAccepted {
		t.Fatalf("dead master kick = %+v, want TrainingCampKickAccepted", res)
	}
}

/*
================
TestTrainingCampGraduationHonorFormulasAndTierBoundaries

Verifies the reference server's graduation handler, its camp graduation-points
update and its graduation honor award, and the
_TRAINING_CAMP_MEMBER_GRADUATE / _TRAINING_CAMP_UPDATEHONORRANK rules:
  - joinLevel <= 30 grants Master (40 - joinLevel) and Sub-Mentor (40 - joinLevel)/10
    even when satisfaction == 0 (-3 evaluation delta).
  - joinLevel > 30 increments GraduateCount by 1 and awards 0 Honor and 0 Evaluation.
  - Honor Rank tier cutoffs: rankings 1..5 -> 1, 6..15 -> 2, 16..30 -> 3, 31..50 -> 4.

================
*/
func TestTrainingCampGraduationHonorFormulasAndTierBoundaries(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTest(t, dir, clock)

	master := guildTestCharacter("formmaster")
	subMentor := guildTestCharacter("formsub")
	app15 := guildTestCharacter("formapp15")
	app31 := guildTestCharacter("formapp31")
	for _, c := range []*domain.Character{master, subMentor, app15, app31} {
		if err := s.CreateCharacter(testDivision, "test-account", c); err != nil {
			t.Fatal(err)
		}
	}
	setLevel := func(c *domain.Character, lvl int64) {
		s.MutateCharacter(c, "test-level", func() {
			c.Level = &lvl
		})
	}
	setLevel(master, 60)
	setLevel(subMentor, 45)
	setLevel(app15, 15)
	setLevel(app31, 31)

	now0 := clock.Now().UnixMilli()
	opened, refusal := s.TrainingCamps().OpenCamp(testDivision, domain.TrainingCampOpening{
		MasterCharID:  master.ID,
		MinLevel:      60,
		Fee:           0,
		KeeperInReach: true,
		NowMs:         now0,
	})
	if refusal != domain.TrainingCampOpenAccepted {
		t.Fatalf("open camp refused: %d", refusal)
	}

	// Admit sub-mentor (level 45 -> Kind 1) and two apprentices (levels 15 and 31 -> Kind 2).
	for _, st := range []*domain.Character{subMentor, app15, app31} {
		if _, ok := s.TrainingCamps().AdmitStudent(testDivision, domain.TrainingCampAdmission{
			MasterCharID:   master.ID,
			StudentCharID:  st.ID,
			ExpectedCampID: opened.Camp.ID,
			MasterMinLevel: 60,
			MemberKind:     2,
			MemberMinLevel: 1,
			MemberMaxLevel: 59,
			MemberLimit:    5,
			NowMs:          now0,
		}); !ok {
			t.Fatalf("admit %s failed", st.Name)
		}
	}

	// Stage subMentor as Kind 1 (Sub-Mentor: the reference server assigns Kind 1 when level > 0x27).
	s.campMembers[testDivision][opened.Camp.ID][1].Kind = 1

	setLevel(app15, 40)
	setLevel(app31, 40)

	// Apprentice joined at level 15 graduates with satisfaction 0 (Very Dissatisfied -> -3 eval):
	// Master gets 40-15 = 25 honor, Sub-Mentor gets 25/10 = 2 honor, EvaluationPoints = -3.
	grad15 := s.TrainingCamps().Graduate(testDivision, app15.ID, 0, now0+1000)
	if grad15.Refusal != domain.TrainingCampGraduateAccepted || !grad15.AwardedExp ||
		grad15.Camp.GraduateCount != 1 || grad15.Camp.EvaluationPoints != -3 ||
		len(grad15.HonorDeltas) != 2 ||
		grad15.HonorDeltas[0].CharID != master.ID || grad15.HonorDeltas[0].HonorPoints != 25 ||
		grad15.HonorDeltas[1].CharID != subMentor.ID || grad15.HonorDeltas[1].HonorPoints != 2 {
		t.Fatalf("grad15 = %+v", grad15)
	}

	// Apprentice joined at level 31 (> 30) graduates with satisfaction 4:
	// GraduateCount increments to 2, but 0 honor and 0 evaluation points are awarded.
	grad31 := s.TrainingCamps().Graduate(testDivision, app31.ID, 4, now0+2000)
	if grad31.Refusal != domain.TrainingCampGraduateAccepted || !grad31.AwardedExp ||
		grad31.Camp.GraduateCount != 2 || grad31.Camp.EvaluationPoints != -3 ||
		len(grad31.HonorDeltas) != 0 {
		t.Fatalf("grad31 = %+v", grad31)
	}

	// Verify honorTierRankForIndex boundaries (0-based index -> 1-based ranking):
	for idx, want := range map[int]uint8{
		0: 1, 4: 1,
		5: 2, 14: 2,
		15: 3, 29: 3,
		30: 4, 49: 4,
	} {
		if got := honorTierRankForIndex(idx); got != want {
			t.Fatalf("honorTierRankForIndex(%d) = %d, want %d", idx, got, want)
		}
	}
}

/*
================
TestTrainingCampGraduationReadsTheHighestLevelReached

The graduation level tests read the highest level reached, not the
current level (an apprentice 40, an assistant 60, compulsory 41): a
member who reached the mark and lost a level to a death penalty still
graduates, and one who has not reached it does not, whatever the current
level says. An assistant's graduation gives nothing.
================
*/
func TestTrainingCampGraduationReadsTheHighestLevelReached(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTest(t, dir, clock)

	master := guildTestCharacter("watermaster")
	apprReached := guildTestCharacter("waterappra")
	apprShort := guildTestCharacter("waterapprb")
	assistant := guildTestCharacter("waterasst")
	apprForced := guildTestCharacter("waterapprc")
	apprForcedShort := guildTestCharacter("waterapprd")
	for i, c := range []*domain.Character{master, apprReached, apprShort, assistant, apprForced, apprForcedShort} {
		acct := "test-account"
		if i >= 4 {
			acct = "test-account-2"
		}
		if err := s.CreateCharacter(testDivision, acct, c); err != nil {
			t.Fatal(err)
		}
	}
	setLevels := func(c *domain.Character, level, highest int64) {
		s.MutateCharacter(c, "test-level", func() {
			c.Level = &level
			c.MaxLevel = &highest
		})
	}
	setLevels(master, 60, 60)

	now0 := clock.Now().UnixMilli()
	opened, refusal := s.TrainingCamps().OpenCamp(testDivision, domain.TrainingCampOpening{
		MasterCharID:  master.ID,
		MinLevel:      60,
		Fee:           0,
		KeeperInReach: true,
		NowMs:         now0,
	})
	if refusal != domain.TrainingCampOpenAccepted {
		t.Fatalf("open camp refused: %d", refusal)
	}
	honorOf := func(deltas []domain.TrainingCampHonorDelta, charID int64) (uint32, bool) {
		for _, delta := range deltas {
			if delta.CharID == charID {
				return delta.HonorPoints, true
			}
		}
		return 0, false
	}

	setLevels(apprReached, 10, 10)
	setLevels(apprShort, 20, 20)
	setLevels(assistant, 25, 25)
	setLevels(apprForced, 30, 30)
	setLevels(apprForcedShort, 30, 30)
	for _, st := range []*domain.Character{apprReached, apprShort, assistant, apprForced, apprForcedShort} {
		if _, ok := s.TrainingCamps().AdmitStudent(testDivision, domain.TrainingCampAdmission{
			MasterCharID:   master.ID,
			StudentCharID:  st.ID,
			ExpectedCampID: opened.Camp.ID,
			MasterMinLevel: 60,
			MemberKind:     2,
			MemberMinLevel: 1,
			MemberMaxLevel: 59,
			MemberLimit:    5,
			NowMs:          now0,
		}); !ok {
			t.Fatalf("admit %s failed", st.Name)
		}
	}
	// Stage the assistant as Kind 1, as the formulas test does.
	for i, member := range s.campMembers[testDivision][opened.Camp.ID] {
		if member.CharID == assistant.ID {
			s.campMembers[testDivision][opened.Camp.ID][i].Kind = 1
		}
	}

	// The apprentice reached 40 and died back to 39: graduates, with the
	// master's 30 honor (joined at 10) and the assistant's tenth.
	setLevels(apprReached, 39, 40)
	grad := s.TrainingCamps().Graduate(testDivision, apprReached.ID, 4, now0+1000)
	if grad.Refusal != domain.TrainingCampGraduateAccepted || !grad.AwardedExp || grad.Camp.GraduateCount != 1 {
		t.Fatalf("reached-40 graduate = %+v", grad)
	}
	if got, ok := honorOf(grad.HonorDeltas, master.ID); !ok || got != 30 {
		t.Fatalf("master honor = %d, %v", got, ok)
	}

	// At 40 now but never past 39 reached: refused as level-low.
	setLevels(apprShort, 40, 39)
	if res := s.TrainingCamps().Graduate(testDivision, apprShort.ID, 4, now0+2000); res.Refusal != domain.TrainingCampGraduateLevelLow {
		t.Fatalf("never-40 graduate = %+v, want TrainingCampGraduateLevelLow", res)
	}

	// The assistant reached 60 and sits at 59: graduates and gives
	// nothing - no honor, no evaluation, no graduate count, no bonus EXP.
	setLevels(assistant, 59, 60)
	evalBefore, countBefore := grad.Camp.EvaluationPoints, grad.Camp.GraduateCount
	assistantGrad := s.TrainingCamps().Graduate(testDivision, assistant.ID, 4, now0+3000)
	if assistantGrad.Refusal != domain.TrainingCampGraduateAccepted || assistantGrad.AwardedExp ||
		len(assistantGrad.HonorDeltas) != 0 || assistantGrad.Camp.EvaluationPoints != evalBefore ||
		assistantGrad.Camp.GraduateCount != countBefore {
		t.Fatalf("assistant graduate = %+v", assistantGrad)
	}

	// Compulsory: reached 41 and sits at 40 passes; at 41 without having
	// reached it refuses.
	setLevels(apprForced, 40, 41)
	forced := s.TrainingCamps().CompulsoryGraduate(testDivision, master.ID, apprForced.Name, now0+4000)
	if forced.Refusal != domain.TrainingCampGraduateAccepted || forced.AwardedExp || forced.Camp.GraduateCount != countBefore+1 {
		t.Fatalf("reached-41 compulsory = %+v", forced)
	}
	setLevels(apprForcedShort, 41, 40)
	if res := s.TrainingCamps().CompulsoryGraduate(testDivision, master.ID, apprForcedShort.Name, now0+5000); res.Refusal != domain.TrainingCampGraduateCompulsoryLevelLow {
		t.Fatalf("never-41 compulsory = %+v, want TrainingCampGraduateCompulsoryLevelLow", res)
	}
}

/*
================
TestTrainingCampAdmissionClasses

The admission door installs the class the gameplay layer supplies and
applies that class's own rules: the member's CURRENT level must sit
inside the class band (the highest level reached is never consulted),
and only members of the class count against its place limit.
================
*/
func TestTrainingCampAdmissionClasses(t *testing.T) {
	t.Parallel()
	s := openTest(t, t.TempDir(), newTestClock())
	master := guildTestCharacter("classmaster")
	assistant1 := guildTestCharacter("classast1")
	assistant2 := guildTestCharacter("classast2")
	assistant3 := guildTestCharacter("classast3")
	risen := guildTestCharacter("classrisen")
	dropped := guildTestCharacter("classdrop")
	for _, c := range []*domain.Character{master, assistant1, assistant2, assistant3, risen, dropped} {
		if err := s.CreateCharacter(testDivision, "test-account-"+c.Name, c); err != nil {
			t.Fatal(err)
		}
	}
	setLevels := func(c *domain.Character, level, highest int64) {
		s.MutateCharacter(c, "test-set-levels", func() {
			c.Level = &level
			c.MaxLevel = &highest
		})
	}
	setLevels(master, 60, 60)
	setLevels(assistant1, 45, 45)
	setLevels(assistant2, 50, 50)
	setLevels(assistant3, 41, 41)
	setLevels(risen, 20, 20)
	setLevels(dropped, 39, 45)
	opened := openTestCamp(t, s, master)

	admit := func(student *domain.Character, kind uint8, minLevel, maxLevel int64, limit int) (domain.TrainingCampAdmissionResult, bool) {
		return s.TrainingCamps().AdmitStudent(testDivision, domain.TrainingCampAdmission{
			MasterCharID:   master.ID,
			StudentCharID:  student.ID,
			ExpectedCampID: opened.ID,
			MasterMinLevel: 60,
			MemberKind:     kind,
			MemberMinLevel: minLevel,
			MemberMaxLevel: maxLevel,
			MemberLimit:    limit,
		})
	}
	rowOf := func(result domain.TrainingCampAdmissionResult, charID int64) domain.TrainingCampMemberRecord {
		for _, member := range result.Members {
			if member.CharID == charID {
				return member
			}
		}
		t.Fatalf("character %d missing from the admitted roster", charID)
		return domain.TrainingCampMemberRecord{}
	}

	// No class byte, no admission.
	if _, ok := admit(assistant1, 0, 40, 59, 2); ok {
		t.Fatal("an admission with no member class committed")
	}
	// The assistant band reads the current level: 45 and 50 seat kind 1.
	first, ok := admit(assistant1, 1, 40, 59, 2)
	if !ok {
		t.Fatal("first assistant admission refused")
	}
	if member := rowOf(first, assistant1.ID); member.Kind != 1 || member.JoinLevel != 45 {
		t.Fatalf("first assistant row = %+v, want kind 1 at join level 45", member)
	}
	if _, ok := admit(assistant2, 1, 40, 59, 2); !ok {
		t.Fatal("second assistant admission refused")
	}
	// Both assistant places taken: a third of the class refuses.
	if _, ok := admit(assistant3, 1, 40, 59, 2); ok {
		t.Fatal("third assistant admitted past the class limit")
	}
	// The apprentice ceiling refuses the 41-level joiner...
	if _, ok := admit(assistant3, 2, 1, 39, 5); ok {
		t.Fatal("a 41-level joiner entered the apprentice band")
	}
	// ...and a 39-now / 45-watermark joiner classes by CURRENT level:
	// refused by the assistant floor, seated as an apprentice.
	if _, ok := admit(dropped, 1, 40, 59, 2); ok {
		t.Fatal("the watermark seated a 39-level joiner as an assistant")
	}
	joined, ok := admit(dropped, 2, 1, 39, 5)
	if !ok {
		t.Fatal("the 39-level joiner refused an apprentice place")
	}
	if member := rowOf(joined, dropped.ID); member.Kind != 2 || member.JoinLevel != 39 {
		t.Fatalf("dropped member row = %+v, want kind 2 at join level 39", member)
	}
	if _, ok := admit(risen, 2, 1, 39, 5); !ok {
		t.Fatal("the 20-level apprentice admission refused")
	}
}
