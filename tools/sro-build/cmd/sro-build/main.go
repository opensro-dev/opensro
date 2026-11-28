/*
===========================================================================

sro-build - incremental build engine (prototype)

	sro-build -repo <checkout> -home <game home> -state <dir> -out <dir>
	          [-config slice.json] [-deadline 5s] [-release]

Runs the actions of the config against the checkout. Each action reruns
only when a file, asset, variable or toolchain it actually read changed;
see internal/engine. Exit 0 when every action is built, 1 otherwise.

===========================================================================
*/
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"opensro.online/sro-build/internal/engine"
)

func main() {
	repo := flag.String("repo", ".", "the checkout to build")
	home := flag.String("home", "", "the folder pinned archives are relative to")
	state := flag.String("state", "", "the engine's database, content store and extractions")
	out := flag.String("out", "", "the output folder")
	config := flag.String("config", "", "the build description (default: <repo>/tools/sro-build/slice.json)")
	deadline := flag.Duration("deadline", 5*time.Second, "the hard limit of one action")
	extractDeadline := flag.Duration("extract-deadline", 60*time.Second, "the hard limit of one archive extraction (once per content version)")
	release := flag.Bool("release", false, "refuse a checkout with uncommitted changes")
	python := flag.String("python", defaultPython(), "the interpreter command, space separated")
	flag.Parse()
	if *home == "" || *state == "" || *out == "" {
		fmt.Fprintln(os.Stderr, "sro-build: -home, -state and -out are required")
		os.Exit(2)
	}
	if *config == "" {
		*config = filepath.Join(*repo, "tools", "sro-build", "slice.json")
	}
	raw, err := os.ReadFile(*config)
	if err != nil {
		fail(err)
	}
	var cfg engine.Config
	if err := json.Unmarshal(raw, &cfg); err != nil {
		fail(fmt.Errorf("%s: %w", *config, err))
	}
	abs := func(p string) string { a, _ := filepath.Abs(p); return a }
	report, err := engine.Build(cfg, engine.Options{Repo: abs(*repo), Home: abs(*home), State: abs(*state), Out: abs(*out),
		Python: strings.Fields(*python), Deadline: *deadline, ExtractDeadline: *extractDeadline, Release: *release})
	if report != nil {
		for _, a := range report.Actions {
			line := fmt.Sprintf("%-14s %-7s %8.1f ms", a.Name, a.Outcome, float64(a.Took.Microseconds())/1000)
			if a.Why != "" {
				line += "  (" + a.Why + ")"
			}
			fmt.Println(line)
		}
		fmt.Printf("build %.1f ms: head %.9s, %d dirty, %d git calls, %d workers, %d bytes hashed, %d files laid\n",
			float64(report.Took.Microseconds())/1000, report.Head, report.Dirty, report.GitCalls, report.Workers, report.HashedBytes, report.Laid)
	}
	if err != nil {
		fail(err)
	}
}

func defaultPython() string {
	if runtime.GOOS == "windows" {
		return "py -3"
	}
	return "python3"
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "sro-build:", err)
	os.Exit(1)
}
