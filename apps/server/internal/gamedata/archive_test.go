package gamedata

import (
	"compress/gzip"
	"encoding/binary"
	"io/fs"
	"opensro.online/server/internal/testsupport/clientdata"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

func TestMaterializeArchiveRoundTripsVerifiedProjection(t *testing.T) {
	clientdata.RequireGameData(t)
	root, manifestDigest := writeTestBundle(t, nil)
	archive := filepath.Join(t.TempDir(), "server.srogz")
	writeTestArchive(t, archive, root)
	// materializeArchive returns an absolute, cleaned path; TMP may not be.
	cache := realTempDir(t)
	t.Setenv(EnvCacheRoot, cache)

	materialized, err := materializeArchive(archive)
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := Open(materialized, manifestDigest)
	if err != nil {
		t.Fatalf("open materialized projection: %v", err)
	}
	if bundle.Root != materialized || !strings.HasPrefix(materialized, cache+string(filepath.Separator)) {
		t.Fatalf("unexpected materialized root %q", materialized)
	}

	again, err := materializeArchive(archive)
	if err != nil {
		t.Fatal(err)
	}
	if again != materialized {
		t.Fatalf("content-addressed cache changed: %q != %q", again, materialized)
	}
}

/*
================
TestMaterializeArchiveSweepsStaleDigests

Rule 3 of #5005: after a materialize, the cache keeps only the archive
in use. A digest this process holds (an earlier materialize) and a
digest a peer holds (its lock taken) survive; a leftover digest whose
lock nobody holds - the state a dead process leaves - goes, lock file
and all. Entries that are not digest-shaped are never the sweep's.
================
*/
func TestMaterializeArchiveSweepsStaleDigests(t *testing.T) {
	cache := realTempDir(t)
	t.Setenv(EnvCacheRoot, cache)

	rootA, manifestA := writeTestBundle(t, nil)
	archiveA := filepath.Join(t.TempDir(), "a.srogz")
	writeTestArchive(t, archiveA, rootA)
	materializedA, err := materializeArchive(archiveA)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Open(materializedA, manifestA); err != nil {
		t.Fatalf("open first materialized projection: %v", err)
	}

	// A leftover digest from a dead run: directory, a payload file and
	// its lock file, held by nobody.
	stale := strings.Repeat("a", digestHexLength)
	staleDir := filepath.Join(cache, stale)
	if err := os.MkdirAll(staleDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(staleDir, ManifestFilename), []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cache, stale+digestLockSuffix), []byte(""), 0o600); err != nil {
		t.Fatal(err)
	}

	// A digest a live peer holds: same shape, but its lock is taken.
	held := strings.Repeat("b", digestHexLength)
	heldDir := filepath.Join(cache, held)
	if err := os.MkdirAll(heldDir, 0o700); err != nil {
		t.Fatal(err)
	}
	peerLock, err := os.OpenFile(filepath.Join(cache, held+digestLockSuffix), os.O_RDWR|os.O_CREATE, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	if err := lockFileExclusive(peerLock); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = unlockFileExclusive(peerLock)
		_ = peerLock.Close()
	}()

	// Foreign files are not the sweep's business.
	foreign := filepath.Join(cache, "keep-me.txt")
	if err := os.WriteFile(foreign, []byte(""), 0o600); err != nil {
		t.Fatal(err)
	}

	rootB, _ := writeTestBundle(t, func(manifest *Manifest) { manifest.DataVersion = "test.2" })
	archiveB := filepath.Join(t.TempDir(), "b.srogz")
	writeTestArchive(t, archiveB, rootB)
	materializedB, err := materializeArchive(archiveB)
	if err != nil {
		t.Fatal(err)
	}
	if materializedB == materializedA {
		t.Fatal("second archive materialized over the first digest")
	}

	for name, want := range map[string]bool{
		stale:         false,
		held:          true,
		"keep-me.txt": true,
	} {
		_, statErr := os.Stat(filepath.Join(cache, name))
		if got := statErr == nil; got != want {
			t.Errorf("cache entry %q present = %v, want %v", name, got, want)
		}
	}
	if _, err := os.Stat(filepath.Join(cache, stale+digestLockSuffix)); !os.IsNotExist(err) {
		t.Errorf("stale digest lock file survived: %v", err)
	}
	// This process materialized A itself, so A's digest is in use and stays.
	if _, err := os.Stat(materializedA); err != nil {
		t.Errorf("digest held by this process was swept: %v", err)
	}
}

func TestMaterializeArchiveRejectsTraversal(t *testing.T) {
	archive := filepath.Join(t.TempDir(), "unsafe.srogz")
	writeArchiveRecords(t, archive, []archiveTestRecord{{path: "../escape.txt", contents: []byte("escape")}})
	cache := t.TempDir()
	t.Setenv(EnvCacheRoot, cache)

	_, err := materializeArchive(archive)
	if err == nil || !strings.Contains(err.Error(), "unsafe") {
		t.Fatalf("traversal error = %v", err)
	}
	if _, statErr := os.Stat(filepath.Join(cache, "escape.txt")); !os.IsNotExist(statErr) {
		t.Fatalf("archive escaped extraction root: %v", statErr)
	}
}

type archiveTestRecord struct {
	path     string
	contents []byte
}

func writeTestArchive(t *testing.T, archive, root string) {
	t.Helper()
	var records []archiveTestRecord
	err := filepath.WalkDir(root, func(filename string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			return nil
		}
		contents, err := os.ReadFile(filename)
		if err != nil {
			return err
		}
		relative, err := filepath.Rel(root, filename)
		if err != nil {
			return err
		}
		records = append(records, archiveTestRecord{
			path:     filepath.ToSlash(relative),
			contents: contents,
		})
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	sort.Slice(records, func(left, right int) bool { return records[left].path < records[right].path })
	writeArchiveRecords(t, archive, records)
}

func writeArchiveRecords(t *testing.T, archive string, records []archiveTestRecord) {
	t.Helper()
	output, err := os.Create(archive)
	if err != nil {
		t.Fatal(err)
	}
	compressed := gzip.NewWriter(output)
	mustWriteArchive(t, compressed, []byte(archiveMagic))
	var count [4]byte
	binary.LittleEndian.PutUint32(count[:], uint32(len(records)))
	mustWriteArchive(t, compressed, count[:])
	for _, record := range records {
		pathBytes := []byte(record.path)
		var header [12]byte
		binary.LittleEndian.PutUint32(header[:4], uint32(len(pathBytes)))
		binary.LittleEndian.PutUint64(header[4:], uint64(len(record.contents)))
		mustWriteArchive(t, compressed, header[:])
		mustWriteArchive(t, compressed, pathBytes)
		mustWriteArchive(t, compressed, record.contents)
	}
	if err := compressed.Close(); err != nil {
		t.Fatal(err)
	}
	if err := output.Close(); err != nil {
		t.Fatal(err)
	}
}

func mustWriteArchive(t *testing.T, output *gzip.Writer, contents []byte) {
	t.Helper()
	if _, err := output.Write(contents); err != nil {
		t.Fatal(err)
	}
}
