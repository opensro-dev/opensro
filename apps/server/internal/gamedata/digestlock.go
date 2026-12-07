/*
===========================================================================

digestlock.go - the game-data cache keeps only the archive in use

materializeArchive publishes each archive under .game-data-cache/<digest>
and, until now, nothing ever removed a superseded digest: every archive
update left a full unpacked copy behind (#5005 measured three, 1.06 GB).

The guard is a lock file per digest, <digest>.lock beside the digest
directory. A process that materializes a digest takes the OS advisory
lock on its file (the data/store authority pattern: flock on Unix,
LockFileEx on Windows, released by the OS on any death) and holds it for
its whole life. After a successful materialize, the other digest
directories are swept: one whose lock a sweeper can take has no live
user - its owner exited, however it died - and goes; one whose lock is
held stays. Sweeping is best-effort and never fails the materialize that
triggered it: the next boot retries whatever a race or a busy file
spared.

===========================================================================
*/

package gamedata

import (
	"os"
	"path/filepath"
	"sync"
	"time"
)

// digestHexLength is the length of a fileSHA256 hex digest; a cache entry
// is only a sweep candidate when its name has exactly this shape, which
// keeps the sweep away from extraction temporaries and foreign files.
const digestHexLength = 64

// digestLockSuffix names a digest's lock file: <digest>.lock beside the
// digest directory under the same cache root.
const digestLockSuffix = ".lock"

// digestLockRetryLimit and digestLockRetryDelay bound how long taking a
// digest's lock waits out a sweeper, whose hold lasts one RemoveAll.
// 50 tries at 10 ms is half a second at boot, once.
const (
	digestLockRetryLimit = 50
	digestLockRetryDelay = 10 * time.Millisecond
)

// heldDigestLocks is this process's digest locks, by lock-file path. The
// OS lock alone cannot arbitrate in-process repeats (a second handle of
// the same process fails the exclusive lock like a foreign process
// would), so the first hold is remembered; there is no release - a
// digest this process materialized is in use for its whole life, and the
// OS frees the lock when it exits.
var heldDigestLocks = struct {
	sync.Mutex
	files map[string]*os.File
}{files: map[string]*os.File{}}

/*
================
holdDigestLock

Take (once per process) the OS advisory lock on a digest's lock file,
before its directory is read or published, so no peer's sweep can claim
it from here on. Contention is retried briefly (a sweeper holds the lock
only for one removal); a lock that stays contended belongs to a live
peer using the same content-addressed directory, which is safe to share
read-only, so materializing proceeds unguarded rather than failing.
================
*/
func holdDigestLock(cacheRoot, digest string) {
	path := filepath.Join(cacheRoot, digest+digestLockSuffix)
	heldDigestLocks.Lock()
	defer heldDigestLocks.Unlock()
	if heldDigestLocks.files[path] != nil {
		return
	}
	for range digestLockRetryLimit {
		file, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE, 0o600)
		if err != nil {
			return
		}
		if err := lockFileExclusive(file); err == nil {
			heldDigestLocks.files[path] = file
			return
		}
		_ = file.Close()
		time.Sleep(digestLockRetryDelay)
	}
}

/*
================
releaseDigestLock

Drop a holdDigestLock hold (unlock, close, remove the lock file). The
error paths of materializeArchive use it: a digest that failed to
materialize is not in use, so nothing may keep a peer's sweep - or a
test's cleanup - away from it. A successful materialize never releases:
its digest is in use for the process's whole life.
================
*/
func releaseDigestLock(cacheRoot, digest string) {
	path := filepath.Join(cacheRoot, digest+digestLockSuffix)
	heldDigestLocks.Lock()
	defer heldDigestLocks.Unlock()
	file := heldDigestLocks.files[path]
	if file == nil {
		return
	}
	delete(heldDigestLocks.files, path)
	_ = unlockFileExclusive(file)
	_ = file.Close()
	_ = os.Remove(path)
}

/*
================
sweepOtherDigests

Remove every digest directory under cacheRoot except keep, subject to
removeDigestIfUnused. Runs after a successful materialize (a fresh
publish or a cache hit alike), so the cache converges to the archive in
use even on boots that unpack nothing.
================
*/
func sweepOtherDigests(cacheRoot, keep string) {
	entries, err := os.ReadDir(cacheRoot)
	if err != nil {
		return
	}

	for _, entry := range entries {
		if entry.IsDir() && entry.Name() != keep && isDigestName(entry.Name()) {
			removeDigestIfUnused(cacheRoot, entry.Name())
		}
	}
}

/*
================
removeDigestIfUnused

Remove one digest directory when its lock can be taken: while the lock
is held the directory goes, so a user that arrives afterwards finds it
gone and extracts afresh, and a user already holding the lock makes the
claim fail and is left alone. The lock file goes last, after the lock
drops. Every failure is a skip, not an error - a racing or busy entry is
the next boot's work.
================
*/
func removeDigestIfUnused(cacheRoot, digest string) {
	lockPath := filepath.Join(cacheRoot, digest+digestLockSuffix)
	file, err := os.OpenFile(lockPath, os.O_RDWR|os.O_CREATE, 0o600)
	if err != nil {
		return
	}
	if err := lockFileExclusive(file); err != nil {
		_ = file.Close()
		return
	}
	_ = os.RemoveAll(filepath.Join(cacheRoot, digest))
	_ = unlockFileExclusive(file)
	_ = file.Close()
	_ = os.Remove(lockPath)
}

/*
================
isDigestName

Whether a cache-root entry name is a fileSHA256 hex digest.
================
*/
func isDigestName(name string) bool {
	if len(name) != digestHexLength {
		return false
	}
	for _, char := range name {
		if (char < '0' || char > '9') && (char < 'a' || char > 'f') {
			return false
		}
	}
	return true
}
