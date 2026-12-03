/*
===========================================================================

clientdata_test.go - the game-data gate finds the game root like the build

The asset build (scripts/build/world/paths.mjs) and the Python tools
(scripts/core/sro_paths.py) look for extracted/ in SRO_GAME_ROOT or beside the
main checkout. The gate must look in the same place, or a checkout the
build accepts skips its game-data tests. Only absent data may skip: a
setup the resolvers refuse fails the test.

===========================================================================
*/
package clientdata

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"opensro.online/server/internal/config"
	"opensro.online/server/internal/testsupport/pk2"
)

/*
================
TestResolveGameRoot
================
*/
func TestResolveGameRoot(t *testing.T) {
	workspace := t.TempDir()
	main := filepath.Join(workspace, "OpenSRO")
	if err := os.MkdirAll(filepath.Join(main, ".git", "worktrees", "feature"), 0o755); err != nil {
		t.Fatal(err)
	}
	linked := filepath.Join(workspace, "elsewhere", "feature")
	if err := os.MkdirAll(linked, 0o755); err != nil {
		t.Fatal(err)
	}
	link := "gitdir: " + filepath.Join(main, ".git", "worktrees", "feature") + "\n"
	if err := os.WriteFile(filepath.Join(linked, ".git"), []byte(link), 0o644); err != nil {
		t.Fatal(err)
	}
	configured := filepath.Join(workspace, "client")

	cases := []struct {
		name       string
		repository string
		env        string
		want       string
	}{
		{"main checkout", main, "", workspace},
		{"linked worktree", linked, "", workspace},
		{"SRO_GAME_ROOT", linked, configured, configured},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Setenv("SRO_GAME_ROOT", c.env)
			got, err := resolveGameRoot(c.repository)
			if err != nil {
				t.Fatal(err)
			}
			if filepath.Clean(got) != filepath.Clean(c.want) {
				t.Fatalf("game root %s, want %s", got, c.want)
			}
		})
	}
}

/*
================
TestGameDataVerdict

Absent or stale data skips, or fails under SRO_REQUIRE_GAME_DATA=1, and a
stale skip names why. A resolver error fails either way, including the
worktree guard's real refusal.
================
*/
func TestGameDataVerdict(t *testing.T) {
	workspace := t.TempDir()
	main := filepath.Join(workspace, "main")
	worktree := filepath.Join(workspace, "wt")
	for _, dir := range []string{filepath.Join(main, ".git", "worktrees", "wt"), filepath.Join(worktree, ".generated")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("SRO_GENERATED_ROOT", "")
	t.Setenv("SRO_SERVER_GAME_DATA_ROOT", "")
	guard := config.RequireNoWorktreeCopies(worktree, main)
	if guard == nil {
		t.Fatal("the worktree guard accepted a worktree holding its own .generated")
	}
	missing := []string{filepath.Join(workspace, "extracted")}
	stale := "built from 481128124; scripts/build/server/buildServerGameDataBundle.mjs changed since"
	cases := []struct {
		name    string
		missing []string
		stale   string
		err     error
		require bool
		want    int
	}{
		{"present", nil, "", nil, false, gameDataReady},
		{"absent", missing, "", nil, false, gameDataSkip},
		{"absent, required", missing, "", nil, true, gameDataFail},
		{"stale", nil, stale, nil, false, gameDataSkip},
		{"stale, required", nil, stale, nil, true, gameDataFail},
		{"worktree guard", nil, "", guard, false, gameDataFail},
		{"worktree guard with stale data", nil, stale, guard, false, gameDataFail},
		{"worktree guard with absent data", missing, "", guard, false, gameDataFail},
		{"unreadable link", nil, "", errors.New("unreadable worktree link"), false, gameDataFail},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, reason := gameDataVerdict(c.missing, c.stale, c.err, c.require)
			if got != c.want {
				t.Fatalf("verdict %d, want %d (%s)", got, c.want, reason)
			}
			if c.err == nil && c.stale != "" && !strings.Contains(reason, c.stale) {
				t.Fatalf("reason %q does not name why the data is stale", reason)
			}
			if c.err != nil && !strings.Contains(reason, c.err.Error()) {
				t.Fatalf("reason %q does not name the resolver error", reason)
			}
		})
	}
}

/*
================
TestMissingPathsInspection

The real discovery helper must propagate failures to the PR349 verdict;
testing the verdict alone cannot catch an error swallowed during stat.
================
*/
func TestMissingPathsInspection(t *testing.T) {
	root := t.TempDir()
	present := filepath.Join(root, "present")
	if err := os.WriteFile(present, []byte("fixture"), 0o600); err != nil {
		t.Fatal(err)
	}
	absent := filepath.Join(root, "absent")
	missing, err := missingPaths([]string{present, absent}, os.Stat)
	if err != nil || len(missing) != 1 || missing[0] != absent {
		t.Fatalf("missing paths = %v, %v", missing, err)
	}
	for _, cause := range []error{os.ErrPermission, errors.New("device read failure")} {
		stat := func(name string) (os.FileInfo, error) {
			if name == present {
				return nil, &os.PathError{Op: "stat", Path: name, Err: cause}
			}
			return os.Stat(name)
		}
		missing, err := missingPaths([]string{absent, present}, stat)
		if !errors.Is(err, cause) || !strings.Contains(err.Error(), present) {
			t.Fatalf("inspection error = %v; want cause and path", err)
		}
		if verdict, _ := gameDataVerdict(missing, "", err, false); verdict != gameDataFail {
			t.Fatalf("inspection failure became verdict %d", verdict)
		}
	}
}

/*
================
TestExplicitClientRootStillGuardsServerTree
================
*/
func TestExplicitClientRootStillGuardsServerTree(t *testing.T) {
	workspace := t.TempDir()
	main := filepath.Join(workspace, "main")
	worktree := filepath.Join(workspace, "wt")
	module := filepath.Join(worktree, "apps", "server")
	for _, dir := range []string{filepath.Join(main, ".git", "worktrees", "wt"), filepath.Join(module, ".generated")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(worktree, ".git"), []byte("gitdir: "+filepath.Join(main, ".git", "worktrees", "wt")), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Chdir(module)
	t.Setenv(GeneratedRootEnv, filepath.Join(workspace, "shared"))
	t.Setenv("SRO_SERVER_GAME_DATA_ROOT", "")
	t.Setenv("SRO_GAME_ROOT", filepath.Join(workspace, "retail"))
	if _, err := ClientPublicRoot(); err == nil || !strings.Contains(err.Error(), filepath.Join(module, ".generated")) {
		t.Fatalf("explicit client root bypassed server guard: %v", err)
	}
	if _, err := resolveGameRoot(worktree); err == nil || !strings.Contains(err.Error(), "own generated tree") {
		t.Fatalf("explicit retail root bypassed guard: %v", err)
	}
	t.Setenv("SRO_SERVER_GAME_DATA_ROOT", filepath.Join(workspace, "projection"))
	if got, err := ClientPublicRoot(); err != nil || got != filepath.Join(workspace, "shared", "client-public") {
		t.Fatalf("both trees overridden: %q, %v", got, err)
	}
}

/*
================
TestExplicitClientRootOutsideCheckout
================
*/
func TestExplicitClientRootOutsideCheckout(t *testing.T) {
	workspace := t.TempDir()
	t.Chdir(workspace)
	t.Setenv(GeneratedRootEnv, filepath.Join(workspace, "shared"))
	t.Setenv("SRO_SERVER_GAME_DATA_ROOT", "")
	if got, err := ClientPublicRoot(); err != nil || got != filepath.Join(workspace, "shared", "client-public") {
		t.Fatalf("external client root = %q, %v", got, err)
	}
}

/*
================
TestImportVerdict

The manifest's "imports" decide whether a test that pins native data, or
one that needs a switch's import, may run (#4992). Each manifest is read
from disk, so an absent field (a tree built before the record) stays
apart from an empty list (a native tree). A mismatch skips naming it, or
fails under SRO_REQUIRE_GAME_DATA=1; a manifest that cannot be read fails.
================
*/
func TestImportVerdict(t *testing.T) {
	root := t.TempDir()
	manifests := map[string]string{
		"native":   `{"format":"sro-game-data-bundle","imports":[]}`,
		"imported": `{"format":"sro-game-data-bundle","imports":["battle-arena","styria"]}`,
		"unknown":  `{"format":"sro-game-data-bundle"}`,
	}
	for name, body := range manifests {
		if err := os.WriteFile(filepath.Join(root, name+".json"), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	cases := []struct {
		manifest string
		want     string
		require  bool
		verdict  int
		names    string
	}{
		{"native", "", false, gameDataReady, ""},
		{"native", "battle-arena", false, gameDataSkip, "battle-arena"},
		{"native", "battle-arena", true, gameDataFail, "battle-arena"},
		{"imported", "", false, gameDataSkip, "battle-arena, styria"},
		{"imported", "", true, gameDataFail, "battle-arena, styria"},
		{"imported", "styria", false, gameDataReady, ""},
		{"imported", "arabia", false, gameDataSkip, "arabia"},
		{"unknown", "", false, gameDataSkip, "does not record"},
		{"unknown", "styria", true, gameDataFail, "does not record"},
		{"absent", "", false, gameDataFail, "absent.json"},
	}
	for _, c := range cases {
		t.Run(fmt.Sprintf("%s/%q/require=%v", c.manifest, c.want, c.require), func(t *testing.T) {
			imports, err := readManifestImports(filepath.Join(root, c.manifest+".json"))
			verdict, reason := importVerdict(imports, err, c.want, c.require)
			if verdict != c.verdict {
				t.Fatalf("verdict %d, want %d (%s)", verdict, c.verdict, reason)
			}
			if !strings.Contains(reason, c.names) {
				t.Fatalf("reason %q does not name %q", reason, c.names)
			}
		})
	}
}

/*
==================
TestRetailTextdataLaysTheArchiveFolder

The laid folder holds every file directly in Media.pk2's textdata folder,
byte for byte under its folded name, and a second ask reuses it. Skips
without the game's archive.
==================
*/
func TestRetailTextdataLaysTheArchiveFolder(t *testing.T) {
	repository, err := repositoryRoot()
	if err != nil {
		t.Fatalf("locate the repository: %v", err)
	}
	gameRoot, err := resolveGameRoot(repository)
	if err != nil {
		t.Fatalf("locate the game root: %v", err)
	}
	archivePath := filepath.Join(gameRoot, textdataArchive)
	if _, statErr := os.Stat(archivePath); statErr != nil {
		t.Skipf("no game archive: %v", statErr)
	}
	cache := t.TempDir()
	dir, err := layRetailTextdata(archivePath, cache)
	if err != nil {
		t.Fatalf("lay: %v", err)
	}
	again, err := layRetailTextdata(archivePath, cache)
	if err != nil || again != dir {
		t.Fatalf("second lay = %q, %v; want %q", again, err, dir)
	}
	archive, err := pk2.Open(archivePath)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer archive.Close()
	laid, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(laid) == 0 {
		t.Fatal("no textdata laid")
	}
	for _, file := range laid {
		want, err := archive.Read(textdataFolder + file.Name())
		if err != nil {
			t.Fatalf("archive read %s: %v", file.Name(), err)
		}
		got, err := os.ReadFile(filepath.Join(dir, file.Name()))
		if err != nil || !bytes.Equal(got, want) {
			t.Fatalf("%s differs from the archive (%v)", file.Name(), err)
		}
	}
}
