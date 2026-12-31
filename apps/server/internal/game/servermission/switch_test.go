/*
===========================================================================

switch_test.go - standalone boot and operator override precedence

===========================================================================
*/
package servermission

import (
	"bytes"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

/*
================
TestReadConfigFile
================
*/
func TestReadConfigFile(t *testing.T) {
	shipped, err := os.ReadFile(filepath.Join("..", "..", "..", DefaultFile))
	if err != nil {
		t.Fatal(err)
	}
	t.Chdir(t.TempDir())
	t.Setenv(EnvFile, "")
	if got, err := ReadConfigFile(); err != nil || !bytes.Equal(got, shipped) {
		t.Fatalf("standalone library differs from the production file: %v", err)
	}
	t.Setenv(EnvFile, DefaultFile)
	if _, err := ReadConfigFile(); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("explicit missing file: %v", err)
	}
	t.Setenv(EnvFile, "")
	if err := os.MkdirAll(filepath.Dir(DefaultFile), 0o700); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{DefaultFile, "operator.json"} {
		if path != DefaultFile {
			t.Setenv(EnvFile, path)
		}
		// Even malformed operator bytes must reach validation unchanged.
		if err := os.WriteFile(path, []byte(path), 0o600); err != nil {
			t.Fatal(err)
		}
		if got, err := ReadConfigFile(); err != nil || string(got) != path {
			t.Fatalf("expected %s, got %q, %v", path, got, err)
		}
	}
}
