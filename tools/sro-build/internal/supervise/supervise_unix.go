//go:build unix

/*
===========================================================================

supervise_unix.go - the process tree is a process group

The worker leads a new process group and the deadline kills the whole
group. A descendant that calls setsid leaves the group; a Linux host that
must hold even those runs the daemon in its own cgroup (systemd-run
--scope) and kills the cgroup instead. The importers do not daemonise.

===========================================================================
*/
package supervise

import (
	"os/exec"
	"syscall"
)

type processTree struct{ pid int }

func startTree(cmd *exec.Cmd) (*processTree, error) {
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.Setpgid = true
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	return &processTree{pid: cmd.Process.Pid}, nil
}

func (t *processTree) kill()  { syscall.Kill(-t.pid, syscall.SIGKILL) }
func (t *processTree) close() {}
