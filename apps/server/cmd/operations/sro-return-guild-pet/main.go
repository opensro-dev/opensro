/*
===========================================================================

main.go - Preview or return an independently verified legacy pet on a stopped shard.

===========================================================================
*/
package main

import (
	"flag"
	"fmt"
	"os"

	"opensro.online/server/internal/data/store"
)

/*
================
main
================
*/
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

/*
================
run
================
*/
func run() error {
	var q store.GuildPetReturn
	dir := flag.String("authority-dir", "", "stopped authority directory with verified backup")
	confirm := flag.String("apply", "", "confirmation digest from the reviewed preview")
	flag.StringVar(&q.Division, "division", "", "division")
	flag.StringVar(&q.Name, "character", "", "exact depositor name")
	flag.StringVar(&q.Scroll, "scroll", "", "exact item codename")
	flag.Int64Var(&q.CharacterID, "character-id", 0, "depositor character id")
	flag.Int64Var(&q.GuildID, "guild", 0, "guild id")
	flag.Int64Var(&q.Slot, "slot", -1, "stored guild slot")
	flag.Int64Var(&q.DepositSeq, "deposit", 0, "reviewed item ledger sequence")
	flag.Parse()
	if flag.NArg() != 0 || *dir == "" || q.Division == "" || q.Name == "" || q.Scroll == "" || q.CharacterID <= 0 || q.GuildID <= 0 || q.Slot < 0 || q.DepositSeq <= 0 {
		return fmt.Errorf("all transfer identifiers and authority directory required, see -help")
	}
	s, err := store.Open(*dir, store.Options{RequireStore: true})
	if err != nil {
		return err
	}
	defer s.Close()
	preview, err := s.ReturnGuildPetOffline(q, *confirm)
	if err != nil {
		return err
	}
	mode := "PREVIEW"
	if *confirm != "" {
		mode = "COMMITTED"
	}
	fmt.Printf("%s division=%s guild=%d source=%d deposit=%d scroll=%s cargo=%d recipient=%s id=%d bag=%d confirmation=%s\n", mode, q.Division, q.GuildID, q.Slot, q.DepositSeq, q.Scroll, preview.Cargo, q.Name, q.CharacterID, preview.Destination, preview.Confirmation)
	return nil
}
