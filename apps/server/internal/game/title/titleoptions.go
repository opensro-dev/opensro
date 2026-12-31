/*
===========================================================================

titleoptions.go - the worn title's magic option (#3502 slice D)

Later-native, not port-only: the later client's own title table
carries a stat option per title (RefMagicOptByTitle: title id,
magicoption param id, value), so it ships as the default with no
switch, like the name-line table in title.go. titleoptions.txt
(scripts/content/title_import.py, cut from the same Media.pk2)
carries one row per titled title:

	title id <TAB> option codename <TAB> value

The codename is the later magicoption.txt row's MATTR_* name; the
server joins it against its own v1.150 magicoption table when the
stats projection runs (internal/game/combat/titleoptions.go), so
this file never carries later param ids - the later and v1.150 id
spaces differ. Only the worn title's option applies; owning a title
changes nothing. Options whose codename the v1.150 table cannot
resolve (the move-speed, critical, party-damage and kindred titles)
apply nothing and are named in the boot audit at wiring time.

InitTitleOptions is the one load, at wiring time beside InitTitles;
a missing file leaves every title option-less.

===========================================================================
*/
package title

import (
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

// titleOptionsFile is the generated option table's name in the
// server textdata root.
const titleOptionsFile = "titleoptions.txt"

// Option is one title's magic option: the MATTR_* codename and the
// magnitude the title grants while worn.
type Option struct {
	Codename string
	Value    uint32
}

// optionTable is the loaded option set, replaced whole by
// InitTitleOptions before gameplay starts and read-only after.
var optionTable = map[uint32]Option{}

/*
================
InitTitleOptions

Loads titleoptions.txt from the server textdata root. A missing
file is not an error: the generated table is cut with the title
table, and without it titles simply grant no stats. A present
file must parse whole.
================
*/
func InitTitleOptions(textdataDir string) error {
	data, err := os.ReadFile(filepath.Join(textdataDir, titleOptionsFile))
	if os.IsNotExist(err) {
		log.Printf("titles: no %s; titles grant no stats", titleOptionsFile)
		optionTable = map[uint32]Option{}
		return nil
	}
	if err != nil {
		return fmt.Errorf("titles: %w", err)
	}
	parsed, err := ParseTitleOptions(data)
	if err != nil {
		return fmt.Errorf("titles: %w", err)
	}
	optionTable = parsed
	log.Printf("titles: %d title option(s) loaded", len(optionTable))
	return nil
}

/*
================
ParseTitleOptions

Parses the generated titleoptions.txt: one option per line,
id <TAB> codename <TAB> value, '#' comments and blank lines aside.
Strict, because a half-read table would stat some titles and not
their twins: a malformed row, a duplicate id or a zero value
refuses the whole file.
================
*/
func ParseTitleOptions(data []byte) (map[uint32]Option, error) {
	parsed := map[uint32]Option{}
	for lineNo, line := range strings.Split(string(data), "\n") {
		line = strings.TrimRight(line, "\r")
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fields := strings.Split(line, "\t")
		if len(fields) != 3 {
			return nil, fmt.Errorf("line %d: %d fields, want 3", lineNo+1, len(fields))
		}
		id, err := strconv.ParseUint(fields[0], 10, 32)
		if err != nil || id == 0 {
			return nil, fmt.Errorf("line %d: bad title id %q", lineNo+1, fields[0])
		}
		value, err := strconv.ParseUint(fields[2], 10, 32)
		if err != nil || value == 0 {
			return nil, fmt.Errorf("line %d: bad option value %q", lineNo+1, fields[2])
		}
		if fields[1] == "" {
			return nil, fmt.Errorf("line %d: empty option codename", lineNo+1)
		}
		if _, dup := parsed[uint32(id)]; dup {
			return nil, fmt.Errorf("line %d: duplicate title id %d", lineNo+1, id)
		}
		parsed[uint32(id)] = Option{Codename: fields[1], Value: uint32(value)}
	}
	return parsed, nil
}

/*
================
OptionOf

The magic option a worn title grants; false for id 0 and for
titles the option table does not carry (the name-line titles of
RefTitle 1..13 carry none).
================
*/
func OptionOf(id uint32) (Option, bool) {
	if IsPodium(id) {
		return Option{}, false
	}
	option, ok := optionTable[id]
	return option, ok
}

/*
================
OptionCodenames

The distinct option codenames the loaded table names, sorted: the
boot audit's input for reporting which options this build cannot
apply.
================
*/
func OptionCodenames() []string {
	seen := map[string]bool{}
	for _, option := range optionTable {
		seen[option.Codename] = true
	}
	codenames := make([]string, 0, len(seen))
	for codename := range seen {
		codenames = append(codenames, codename)
	}
	sort.Strings(codenames)
	return codenames
}
