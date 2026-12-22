/*
===========================================================================

jobhonor.go - the job honor board answer (#3530, opensro-web#149)

GET /public/v1/leaderboards/job-honor?job=all|trader|thief|hunter&period=
current|previous. The ledger (platform/jobhonor) knows only character ids;
this answer joins them to the roster at read time and names each row by
its job alias, never the character: a job alias is what keeps a thief or
a hunter anonymous in the field, as the native job ranking (0x737E) and
the seal board keep it. A deleted or public-hidden character, or one with
no job alias, has no row.

Current is the window the next tier change will rank, with the tier that
change would give ("tonight") and the tier held now. Previous is the
snapshot that set today's tiers.

Port-only, not native. Unserved (404) while SRO_JOB_HONOR is off.

===========================================================================
*/
package publicstats

import (
	"fmt"
	"net/http"
	"time"

	"opensro.online/server/internal/platform/jobhonor"
)

// The board's job filter and period values.
const (
	jobHonorAll      = "all"
	jobHonorCurrent  = "current"
	jobHonorPrevious = "previous"
)

// jobHonorJobs names the ledger's jobs on the wire.
var jobHonorJobs = map[int]string{jobhonor.JobTrader: "trader", jobhonor.JobThief: "thief", jobhonor.JobHunter: "hunter"}

// jobHonorTiers names the tiers on the wire.
var jobHonorTiers = map[int]string{jobhonor.TierNone: "none", jobhonor.TierSilver: "silver",
	jobhonor.TierGold: "gold", jobhonor.TierKing: "king"}

/*
================
jobHonorBoard
================
*/
func (s *Service) jobHonorBoard(r *http.Request) (any, error) {
	if s.src.JobHonorCurrent == nil || s.src.JobHonorPrevious == nil {
		return nil, errNotFound
	}
	query := r.URL.Query()
	job := query.Get("job")
	if job == "" {
		job = jobHonorAll
	}
	wanted := 0
	if job != jobHonorAll {
		for id, name := range jobHonorJobs {
			if name == job {
				wanted = id
			}
		}
		if wanted == 0 {
			return nil, fmt.Errorf("%w: job must be all, trader, thief or hunter", errBadRequest)
		}
	}
	period := query.Get("period")
	if period == "" {
		period = jobHonorCurrent
	}
	now := s.now()
	out := JobHonorResponse{Job: job, Period: period, GeneratedAt: rfc3339(now.UnixMilli()),
		NextChange: rfc3339(jobhonor.NextChange(now).UnixMilli()), DailyCap: jobhonor.DailyCap,
		WindowDays: jobhonor.WindowDays, Rows: []JobHonorRow{}}
	var standings []jobhonor.Standing
	var err error
	switch period {
	case jobHonorCurrent:
		standings, err = s.src.JobHonorCurrent()
	case jobHonorPrevious:
		var at time.Time
		standings, at, err = s.src.JobHonorPrevious()
		if !at.IsZero() {
			out.PeriodEnd = rfc3339(at.UnixMilli())
		}
	default:
		return nil, fmt.Errorf("%w: period must be current or previous", errBadRequest)
	}
	if err != nil {
		return nil, err
	}
	out.Rows = s.jobHonorRows(standings, wanted)
	return out, nil
}

/*
================
jobHonorRows

The visible rows of one job (wanted) or of every job (0), points down;
All ranks across jobs while each row keeps its own job's tier. At most
leaderboardSize rows.
================
*/
func (s *Service) jobHonorRows(standings []jobhonor.Standing, wanted int) []JobHonorRow {
	board := s.visibleHonorRows(standings, wanted)
	rows := []JobHonorRow{}
	for _, row := range board {
		rows = append(rows, JobHonorRow{Rank: row.Rank, Alias: row.Alias, Job: jobHonorJobs[row.Job],
			Points: row.Points, Tier: jobHonorTiers[row.Tier], Tonight: jobHonorTiers[row.Tonight]})
	}
	return rows
}

// --- Retain ids internally for title delivery without publishing real names. ---
func (s *Service) visibleHonorRows(standings []jobhonor.Standing, wanted int) []jobhonor.BoardRow {
	r := s.loadRoster()
	return jobhonor.BoardRows(standings, wanted, leaderboardSize, func(characterID int64, job int) (string, bool) {
		c := r.byID[characterID]
		if c == nil || c.PublicHidden {
			return "", false
		}
		alias := c.JobAlias(uint8(job))
		return alias, alias != ""
	})
}
