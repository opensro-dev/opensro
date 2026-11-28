/*
===========================================================================

supervise_windows.go - the process tree is a Job Object

winjob.Start creates the worker suspended, assigns it to the job and only
then resumes it, so no child can start outside the job. KillOnJobClose
also ends the tree if the daemon itself dies.

===========================================================================
*/
package supervise

import (
	"os/exec"

	"github.com/aperturerobotics/go-winjob"
)

type processTree struct{ job *winjob.JobObject }

func startTree(cmd *exec.Cmd) (*processTree, error) {
	job, err := winjob.Start(cmd, winjob.WithKillOnJobClose())
	if err != nil {
		return nil, err
	}
	return &processTree{job: job}, nil
}

func (t *processTree) kill()  { t.job.Terminate() }
func (t *processTree) close() { t.job.Close() }
