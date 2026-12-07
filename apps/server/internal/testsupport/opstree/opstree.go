/*
===========================================================================

opstree.go - tests that check the code against the private ops tree

The deployment tooling (Nomad job templates, release controls) lives in a
private repository. The release build lays that tree into the module as
ops/, beside the code it deploys, and runs the tests that compare the two
there. The ops repository's CI names its own tree instead (SRO_OPS_TREE),
so it runs these tests in a checkout as it stands: no module copy, and Go's
test cache keys on the variable and the files read. A public checkout has
neither, so those tests skip with a reason instead of failing.

===========================================================================
*/
package opstree

import (
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/config"
)

// The ops tree's folder, absolute, named by the ops repository's CI
// (scripts/ci.py shardsettings, ops #667). Unset, the tree is ops/ in
// the module, where the release build lays it.
const treeEnv = "SRO_OPS_TREE"

/*
================
Require

The ops tree's directory, or a skip when this checkout has none. Every
caller finds its files below the returned path. A named tree that is not
there fails: whoever named it meant the tests to run. The module is found
from the test's working directory (config.FindModuleRoot), never from
runtime.Caller: the gate compiles with -trimpath, which leaves no source
folder in the binary (scripts/lib/goEnvironment.mjs).
================
*/
func Require(t testing.TB) string {
	t.Helper()
	if named := os.Getenv(treeEnv); named != "" {
		return namedTree(t, named)
	}
	root, err := config.FindModuleRoot()
	if err != nil {
		t.Fatalf("opstree: cannot locate the module: %v", err)
	}
	dir := filepath.Join(root, "ops")
	info, err := os.Stat(dir)
	if os.IsNotExist(err) {
		t.Skip("needs the private ops tree beside the code (the release build lays it in as ops/), or " + treeEnv)
	}
	if err != nil {
		t.Fatal(err)
	}
	if !info.IsDir() {
		t.Fatalf("opstree: %s is not a directory", dir)
	}
	return dir
}

/*
================
namedTree

The tree SRO_OPS_TREE names, which must be an absolute folder.
================
*/
func namedTree(t testing.TB, dir string) string {
	t.Helper()
	if !filepath.IsAbs(dir) {
		t.Fatalf("opstree: %s=%s is not an absolute path", treeEnv, dir)
	}
	info, err := os.Stat(dir)
	if err != nil || !info.IsDir() {
		t.Fatalf("opstree: %s=%s is not a folder (%v)", treeEnv, dir, err)
	}
	return dir
}
