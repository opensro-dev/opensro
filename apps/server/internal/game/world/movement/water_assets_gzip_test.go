/*
===========================================================================

water_assets_gzip_test.go - region bundles published as .json.gz alone

The client tree publishes its outdoor region bundles as .json.gz with no
raw .json beside them (#5038). A validator over that tree must load the
same surface from the .gz, and must keep its byte bound when it inflates.

===========================================================================
*/
package movement

import (
	"bytes"
	"compress/gzip"
	"os"
	"path/filepath"
	"testing"
)

/*
================
gzipInPlace

Replace a test asset with its .gz form, leaving no raw file.
================
*/
func gzipInPlace(t *testing.T, root, relative string) {
	t.Helper()
	path := filepath.Join(root, filepath.FromSlash(relative))
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var packed bytes.Buffer
	writer := gzip.NewWriter(&packed)
	if _, err := writer.Write(raw); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path+".gz", packed.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
}

func TestRegionBundleLoadsFromGzipOnlyTree(t *testing.T) {
	root := syntheticHeightRoot(t)
	gzipInPlace(t, root, "assets/world/outdoor/regions/region-6b4f.json")
	validator := NewWaterValidator(root)
	if _, ok := validator.TerrainHeightAt(0x6B4F, 100, 100); !ok {
		t.Fatal("a region published as .json.gz alone did not load")
	}
}

func TestGunzipMovementAssetKeepsTheByteBound(t *testing.T) {
	var packed bytes.Buffer
	writer := gzip.NewWriter(&packed)
	if _, err := writer.Write(make([]byte, maxMovementAssetBytes+1)); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := gunzipMovementAsset(packed.Bytes()); err == nil {
		t.Fatal("an archive inflating past the bound was accepted")
	}
}
