/*
===========================================================================

character_jobwar_test.go - the Job War's per-character records

===========================================================================
*/
package domain

import "testing"

/*
================
TestKeptJobsHoldOnePerLeague

KeepJob replaces the league's earlier record; TakeKeptJob returns and
removes it; the clone does not share the list.
================
*/
func TestKeptJobsHoldOnePerLeague(t *testing.T) {
	var c Character
	c.KeepJob(KeptJob{Type: JobThief, Grade: 2, Exp: 10})
	c.KeepJob(KeptJob{Type: JobHunter, Grade: 1, Alias: "Hawk"})
	c.KeepJob(KeptJob{Type: JobThief, Grade: 4, Exp: 40})
	if kept := c.KeptJobs(); len(kept) != 2 {
		t.Fatalf("kept = %+v, want one per league", kept)
	}
	clone := cloneKeptJobs(c.JobKept)
	thief, ok := c.TakeKeptJob(JobThief)
	if !ok || thief.Grade != 4 || thief.Exp != 40 {
		t.Fatalf("taken thief = %+v %v, want the later record", thief, ok)
	}
	if _, ok := c.TakeKeptJob(JobThief); ok {
		t.Fatal("a taken record was taken twice")
	}
	if clone == nil || len(*clone) != 2 {
		t.Fatalf("the clone shares the list: %+v", clone)
	}
	c.TakeKeptJob(JobHunter)
	if c.JobKept != nil {
		t.Fatalf("an empty list stays allocated: %+v", c.JobKept)
	}
}

func TestJobAliasNamesTheAliasWornInThatJob(t *testing.T) {
	c := &Character{}
	c.Job.Type, c.Job.Alias = JobTrader, "TradeName"
	c.KeepJob(KeptJob{Type: JobThief, Alias: "ThiefName"})
	for job, want := range map[uint8]string{JobTrader: "TradeName", JobThief: "ThiefName", JobHunter: ""} {
		if got := c.JobAlias(job); got != want {
			t.Fatalf("job %d: %q, want %q", job, got, want)
		}
	}
}
