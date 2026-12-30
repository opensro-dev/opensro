/*
===========================================================================

clientdata.go - gate tests that need data derived from a game client

Many tests check the port against the real game data: the verified server
projection (apps/server/.generated/game-data), the raw client extraction
(the archives in the game root: SRO_GAME_ROOT or beside the main checkout)
or the published browser assets. That data is built locally from a client
the developer is permitted to use; it is never in the repository, so a
fresh clone and CI do not have it.

RequireGameData makes that explicit. Without the data a test skips with a
reason, so `pnpm check source` stays meaningful on a clean machine. Where the
data must be present - the full `pnpm check`, which sets
SRO_REQUIRE_GAME_DATA=1 - a missing piece fails the test instead, so nothing
is silently skipped where it matters.

Go's test cache validates only files inside the module. The projection is
inside it; the extraction and the published assets are not, so the gate
names their identity in SRO_GAME_DATA_IDENTITY and RequireGameData reads
it: a cached result is then reused only for the data it was produced from.

Present is not current. The gate compares the projection's build revision
with the pipeline that produces it (scripts/checks/gameDataFreshness.mjs)
and names a tree built before its producers last changed in
SRO_GAME_DATA_STALE. Such a tree skips like absent data (or fails under
SRO_REQUIRE_GAME_DATA=1), because a test that needs newer content would
otherwise fail with a content message and read as a broken branch (#4759).

Current is not native either. A tree built with feature switches on holds
their content imports, and the projection manifest names them ("imports").
RequireNativeGameData and RequireGameDataImport skip (or fail) a test whose
data the tree does not match, by the same rules (#4992).

This package depends only on config within the module, so game-data tests
can use it without a dependency cycle.

===========================================================================
*/
package clientdata

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"opensro.online/server/internal/config"
	"opensro.online/server/internal/testsupport/pk2"
)

// RequireEnv makes missing game data a test failure instead of a skip.
const RequireEnv = "SRO_REQUIRE_GAME_DATA"

// IdentityEnv carries the identity of the game data outside the module
// (check_go_server.mjs sets it). Reading it makes it part of every game-data
// test's cache key.
const IdentityEnv = "SRO_GAME_DATA_IDENTITY"

// The archive the textdata ships in, and the folder inside it.
const (
	textdataArchive = "Media.pk2"
	textdataFolder  = "server_dep/silkroad/textdata/"
)

// The main checkout's cache of the textdata laid out of the archive, one
// folder per archive identity (scripts/lib/state-layout.json:
// retail-textdata), and the staging prefix a laying writes under.
const (
	textdataCacheEntry = "retail-textdata"
	textdataStaging    = ".lay-"
	cacheFileMode      = 0o644
)

// StaleEnv names why the server projection is older than its producers
// (check_go_server.mjs sets it; empty means current or not judged).
const StaleEnv = "SRO_GAME_DATA_STALE"

/*
==================
RequireGameData

Skips (or, under SRO_REQUIRE_GAME_DATA=1, fails) the test unless the
verified server projection, the raw client extraction and the published
browser assets are all present. Call it first in any test that reads them.
A resolver error always fails: see gameDataVerdict.
==================
*/
func RequireGameData(t testing.TB) {
	t.Helper()
	missing, err := checkedGameData()
	switch verdict, reason := gameDataVerdict(missing, os.Getenv(StaleEnv), err, os.Getenv(RequireEnv) == "1"); verdict {
	case gameDataFail:
		t.Fatal(reason)
	case gameDataSkip:
		t.Skip(reason)
	}
}

// gameDataVerdict outcomes.
const (
	gameDataReady = iota
	gameDataSkip
	gameDataFail
)

/*
==================
gameDataVerdict

What RequireGameData does with one check. Only absent or stale data may
skip, and only while SRO_REQUIRE_GAME_DATA is off. A resolver error is never absent
data: a worktree holding its own generated tree, an unreadable worktree
link or a relative override names a broken setup, and skipping on it let a
plain `go test ./...` in such a worktree pass with every game-data test
skipped.
==================
*/
func gameDataVerdict(missing []string, stale string, err error, require bool) (int, string) {
	if err != nil {
		return gameDataFail, "game data cannot be located: " + err.Error()
	}
	if len(missing) == 0 && stale == "" {
		return gameDataReady, ""
	}
	if len(missing) == 0 {
		reason := "game data is older than its producers: " + stale
		if require {
			return gameDataFail, fmt.Sprintf("%s (%s=1 requires current data)", reason, RequireEnv)
		}
		return gameDataSkip, fmt.Sprintf("%s; rebuild it with `pnpm assets build` (set %s=1 to fail instead of skip)",
			reason, RequireEnv)
	}
	reason := "game data is not available"
	for _, path := range missing {
		reason += "\n\tmissing " + path
	}
	if require {
		return gameDataFail, fmt.Sprintf("%s (%s=1 requires it)", reason, RequireEnv)
	}
	return gameDataSkip, fmt.Sprintf("%s; build it with `pnpm assets build` (set %s=1 to fail instead of skip)",
		reason, RequireEnv)
}

var (
	checkOnce    sync.Once
	checkMissing []string
	checkErr     error
)

/*
==================
checkedGameData

missingGameData once per process, and the one read of IdentityEnv that puts
the game data's identity into the test cache key. Helpers call
RequireGameData inside per-row loops; checking the disk each time logged
~750k file operations for Go's test cache to re-validate on every run.
==================
*/
func checkedGameData() ([]string, error) {
	checkOnce.Do(func() {
		_ = os.Getenv(IdentityEnv)
		checkMissing, checkErr = missingGameData()
	})
	return checkMissing, checkErr
}

//============================================================================

/*
==================
RequireNativeGameData

RequireGameData, and the tree must hold no content import: the switches'
importers rewrite the extraction in place (Arabia, cap 110, Jupiter, ...),
so a test that pins native counts or rows cannot hold on a tree built with
them. A tree with imports, or one whose manifest predates the record,
skips (or fails under SRO_REQUIRE_GAME_DATA=1) naming the mismatch (#4992).
==================
*/
func RequireNativeGameData(t testing.TB) {
	t.Helper()
	requireImport(t, "")
}

/*
==================
RequireGameDataImport

RequireGameData, and the tree must have been built with the named content
import (its extracted/.opensro-<name>.json marker), for tests of a switch
whose rows only that import adds. Skips or fails like RequireNativeGameData.
==================
*/
func RequireGameDataImport(t testing.TB, name string) {
	t.Helper()
	requireImport(t, name)
}

/*
==================
GameDataImports

The content imports the tree was built with, empty for a native one. A tree
whose manifest predates the record stops the test as in
RequireNativeGameData.
==================
*/
func GameDataImports(t testing.TB) []string {
	t.Helper()
	RequireGameData(t)
	imports, err := checkedImports()
	if err == nil && len(imports) > 0 {
		return slices.Clone(imports)
	}
	RequireNativeGameData(t)
	return nil
}

/*
==================
requireImport

The shared body: want "" asks for a native tree.
==================
*/
func requireImport(t testing.TB, want string) {
	t.Helper()
	RequireGameData(t)
	imports, err := checkedImports()
	switch verdict, reason := importVerdict(imports, err, want, os.Getenv(RequireEnv) == "1"); verdict {
	case gameDataFail:
		t.Fatal(reason)
	case gameDataSkip:
		t.Skip(reason)
	}
}

/*
==================
importVerdict

What requireImport does with the manifest's imports; nil means the
manifest does not record them (built before #4992). A read error always
fails, as in gameDataVerdict.
==================
*/
func importVerdict(imports []string, err error, want string, require bool) (int, string) {
	if err != nil {
		return gameDataFail, "game-data manifest cannot be read: " + err.Error()
	}
	var reason string
	switch {
	case imports == nil:
		reason = "the game-data manifest does not record its content imports; rebuild it with `pnpm assets build`"
	case want == "" && len(imports) > 0:
		reason = "the test needs a native game-data tree, but it was built with the content imports " +
			strings.Join(imports, ", ") + "; build one with every SRO_* switch off"
	case want != "" && !slices.Contains(imports, want):
		reason = fmt.Sprintf("the test needs the content import %q, which the game-data tree was built without; "+
			"build it with that import's SRO_* switch on", want)
	default:
		return gameDataReady, ""
	}
	if require {
		return gameDataFail, fmt.Sprintf("%s (%s=1 requires matching data)", reason, RequireEnv)
	}
	return gameDataSkip, fmt.Sprintf("%s (set %s=1 to fail instead of skip)", reason, RequireEnv)
}

var (
	importsOnce sync.Once
	importsList []string
	importsErr  error
)

/*
==================
checkedImports

The projection manifest's "imports", read once per process like
checkedGameData. An empty list decodes as non-nil, so nil still means
the field is absent.
==================
*/
func checkedImports() ([]string, error) {
	importsOnce.Do(func() {
		path, err := projectionManifest()
		if err != nil {
			importsErr = err
			return
		}
		importsList, importsErr = readManifestImports(path)
	})
	return importsList, importsErr
}

/*
==================
readManifestImports
==================
*/
func readManifestImports(path string) ([]string, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var manifest struct {
		Imports []string `json:"imports"`
	}
	if err := json.Unmarshal(data, &manifest); err != nil {
		return nil, fmt.Errorf("decode %s: %w", path, err)
	}
	return manifest.Imports, nil
}

/*
==================
projectionManifest

The server projection's manifest: under SRO_SERVER_GAME_DATA_ROOT when set
(gamedata.EnvRoot), else in the main checkout's module tree.
==================
*/
func projectionManifest() (string, error) {
	if root := os.Getenv("SRO_SERVER_GAME_DATA_ROOT"); root != "" {
		return filepath.Join(root, "manifest.json"), nil
	}
	main, err := mainRepositoryRoot()
	if err != nil {
		return "", err
	}
	return filepath.Join(main, "apps", "server", ".generated", "game-data", "1.150", "server", "manifest.json"), nil
}

// GeneratedRootEnv names a shared generated tree; scripts/lib/generatedRoot.mjs
// owns the rule for the scripts and the client, this is its Go side.
const GeneratedRootEnv = "SRO_GENERATED_ROOT"

/*
==================
ClientPublicRoot

The published client tree: client-public under SRO_GENERATED_ROOT when it is
set (it must be absolute, as for the scripts), else the main checkout's
.generated/client-public. A worktree then reads the shared build with no
junction and no environment.
==================
*/
func ClientPublicRoot() (string, error) {
	if err := config.RequireSourceWorktreeClean(); err != nil {
		return "", err
	}
	if root := os.Getenv(GeneratedRootEnv); root != "" {
		if !filepath.IsAbs(root) {
			return "", fmt.Errorf("%s must be an absolute path, not %q", GeneratedRootEnv, root)
		}
		return filepath.Join(root, "client-public"), nil
	}
	main, err := mainRepositoryRoot()
	if err != nil {
		return "", err
	}
	return filepath.Join(main, ".generated", "client-public"), nil
}

/*
==================
missingGameData

Returns the data locations that do not exist. Explicit environment roots win
over the checkout layout, matching how the server resolves them.
==================
*/
func missingGameData() ([]string, error) {
	repository, err := repositoryRoot()
	if err != nil {
		return nil, err
	}
	gameRoot, err := resolveGameRoot(repository)
	if err != nil {
		return nil, err
	}
	projection, err := projectionManifest()
	if err != nil {
		return nil, err
	}
	publicRoot, err := ClientPublicRoot()
	if err != nil {
		return nil, err
	}
	required := []string{
		projection,
		filepath.Join(gameRoot, textdataArchive),
		filepath.Join(publicRoot, "assets", "packs", "manifest.json"),
	}
	return missingPaths(required, os.Stat)
}

/*
================
missingPaths

Only absence may skip game-data tests. Preserve inspection errors so the
gate inherited from PR349 fails them regardless of RequireEnv.
================
*/
func missingPaths(required []string, stat func(string) (os.FileInfo, error)) ([]string, error) {
	var missing []string
	for _, path := range required {
		if _, statErr := stat(path); errors.Is(statErr, os.ErrNotExist) {
			missing = append(missing, filepath.Clean(path))
		} else if statErr != nil {
			return nil, fmt.Errorf("inspect game data %s: %w", path, statErr)
		}
	}
	return missing, nil
}

/*
==================
RetailTextdataDir

The client's own textdata, read from Media.pk2 in the game root and laid
out once per archive in the main checkout's .state/cache/retail-textdata,
for tests that check the port against the shipped tables rather than the
verified server projection. The server's loaders read a folder, so the
tables are files there, named as the archive folds them (lower case).
Retail means native: the test skips (or fails under
SRO_REQUIRE_GAME_DATA=1) unless the tree holds no content import
(RequireNativeGameData), since the importers rewrite these very tables.
The archive follows the one rule every tool uses to find the game root.
==================
*/
func RetailTextdataDir(t testing.TB) string {
	t.Helper()
	RequireNativeGameData(t)
	repository, err := repositoryRoot()
	if err != nil {
		t.Fatalf("locate the repository: %v", err)
	}
	gameRoot, err := resolveGameRoot(repository)
	if err != nil {
		t.Fatalf("locate the game root: %v", err)
	}
	main, err := config.MainCheckoutRoot(repository)
	if err != nil {
		t.Fatalf("locate the main checkout: %v", err)
	}
	dir, err := layRetailTextdata(filepath.Join(gameRoot, textdataArchive), filepath.Join(main, ".state", "cache", textdataCacheEntry))
	if err != nil {
		t.Fatalf("lay the retail textdata: %v", err)
	}
	return dir
}

/*
==================
layRetailTextdata

The folder under cacheRoot that holds archivePath's textdata, laid the
first time this archive (its size and modification time) is asked for.
A laying writes into a staging folder and renames it into place, so a
reader never sees half a folder; a concurrent laying that loses the rename
leaves the winner's folder, whose bytes are the same.
==================
*/
func layRetailTextdata(archivePath, cacheRoot string) (string, error) {
	info, err := os.Stat(archivePath)
	if err != nil {
		return "", err
	}
	dir := filepath.Join(cacheRoot, fmt.Sprintf("%d-%d", info.Size(), info.ModTime().UnixNano()))
	if _, statErr := os.Stat(dir); statErr == nil {
		return dir, nil
	}
	if err := os.MkdirAll(cacheRoot, 0o755); err != nil {
		return "", err
	}
	staging, err := os.MkdirTemp(cacheRoot, textdataStaging)
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(staging)
	if err := writeTextdata(archivePath, staging); err != nil {
		return "", err
	}
	if err := os.Rename(staging, dir); err != nil {
		if _, statErr := os.Stat(dir); statErr == nil {
			return dir, nil
		}
		return "", err
	}
	return dir, nil
}

/*
==================
writeTextdata

Writes every file directly in the archive's textdata folder into dir,
under its folded name.
==================
*/
func writeTextdata(archivePath, dir string) error {
	archive, err := pk2.Open(archivePath)
	if err != nil {
		return err
	}
	defer archive.Close()
	for _, entry := range archive.Entries() {
		name := pk2.FoldASCII(entry.Path)
		rest, inFolder := strings.CutPrefix(name, textdataFolder)
		if !inFolder || strings.Contains(rest, "/") {
			continue
		}
		bytes, err := archive.Read(entry.Path)
		if err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(dir, rest), bytes, cacheFileMode); err != nil {
			return err
		}
	}
	return nil
}

/*
==================
resolveGameRoot

The directory holding extracted/, by the rule of scripts/build/world/paths.mjs
and scripts/core/sro_paths.py: SRO_GAME_ROOT when set, else the parent of the main
checkout (config.MainCheckoutRoot).
==================
*/
func resolveGameRoot(repository string) (string, error) {
	main, err := config.MainCheckoutRoot(repository)
	if err != nil {
		return "", err
	}
	if err := config.RequireNoWorktreeCopies(repository, main); err != nil {
		return "", err
	}
	if configured := strings.TrimSpace(os.Getenv("SRO_GAME_ROOT")); configured != "" {
		return filepath.Abs(configured)
	}
	return filepath.Join(main, ".."), nil
}

/*
==================
repositoryRoot

The rebuild checkout: two levels above the Go module (apps/server).
==================
*/
func repositoryRoot() (string, error) {
	dir, err := os.Getwd()
	if err != nil {
		return "", err
	}
	for {
		filename := filepath.Join(dir, "go.mod")
		if _, statErr := os.Stat(filename); statErr == nil {
			return filepath.Join(dir, "..", ".."), nil
		} else if !errors.Is(statErr, os.ErrNotExist) {
			return "", fmt.Errorf("inspect module marker %s: %w", filename, statErr)
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", errors.New("no go.mod above the test's working directory")
		}
		dir = parent
	}
}

/*
==================
mainRepositoryRoot

The main checkout of the rebuild checkout this test runs in, where the
built trees live (config.MainCheckoutRoot).
==================
*/
func mainRepositoryRoot() (string, error) {
	repository, err := repositoryRoot()
	if err != nil {
		return "", err
	}
	main, err := config.MainCheckoutRoot(repository)
	if err != nil {
		return "", err
	}
	return main, config.RequireNoWorktreeCopies(repository, main)
}
