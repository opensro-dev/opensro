/*
===========================================================================

cas.go - immutable content-addressed blobs

Every byte the engine commits lives once, named by its sha256, under
root/ab/abcdef...; a blob is written by rename from the action's overlay
on the same volume (no copy), marked read-only, and never changed after.
A blob is verified when it is laid into the published folder: its bytes
are hashed as they are copied, and one that does not hash to its name is
reported corrupt and never laid (Verify / Lay).

===========================================================================
*/
package cas

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

// ErrCorrupt is a blob whose bytes are not its name.
var ErrCorrupt = errors.New("cas: blob does not hash to its name")

// Store is a blob folder.
type Store struct {
	Root string
	// Counts for the smoke lines.
	Hashed, HashedBytes, Laid, Moved int64
}

func (s *Store) Path(sha string) string { return filepath.Join(s.Root, sha[:2], sha) }

/*
================
HashFile
================
*/
func (s *Store) HashFile(file string) (string, int64, error) {
	f, err := os.Open(file)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return "", 0, err
	}
	s.Hashed++
	s.HashedBytes += n
	return hex.EncodeToString(h.Sum(nil)), n, nil
}

/*
================
Adopt

Take an overlay file into the store: hashed once, moved into place by
rename (the overlay is on the store's volume), or dropped when the blob
already exists. Returns its sha.
================
*/
func (s *Store) Adopt(file string) (string, error) {
	sha, _, err := s.HashFile(file)
	if err != nil {
		return "", err
	}
	target := s.Path(sha)
	if _, err := os.Stat(target); err == nil {
		return sha, os.Remove(file)
	}
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return "", err
	}
	if err := os.Rename(file, target); err != nil {
		return "", err
	}
	s.Moved++
	return sha, os.Chmod(target, 0o444)
}

/*
================
Lay

Copy a blob to target, hashing it on the way: a corrupt blob is reported
(ErrCorrupt) and target is left as it was. The copy is staged beside
target and renamed over it.
================
*/
func (s *Store) Lay(sha, target string) error {
	source, err := os.Open(s.Path(sha))
	if err != nil {
		return fmt.Errorf("cas: blob %s: %w", sha[:12], err)
	}
	defer source.Close()
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return err
	}
	staged := target + ".sro-laying"
	sink, err := os.Create(staged)
	if err != nil {
		return err
	}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(sink, h), source)
	closeErr := sink.Close()
	if err == nil {
		err = closeErr
	}
	if err != nil {
		os.Remove(staged)
		return err
	}
	s.Hashed++
	s.HashedBytes += n
	if hex.EncodeToString(h.Sum(nil)) != sha {
		os.Remove(staged)
		return fmt.Errorf("%w: %s", ErrCorrupt, sha[:12])
	}
	s.Laid++
	return os.Rename(staged, target)
}

/*
================
Verify

Whether a blob is present and hashes to its name.
================
*/
func (s *Store) Verify(sha string) error {
	got, _, err := s.HashFile(s.Path(sha))
	if err != nil {
		return err
	}
	if got != sha {
		return fmt.Errorf("%w: %s", ErrCorrupt, sha[:12])
	}
	return nil
}
