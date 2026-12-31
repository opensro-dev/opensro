/*
===========================================================================

gamedatatest.go - the verified game-data projection for tests

Tests locate the server projection through gamedata.Resolve, the same owner
the server uses, never through a path of their own. A hand-counted
"../../../../.." breaks when the projection or the package moves, and did:
several tests climbed out of the repository and silently read nothing.

Each accessor first gates on clientdata.RequireGameData, so a machine without
missing game data skips (or, under SRO_REQUIRE_GAME_DATA=1, fails) instead
of erroring deep inside a loader.

The projection resolves once per test process. gamedata.Resolve
re-identifies the artifact on disk on every call, which a long-running
server wants; a test binary calling it per test (quest: 201 times) turned
each call's file checks into thousands of lines Go's test cache
re-validates on every cached run.

===========================================================================
*/
package gamedatatest

import (
	"sync"
	"testing"

	"opensro.online/server/internal/gamedata"
	"opensro.online/server/internal/testsupport/clientdata"
)

var (
	resolveOnce  sync.Once
	resolved     gamedata.Paths
	errResolving error
)

/*
================
resolve

gamedata.Resolve, once per process.
================
*/
func resolve() (gamedata.Paths, error) {
	resolveOnce.Do(func() {
		resolved, errResolving = gamedata.Resolve()
	})
	return resolved, errResolving
}

/*
================
Paths

The verified projection, or the test stops.
================
*/
func Paths(t testing.TB) gamedata.Paths {
	t.Helper()
	clientdata.RequireGameData(t)
	paths, err := resolve()
	if err != nil {
		t.Fatalf("resolve server game-data projection: %v", err)
	}
	return paths
}

/*
================
TextdataDir
================
*/
func TextdataDir(t testing.TB) string {
	t.Helper()
	return Paths(t).TextdataDir
}

/*
================
WorldAuthorityDir
================
*/
func WorldAuthorityDir(t testing.TB) string {
	t.Helper()
	return Paths(t).WorldAuthorityDir
}

/*
================
TextdataDirOrEmpty

For lazily built shared fixtures whose loaders run outside a test's scope
(called on first use, inside a test - never at package initialization,
which precedes the test log): the verified textdata directory, or "" when
the projection is absent. Loaders given ""
report missing data when a test uses them, and such tests call
clientdata.RequireGameData first.
================
*/
func TextdataDirOrEmpty() string {
	paths, err := resolve()
	if err != nil {
		return ""
	}
	return paths.TextdataDir
}

// Imports that add to families the native tests count.
const (
	// ImportCap110Skills adds the skill ranks of levels 91 to 100.
	ImportCap110Skills = "cap110-skills"
	// ImportPetsArchive adds pets of the archive clients.
	ImportPetsArchive = "pets-archive"
)

/*
================
Shipped

How many rows of a family the tree under test holds: the native count and
what each content import adds to it. A release is built with imports, so a
test that pins only the native count says nothing about the data players
get; this one stays exact on both.
================
*/
func Shipped(t testing.TB, native int, added map[string]int) int {
	t.Helper()
	count := native
	for _, name := range clientdata.GameDataImports(t) {
		count += added[name]
	}
	return count
}
