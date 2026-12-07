//go:build !windows

package gamedata

import (
	"os"
	"syscall"
)

// lockFileExclusive takes the process-lifetime exclusive lock on a digest
// lock file: advisory flock, LOCK_NB so a held lock refuses instead of
// blocking. The OS releases it on ANY process death - the free
// stale-lock reclaim sweepOtherDigests rides on. Same pattern as the
// authority store's (internal/data/store), without its pid payload: the
// digest guard only needs held-or-not.
func lockFileExclusive(f *os.File) error {
	return syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB)
}

// unlockFileExclusive releases lockFileExclusive's hold (the sweeper's
// claim; a killed holder needs no call - the OS drops it).
func unlockFileExclusive(f *os.File) error {
	return syscall.Flock(int(f.Fd()), syscall.LOCK_UN)
}
