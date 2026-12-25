/*
===========================================================================

malloverrides_test.go - which mall file a catalogue build reads

===========================================================================
*/
package main

import (
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/item/commerce"
)

// mallFileText is a valid mall file.
const mallFileText = `{"offers":{"PACKAGE_A":{"silk":5}}}`

/*
================
TestCatalogueNeedsTheShardsMallFile

Off needs no file. On, a missing file stops the build, and this machine's
own copy stands in for the server's path.
================
*/
func TestCatalogueNeedsTheShardsMallFile(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "server-only.json")
	here := filepath.Join(t.TempDir(), "here.json")
	if err := os.WriteFile(here, []byte(mallFileText), 0o600); err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string]struct {
		server, local, want string
		fails               bool
	}{
		"off":               {local: here},
		"missing":           {server: missing, want: missing, fails: true},
		"own copy":          {server: missing, local: here, want: here},
		"own copy missing":  {server: here, local: missing, want: missing, fails: true},
		"the server's path": {server: here, want: here},
	} {
		t.Run(name, func(t *testing.T) {
			t.Setenv(commerce.EnvMallOverrides, c.server)
			t.Setenv(envMallOverridesHere, c.local)
			err := resolveMallOverrides()
			if (err != nil) != c.fails || os.Getenv(commerce.EnvMallOverrides) != c.want {
				t.Fatalf("%v, reads %q", err, os.Getenv(commerce.EnvMallOverrides))
			}
		})
	}
}
