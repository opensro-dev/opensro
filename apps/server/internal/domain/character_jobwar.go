/*
===========================================================================

character_jobwar.go - the Job War's records on the character

Port-only, not native (SRO_JOB_WAR, game/action/jobwar.go and job.go;
schema 64): the paid payout keys, and the jobs a character withdrew
from, kept for its return to that league. Both ride the record behind a
pointer: a slice header (24 bytes)
pushed Character from 2032 to 2056 bytes, past the 2048-byte allocation
class, and every per-tick character snapshot then cost 256 bytes more
(TestTickAllocationBudget). The pointer's 8 bytes keep it in its class.

===========================================================================
*/
package domain

/*
================
JobWarPaidKeys

The keys ("<key>@<credit day>") of the Job War payouts already credited
to a character. It encodes as the plain JSON array the record stores.
================
*/
type JobWarPaidKeys []string

/*
================
Character.PaidJobWarKeys

The credited payout keys; nil when the character holds none.
================
*/
func (c *Character) PaidJobWarKeys() []string {
	if c.JobWarPaid == nil {
		return nil
	}
	return *c.JobWarPaid
}

/*
================
Character.SetPaidJobWarKeys

Replaces the credited payout keys; an empty list clears the field, so a
record without keys stays without the field.
================
*/
func (c *Character) SetPaidJobWarKeys(keys []string) {
	if len(keys) == 0 {
		c.JobWarPaid = nil
		return
	}
	held := JobWarPaidKeys(keys)
	c.JobWarPaid = &held
}

/*
================
cloneJobWarPaid

A deep copy: neither the pointer nor the keys' backing array is shared.
================
*/
func cloneJobWarPaid(source *JobWarPaidKeys) *JobWarPaidKeys {
	if source == nil {
		return nil
	}
	keys := JobWarPaidKeys(cloneSlice([]string(*source)))
	return &keys
}

/*
================
KeptJob

A job a character withdrew from while the Job War was on: its grade,
experience and alias wait for the character's return to that league
(owner, 2026-11-30: changing sides loses neither).
================
*/
type KeptJob struct {
	Type  uint8  `json:"type"`
	Grade uint8  `json:"grade,omitempty"`
	Exp   uint32 `json:"exp,omitempty"`
	Alias string `json:"alias,omitempty"`
}

/*
================
KeptJobs

The kept jobs, at most one per league. It encodes as the plain JSON
array the record stores.
================
*/
type KeptJobs []KeptJob

/*
================
Character.KeptJobs

The kept jobs; nil when the character holds none.
================
*/
func (c *Character) KeptJobs() []KeptJob {
	if c.JobKept == nil {
		return nil
	}
	return *c.JobKept
}

/*
================
Character.KeepJob

Keeps k, replacing the league's earlier record.
================
*/
func (c *Character) KeepJob(k KeptJob) {
	kept := make(KeptJobs, 0, len(c.KeptJobs())+1)
	for _, held := range c.KeptJobs() {
		if held.Type != k.Type {
			kept = append(kept, held)
		}
	}
	kept = append(kept, k)
	c.JobKept = &kept
}

/*
================
Character.TakeKeptJob

The kept record of league job, removed from the character; false when it
holds none. An emptied list clears the field.
================
*/
func (c *Character) TakeKeptJob(job uint8) (KeptJob, bool) {
	var taken KeptJob
	found := false
	kept := make(KeptJobs, 0, len(c.KeptJobs()))
	for _, held := range c.KeptJobs() {
		if held.Type == job && !found {
			taken, found = held, true
			continue
		}
		kept = append(kept, held)
	}
	if !found {
		return KeptJob{}, false
	}
	if len(kept) == 0 {
		c.JobKept = nil
	} else {
		c.JobKept = &kept
	}
	return taken, true
}

/*
================
Character.JobAlias

The alias the character wore in one job: the held job's own, else the
alias kept with that job when the character changed league; "" when the
character never held the job or it kept no alias. A board row of one
job must name it, never the alias of the job held now.
================
*/
func (c *Character) JobAlias(job uint8) string {
	if c.Job.Type == job {
		return c.Job.Alias
	}
	for _, kept := range c.KeptJobs() {
		if kept.Type == job {
			return kept.Alias
		}
	}
	return ""
}

/*
================
cloneKeptJobs

A deep copy: neither the pointer nor the records' backing array is
shared.
================
*/
func cloneKeptJobs(source *KeptJobs) *KeptJobs {
	if source == nil {
		return nil
	}
	kept := KeptJobs(cloneSlice([]KeptJob(*source)))
	return &kept
}
