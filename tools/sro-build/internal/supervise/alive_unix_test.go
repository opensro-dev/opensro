//go:build unix

package supervise

import "syscall"

// alive reports whether a process with pid is still running.
func alive(pid int) bool { return syscall.Kill(pid, 0) == nil }
