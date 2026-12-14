/*
===========================================================================

main.go - read-only rehearsal of beta builds from a JSON stream

===========================================================================
*/
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/progression"
	"os"
)

/*
================
main
================
*/
func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "usage: sro-mastery-audit <server textdata directory> < characters.ndjson")
		os.Exit(2)
	}
	if err := audit(os.Stdin, os.Args[1]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

/*
================
audit
================
*/
func audit(input io.Reader, dir string) error {
	skills := enterworld.NewTextdataSkillsWithTomb(dir, true)
	if err := skills.Load(); err != nil {
		return err
	}
	levels := enterworld.NewTextdataLevels(dir)
	dec := json.NewDecoder(input)
	var seen, changed, failed int
	var refunded int64
	for {
		var c domain.Character
		err := dec.Decode(&c)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return err
		}
		seen++
		next, err := progression.LegacyBuild(&c, skills, levels)
		if err != nil {
			failed++
			continue
		}
		if next == nil {
			continue
		}
		again, err := progression.LegacyBuild(next, skills, levels)
		if err != nil || again != nil {
			return fmt.Errorf("non-idempotent rebuild")
		}
		changed++
		refunded += *next.SkillPoints
		if c.SkillPoints != nil {
			refunded -= *c.SkillPoints
		}
	}
	fmt.Printf("checked=%d changed=%d refused=%d refundedSP=%d\n", seen, changed, failed, refunded)
	if seen == 0 || failed != 0 {
		return fmt.Errorf("incomplete rehearsal")
	}
	return nil
}
