/*
===========================================================================

starterpremium.go - a new character starts with a week of Premium PLUS

Port-only, custom (SRO_STARTER_PREMIUM, off by default). A character is
created with the four-week Premium Gold Time PLUS package already running,
cut to seven days: its ticket, daily clock, buff, limited uses and booth.
Nothing lands in the bag, so there is nothing to store, trade or save up.

The package is planned by the same code its use runs (planComposite), and the
record then holds what a player who used one and logged out holds. World entry
restores it from there (restoreSkillJobs), so it needs no path of its own.

It is part of the creation and never repeats. A Premium PLUS used during the
week replaces it and keeps the days left (premiumUpgradePlan). A weaker one
is refused until the week is over, and is not used up.

===========================================================================
*/
package action

import (
	"os"
	"strings"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

const (
	// EnvStarterPremium turns the gift on ("on", "1", "true").
	EnvStarterPremium = "SRO_STARTER_PREMIUM"
	// starterPremiumPackage is the package a new character starts with.
	starterPremiumPackage = "ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS"
	// StarterPremiumDays is how long it runs, from the creation on.
	StarterPremiumDays = 7
	// starterPremiumMs is the same span on the job clocks. It fits the 32
	// bits of a saved buff (TimedSkillJob.RemainingMs).
	starterPremiumMs = StarterPremiumDays * 24 * int64(time.Hour/time.Millisecond)
)

/*
================
StarterPremiumFromEnv
================
*/
func StarterPremiumFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvStarterPremium))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
GrantStarterPremium

Starts the package on a character that is being created. It runs inside the
store's creation door: it reads the reference tables and writes the record it
is handed, nothing else. Data that cannot start the package is logged and
grants nothing; it never refuses the creation.
================
*/
func (rt *Runtime) GrantStarterPremium(c *enterworld.Character) {
	pkg, found := rt.deps.ItemReferences().ItemRefByCodename(starterPremiumPackage)
	if !found || pkg == nil {
		log.Errorf("starter premium: %s missing from itemdata", starterPremiumPackage)
		return
	}
	nowMs := rt.Now().UnixMilli()
	plan, refusal, diagnostic := rt.planComposite(c, pkg, nowMs)
	if refusal != 0 || diagnostic != "" || plan.clock == nil {
		log.Errorf("starter premium: %s cannot start (code %#x) %s", starterPremiumPackage, refusal, diagnostic)
		return
	}
	end := nowMs + starterPremiumMs
	for _, job := range plan.paramJobs {
		job.EndUnixMs = min(job.EndUnixMs, end)
		c.ParamJobs = append(c.ParamJobs, job)
	}
	for _, work := range plan.works {
		work.EndUnixMs = min(work.EndUnixMs, end)
		c.CompositeJobs = append(c.CompositeJobs, work)
	}
	for _, skill := range plan.skills {
		c.TimedSkillJobs = append(c.TimedSkillJobs, domain.TimedSkillJob{SkillID: skill.ID,
			RemainingMs: uint32(min(int64(skill.EffectDurationMs), starterPremiumMs))})
	}
	plan.clock.EndUnixMs = min(plan.clock.EndUnixMs, end)
	c.PremiumClock = plan.clock
}
