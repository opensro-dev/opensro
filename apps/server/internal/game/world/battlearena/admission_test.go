/*
===========================================================================

admission_test.go - every Battle Arena answer, and the book behind it

===========================================================================
*/
package battlearena

import "testing"

// eligible is an applicant every check admits for a random apply.
var eligible = Applicant{Level: MinLevel, CanEnter: true}

// openRandom is a random window offering both rules.
var openRandom = Slot{Mode: ModeRandom, OpenMinute: 0, RuleMask: MaskScore | MaskFlag}

/*
================
TestAdmitAnswersEachRefusal

One case per answer, each changing one fact of an otherwise admitted
application.
================
*/
func TestAdmitAnswersEachRefusal(t *testing.T) {
	party := Slot{Mode: ModeParty, RuleMask: MaskScore}
	guild := Slot{Mode: ModeGuild, RuleMask: MaskScore}
	job := Slot{Mode: ModeJob, RuleMask: MaskScore}
	partyOK := Applicant{Level: MinLevel, CanEnter: true, InParty: true, PartySize: MinPartyMembers}
	guildOK := Applicant{Level: MinLevel, CanEnter: true, InGuild: true,
		Entrants: MinGuildEntrants, EntrantsValid: true}
	with := func(base Applicant, change func(*Applicant)) Applicant {
		change(&base)
		return base
	}
	cases := []struct {
		name   string
		mode   int
		rule   int
		window Slot
		open   bool
		a      Applicant
		want   uint8
	}{
		{"accepted", ModeRandom, RuleScore, openRandom, true, eligible, AnswerAccepted},
		{"already registered", ModeRandom, RuleScore, openRandom, true,
			with(eligible, func(a *Applicant) { a.Registered = true }), RefuseAlreadyRegistered},
		{"level 19", ModeRandom, RuleScore, openRandom, true,
			with(eligible, func(a *Applicant) { a.Level = MinLevel - 1 }), RefuseLevel},
		{"no window", ModeRandom, RuleScore, Slot{}, false, eligible, RefuseClosed},
		{"another mode's window", ModeParty, RuleScore, openRandom, true, partyOK, RefuseClosed},
		{"a rule the window does not offer", ModeRandom, RuleFlag,
			Slot{Mode: ModeRandom, RuleMask: MaskScore}, true, eligible, RefuseClosed},
		{"occupy is never offered", ModeRandom, RuleOccupy, openRandom, true, eligible, RefuseClosed},
		{"a rule byte past Flag", ModeRandom, RuleFlag + 1, openRandom, true, eligible, RefuseNotRegistered},
		{"no party ahead of the shard manager's rule", ModeParty, RuleFlag, party, true,
			with(partyOK, func(a *Applicant) { a.InParty = false }), RefuseNoParty},
		{"no guild ahead of the shard manager's rule", ModeGuild, RuleFlag, guild, true,
			with(guildOK, func(a *Applicant) { a.InGuild = false }), RefuseNoGuild},
		{"entrance conditions ahead of the shard manager's rule", ModeRandom, RuleFlag,
			Slot{Mode: ModeRandom, RuleMask: MaskScore}, true,
			with(eligible, func(a *Applicant) { a.CanEnter = false }), RefuseEntrance},
		{"an empty guild body ahead of the shard manager's rule", ModeGuild, RuleFlag, guild, true,
			with(guildOK, func(a *Applicant) { a.Entrants = 0 }), RefuseNotRegistered},
		{"the rule ahead of the party size", ModeParty, RuleFlag, party, true,
			with(partyOK, func(a *Applicant) { a.PartySize = MinPartyMembers - 1 }), RefuseClosed},
		{"the rule ahead of the guild count", ModeGuild, RuleFlag, guild, true,
			with(guildOK, func(a *Applicant) { a.Entrants = MinGuildEntrants - 1 }), RefuseClosed},
		{"no party", ModeParty, RuleScore, party, true,
			with(partyOK, func(a *Applicant) { a.InParty = false }), RefuseNoParty},
		{"no guild", ModeGuild, RuleScore, guild, true,
			with(guildOK, func(a *Applicant) { a.InGuild = false }), RefuseNoGuild},
		{"entrance conditions", ModeRandom, RuleScore, openRandom, true,
			with(eligible, func(a *Applicant) { a.CanEnter = false }), RefuseEntrance},
		{"a job suit outside the job arena", ModeRandom, RuleScore, openRandom, true,
			with(eligible, func(a *Applicant) { a.JobSuit = true }), RefuseJobSuit},
		{"no job suit in the job arena", ModeJob, RuleScore, job, true, eligible, RefuseJobSuit},
		{"a job suit in the job arena", ModeJob, RuleScore, job, true,
			with(eligible, func(a *Applicant) { a.JobSuit = true }), AnswerAccepted},
		{"party of four", ModeParty, RuleScore, party, true,
			with(partyOK, func(a *Applicant) { a.PartySize = MinPartyMembers - 1 }), RefusePartyTooSmall},
		{"party accepted", ModeParty, RuleScore, party, true, partyOK, AnswerAccepted},
		{"guild names no entrant", ModeGuild, RuleScore, guild, true,
			with(guildOK, func(a *Applicant) { a.Entrants = 0 }), RefuseNotRegistered},
		{"guild names a stranger", ModeGuild, RuleScore, guild, true,
			with(guildOK, func(a *Applicant) { a.EntrantsValid = false }), RefuseNotRegistered},
		{"guild of nine", ModeGuild, RuleScore, guild, true,
			with(guildOK, func(a *Applicant) { a.Entrants = MinGuildEntrants - 1 }), RefuseGuildTooFew},
		{"guild accepted", ModeGuild, RuleScore, guild, true, guildOK, AnswerAccepted},
	}
	for _, tc := range cases {
		if got := Admit(tc.mode, tc.rule, tc.window, tc.open, tc.a); got != tc.want {
			t.Errorf("%s: answer = 0x%02X, want 0x%02X", tc.name, got, tc.want)
		}
	}
}

/*
================
TestAdmitChecksInTheReferenceOrder

A level-19 applicant who also holds an application hears "already
registered" first; a level-19 applicant in a closed window hears the
level first (the reference server's held-application check runs
before its level gate, and the level gate before its window check).
================
*/
func TestAdmitChecksInTheReferenceOrder(t *testing.T) {
	low := Applicant{Level: MinLevel - 1, Registered: true}
	if got := Admit(ModeRandom, RuleScore, Slot{}, false, low); got != RefuseAlreadyRegistered {
		t.Fatalf("answer = 0x%02X, want already registered", got)
	}
	low.Registered = false
	if got := Admit(ModeRandom, RuleScore, Slot{}, false, low); got != RefuseLevel {
		t.Fatalf("answer = 0x%02X, want the level", got)
	}
}

/*
================
TestBookHoldsOneApplicationPerCharacter
================
*/
func TestBookHoldsOneApplicationPerCharacter(t *testing.T) {
	book := NewBook()
	if !book.Add(Entry{Division: "d", Name: "Alpha", Mode: ModeRandom, Rule: RuleScore}) {
		t.Fatal("first application refused")
	}
	if book.Add(Entry{Division: "d", Name: "ALPHA", Mode: ModeParty, Rule: RuleFlag}) {
		t.Fatal("a second application (any mode, name case aside) was filed")
	}
	if !book.Add(Entry{Division: "other", Name: "Alpha", Mode: ModeRandom, Rule: RuleScore}) {
		t.Fatal("the same name in another division was refused")
	}
	if _, held := book.Remove("d", "alpha"); !held || book.Has("d", "Alpha") {
		t.Fatal("cancel did not withdraw the application")
	}
	if _, held := book.Remove("d", "alpha"); held {
		t.Fatal("a second cancel found an application")
	}
}

/*
================
TestDrainHandsTheModesBucketsInSignUpOrder
================
*/
func TestDrainHandsTheModesBucketsInSignUpOrder(t *testing.T) {
	book := NewBook()
	book.Add(Entry{Division: "d", Name: "First", Mode: ModeRandom, Rule: RuleScore})
	book.Add(Entry{Division: "d", Name: "Flagger", Mode: ModeRandom, Rule: RuleFlag})
	book.Add(Entry{Division: "d", Name: "Second", Mode: ModeRandom, Rule: RuleScore})
	book.Add(Entry{Division: "d", Name: "Partier", Mode: ModeParty, Rule: RuleScore})

	buckets := book.Drain(ModeRandom)
	score := buckets[Bucket(ModeRandom, RuleScore)]
	if len(score) != 2 || score[0].Name != "First" || score[1].Name != "Second" {
		t.Fatalf("score bucket = %+v, want First then Second", score)
	}
	if flag := buckets[Bucket(ModeRandom, RuleFlag)]; len(flag) != 1 || flag[0].Name != "Flagger" {
		t.Fatalf("flag bucket = %+v", flag)
	}
	if book.Has("d", "First") || !book.Has("d", "Partier") {
		t.Fatal("drain must take exactly the closed mode's applications")
	}
	if Bucket(ModeJob, RuleFlag) != 3*3+2 {
		t.Fatal("the bucket is the shard manager's mode*3+rule")
	}
}
