package enterworld

import (
	"path/filepath"
	"strings"
	"testing"

	"opensro.online/server/internal/testsupport/gamedatatest"
)

func TestLoadTextdataCatalogsFailsClosedBeforeNetworkAdmission(t *testing.T) {
	t.Parallel()

	_, err := LoadTextdataCatalogs(filepath.Join(t.TempDir(), "missing-textdata"))
	if err == nil {
		t.Fatal("missing authoritative textdata was accepted")
	}
	if !strings.Contains(err.Error(), "textdata readiness") {
		t.Fatalf("readiness error = %q, want an ownership-specific failure", err)
	}
}

func TestNewDevDepsRequiresTheLoadedTextdataOwner(t *testing.T) {
	t.Parallel()

	_, err := NewDevDeps(DevPaths{}, nil)
	if err == nil || !strings.Contains(err.Error(), "loaded authoritative textdata") {
		t.Fatalf("NewDevDeps nil textdata error = %v", err)
	}
}

/*
================
TestSetCatalogueLoadedBeforeAdmissionOnlyWhenEnabled
================
*/
func TestSetCatalogueLoadedBeforeAdmissionOnlyWhenEnabled(t *testing.T) {
	dir := gamedatatest.Paths(t).TextdataDir
	for _, flag := range []string{"off", "on"} {
		t.Setenv(EnvCap110SetBonuses, flag)
		tables, err := LoadTextdataCatalogs(dir)
		if err != nil {
			t.Fatal(err)
		}
		if loaded := tables.SetGroups.tiers != nil; loaded != (flag == "on") {
			t.Fatalf("set overlay loaded=%v at admission with flag %s", loaded, flag)
		}
	}
}
