/*
===========================================================================

firing.go - what became of each schedule edge the lane reached

Port-only, not native: the operator history's record of the fortress
schedules, their periods and auto notices alike.

===========================================================================
*/
package siege

const (
	EdgeStart = "start"
	EdgeEnd   = "end"

	// FiringApplied ran on time and FiringLate at a boot inside its
	// window. FiringSkipped is an occurrence a boot found under way and
	// left out, with its alerts and its end (Lane.skipped).
	FiringApplied = "applied"
	FiringLate    = "late"
	FiringSkipped = "skipped"
)

/*
================
Firing
================
*/
type Firing struct {
	Division, Schedule, Edge, Outcome string
}

/*
================
Observe

Sends every later firing to observer, which runs under the lane's lock:
it must not block or call back into the lane.
================
*/
func (l *Lane) Observe(observer func(Firing)) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.observer = observer
}

/*
================
report

Runs before the first tick is marked done, so a start seen there was
already under way.
================
*/
func (l *Lane) report(schedule string, running, skipped bool) {
	if l.observer == nil {
		return
	}
	firing := Firing{Division: l.config.Division, Schedule: schedule, Edge: EdgeEnd, Outcome: FiringApplied}
	if running {
		firing.Edge = EdgeStart
	}
	switch {
	case skipped:
		firing.Outcome = FiringSkipped
	case !l.booted:
		firing.Outcome = FiringLate
	}
	l.observer(firing)
}
