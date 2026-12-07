//go:build windows

package gamedata

import (
	"os"

	"golang.org/x/sys/windows"
)

// lockByteOffset places the exclusive lock range far past any real lock
// file byte, the same trick the authority store's win32 lock uses:
// Windows file locks are mandatory, and the lock file itself must stay
// removable by the sweeper once the lock drops.
const lockByteOffset = 0x7ffffffe

// lockFileExclusive takes the process-lifetime exclusive lock on a digest
// lock file: LockFileEx with FAIL_IMMEDIATELY so a held lock refuses
// instead of blocking. The OS releases it on ANY process death - the
// free stale-lock reclaim sweepOtherDigests rides on. Same pattern as
// the authority store's (internal/data/store), without its pid payload:
// the digest guard only needs held-or-not.
func lockFileExclusive(f *os.File) error {
	overlapped := &windows.Overlapped{Offset: lockByteOffset}
	return windows.LockFileEx(windows.Handle(f.Fd()), windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, overlapped)
}

// unlockFileExclusive releases lockFileExclusive's range (the sweeper's
// claim; a killed holder needs no call - the OS drops it).
func unlockFileExclusive(f *os.File) error {
	overlapped := &windows.Overlapped{Offset: lockByteOffset}
	return windows.UnlockFileEx(windows.Handle(f.Fd()), 0, 1, 0, overlapped)
}
