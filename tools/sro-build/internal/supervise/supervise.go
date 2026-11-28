/*
===========================================================================

supervise.go - run one action's worker with a hard deadline

Run starts a worker, waits for it, and at the deadline kills the worker and
every process it started, with no grace period: an action writes only to
its own overlay, so a kill costs nothing that was committed. The process
tree is held the way each OS allows (supervise_windows.go: a Job Object
through aperturerobotics/go-winjob; supervise_unix.go: a process group).

===========================================================================
*/
package supervise

import (
	"errors"
	"os/exec"
	"time"
)

// ErrDeadline is a worker the supervisor killed at its deadline.
var ErrDeadline = errors.New("supervise: worker killed at its deadline")

// Result is how one worker ended.
type Result struct {
	Took time.Duration
	Err  error // nil, ErrDeadline, or the worker's exit error
}

/*
================
Run

Start cmd inside a fresh process tree and wait at most deadline. A
worker still running then is killed with everything it started.
================
*/
func Run(cmd *exec.Cmd, deadline time.Duration) Result {
	start := time.Now()
	tree, err := startTree(cmd)
	if err != nil {
		return Result{Took: time.Since(start), Err: err}
	}
	defer tree.close()
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	timer := time.NewTimer(deadline - time.Since(start))
	defer timer.Stop()
	select {
	case err = <-done:
		return Result{Took: time.Since(start), Err: err}
	case <-timer.C:
		tree.kill()
		<-done
		return Result{Took: time.Since(start), Err: ErrDeadline}
	}
}
