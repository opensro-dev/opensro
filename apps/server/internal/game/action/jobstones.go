/*
===========================================================================

jobstones.go - Shining Stones for hunters and thieves, by their job honor

Port-only, custom, behind SRO_JOB_EQUIPMENT (#4575). The later client's
target trading paid the material its job gear is made of; this game has none.
Here the honor a hunter or thief keeps pays it instead, a stone for every
jobStoneHonor points. The day's limits on job honor are therefore the stones'
as well (platform/jobhonor), and SRO_JOB_HONOR off pays none.

Points are kept with a lane held, so a payment waits for the tick. One lost
to a restart in between is not paid again.

===========================================================================
*/
package action

import (
	"math/rand/v2"
	"sync"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/jobgear"
)

// jobStoneHonor is the kept points one stone is worth. INFERENCE: a full day
// of 1,000 points makes a weapon (ten stones), five or six the basic set.
const jobStoneHonor = 100

// jobStoneLabel names the reward to the player.
const jobStoneLabel = "job honor"

/*
================
jobStoneDue

Points a character kept and has not been paid for. A character's id is its
own only within the division.
================
*/
type jobStoneDue struct {
	division, account string
	character         int64
	job               uint8
	points            int
}

/*
================
jobStonesOf

What c is owed for points kept in a job.
================
*/
func jobStonesOf(division string, c *enterworld.Character, job uint8, points int) jobStoneDue {
	return jobStoneDue{division: division, account: c.AccountID, character: c.ID, job: job, points: points}
}

/*
================
jobStones

The payments waiting for the tick. roll pins the draw in tests; nil is random.
================
*/
type jobStones struct {
	mu   sync.Mutex
	due  []jobStoneDue
	roll func(n int) int
}

/*
================
jobStones.take

Every waiting payment, and none is left waiting.
================
*/
func (s *jobStones) take() []jobStoneDue {
	s.mu.Lock()
	defer s.mu.Unlock()
	due := s.due
	s.due = nil
	return due
}

/*
================
jobStones.count

The stones points are worth. What is left below a stone is its chance of one
more.
================
*/
func (s *jobStones) count(points int) int {
	roll := s.roll
	if roll == nil {
		roll = rand.IntN
	}
	count := points / jobStoneHonor
	if rest := points % jobStoneHonor; rest > 0 && roll(jobStoneHonor) < rest {
		count++
	}
	return count
}

/*
================
Runtime.oweJobStones

Notes the stones a hunter or thief earned with the points kept, for the tick
to pay. A trader has no gear to make of them.
================
*/
func (rt *Runtime) oweJobStones(due jobStoneDue) {
	if !rt.JobGear || due.points <= 0 || due.job != domain.JobHunter && due.job != domain.JobThief {
		return
	}
	rt.jobStones.mu.Lock()
	defer rt.jobStones.mu.Unlock()
	rt.jobStones.due = append(rt.jobStones.due, due)
}

/*
================
Runtime.advanceJobStones

The tick step that pays them, with no lane held.
================
*/
func (rt *Runtime) advanceJobStones() {
	for _, due := range rt.jobStones.take() {
		if count := rt.jobStones.count(due.points); count > 0 {
			rt.payJobStones(due, count)
		}
	}
}

/*
================
Runtime.payJobStones

Pays count stones of the best grade the character's job level can wear, also
to one who has just left the world. A bag without room keeps them
(heldreward.go). An AI job player has no use for them.
================
*/
func (rt *Runtime) payJobStones(due jobStoneDue, count int) {
	unlock := rt.lockDivision(due.division)
	defer unlock()
	c := rt.findCharacterByID(due.division, due.character)
	if c == nil || c.RuntimeOnly || c.AccountID != due.account || c.Job.Type != due.job {
		return
	}
	stone := inventory.ItemAmount{Codename: jobgear.Stone(int64(c.Job.Grade)), Count: uint32(count)}
	rt.grantOrHoldLocked(due.division, c, matchReward{grants: []inventory.ItemAmount{stone}, source: "job-honor", label: jobStoneLabel})
}
