package worldarea

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"opensro.online/server/internal/testsupport/clientdata"
)

func TestLiveAuthoredAreaCatalogPinsManyangLabContract(t *testing.T) {
	publicRoot, err := clientdata.ClientPublicRoot()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(publicRoot, filepath.FromSlash(CatalogPublicPath))); err != nil {
		t.Skipf("client public assets unavailable: %v", err)
	}
	catalog, err := Load(publicRoot)
	if err != nil {
		// The index is present but a file it names is not: the shared tree
		// is an older, incomplete build, so the pin has nothing to read.
		// Only absent data may skip, and only while the full gate does not
		// require the data - the gameDataVerdict rule (clientdata) (#5117).
		if errors.Is(err, os.ErrNotExist) && os.Getenv(clientdata.RequireEnv) != "1" {
			t.Skipf("client public tree is incomplete, the pin cannot run: %v", err)
		}
		t.Fatal(err)
	}
	assertManyangLabContract(t, catalog)
}

// The same contract over a scratch tree, so the loader's Manyang Lab
// behaviour is pinned on machines whose shared tree is absent or stale
// (#5117). The live test above keeps pinning the shipped catalog itself.
func TestCatalogFixturePinsManyangLabContract(t *testing.T) {
	root := writeAreaFixture(t, Area{
		Slug: "manyang-lab", RegionID: 0x7e7e, Access: "gm",
		Entry:                  Spawn{X: 10, Z: 10},
		Population:             []Population{{Codename: "MOB_CH_MANGNYANG", X: 20, Z: 20, MaxCount: 1}},
		WorldRegionsPublicPath: "/assets/world/manyang-lab/index.json",
		BundlePublicPath:       "/assets/world/manyang-lab/region-7e7e.json",
	})
	catalog, err := Load(root)
	if err != nil {
		t.Fatal(err)
	}
	assertManyangLabContract(t, catalog)
}

func assertManyangLabContract(t *testing.T, catalog *Catalog) {
	t.Helper()
	area, ok := catalog.Resolve("MANYANG-LAB")
	if !ok || area.RegionID != 0x7e7e || area.Access != "gm" || len(area.Population) != 1 ||
		area.Population[0].Codename != "MOB_CH_MANGNYANG" {
		t.Fatalf("manyang-lab = %+v, %v", area, ok)
	}
	if catalog.CanEnterRegion(area.RegionID, false) || !catalog.CanEnterRegion(area.RegionID, true) {
		t.Fatal("GM access grade is not enforced")
	}
	if !catalog.CanEnterRegion(0x62a8, false) {
		t.Fatal("ordinary world region was captured by authored-area policy")
	}

	copy := catalog.Areas()
	copy[0].Population[0].Codename = "MUTATED"
	again, _ := catalog.Resolve("manyang-lab")
	if again.Population[0].Codename != "MOB_CH_MANGNYANG" {
		t.Fatal("catalog exposed mutable population backing storage")
	}
}

// writeAreaFixture builds a scratch client-public tree whose catalog
// holds one area mirrored by its bundle, as Load requires.
func writeAreaFixture(t *testing.T, area Area) string {
	t.Helper()
	root := t.TempDir()
	bundlePath := filepath.Join(root, filepath.FromSlash(strings.TrimPrefix(area.BundlePublicPath, "/")))
	if err := os.MkdirAll(filepath.Dir(bundlePath), 0o755); err != nil {
		t.Fatal(err)
	}
	writeFixtureJSON(t, bundlePath, bundleFile{AuthoredArea: area})
	writeFixtureJSON(t, filepath.Join(root, filepath.FromSlash(CatalogPublicPath)), catalogFile{
		Format: "sro-authored-world-area-catalog", Version: 1, Areas: []Area{area},
	})
	return root
}

func writeFixtureJSON(t *testing.T, path string, value any) {
	t.Helper()
	contents, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, contents, 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestLoadRejectsCatalogBundlePopulationDrift(t *testing.T) {
	root := t.TempDir()
	bundlePath := filepath.Join(root, "assets", "world", "test", "region.json")
	if err := os.MkdirAll(filepath.Dir(bundlePath), 0o755); err != nil {
		t.Fatal(err)
	}
	area := Area{
		Slug: "test", RegionID: 0x1010, Access: "gm",
		Entry:                  Spawn{X: 10, Z: 10},
		Population:             []Population{{Codename: "MOB_A", X: 20, Z: 20, MaxCount: 1}},
		WorldRegionsPublicPath: "/assets/world/test/index.json",
		BundlePublicPath:       "/assets/world/test/region.json",
	}
	writeJSON := func(path string, value any) {
		contents, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, contents, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	drift := area
	drift.Population = append([]Population(nil), area.Population...)
	drift.Population[0].MaxCount = 2
	writeJSON(bundlePath, bundleFile{AuthoredArea: drift})
	writeJSON(filepath.Join(root, CatalogPublicPath), catalogFile{
		Format: "sro-authored-world-area-catalog", Version: 1, Areas: []Area{area},
	})
	if _, err := Load(root); err == nil {
		t.Fatal("population drift was accepted")
	}
}

func TestValidPublicAssetPath(t *testing.T) {
	t.Parallel()
	tests := map[string]bool{
		"/assets/world/test/region.json":       true,
		"assets/world/test/region.json":        false,
		"/assets/world/":                       false,
		"/assets/world/../secret.json":         false,
		"/assets/world/test/../../secret.json": false,
		`/assets/world/test\..\secret.json`:    false,
		" /assets/world/test/region.json":      false,
		"/assets/world//test/region.json":      false,
	}
	for value, want := range tests {
		t.Run(value, func(t *testing.T) {
			t.Parallel()
			if got := validPublicAssetPath(value); got != want {
				t.Fatalf("validPublicAssetPath(%q) = %v, want %v", value, got, want)
			}
		})
	}
}
