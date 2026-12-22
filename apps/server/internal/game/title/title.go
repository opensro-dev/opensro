/*
===========================================================================

title.go - the later client's title table (#3502): which title id prints
how on a name line

Later-native, not port-only: the title system is the later client's own
(build 1696), so it ships as the default with no switch (the owner's
later-native rule). titles.txt (scripts/content/title_import.py, cut from that
client's Media.pk2) carries one row per title the build localizes: id,
codename, category (0-4, the title window's tabs) and the name-line
format - the title's SN text, a printf-style string the character's
name prints through ("<Big Spender> %s" in that client's text). The
port prints it bare, "Big Spender %s" (bareFormat). No title is id 0
and prints as plain "%s". Only the format rides to the client in this slice;
codenames and categories stay server-side for the title window slice.

The later client keeps the id on the character object (v1.696 client,
pinned sha256 52118aaf075877851483d400b6b2905943e47b97b971d85b6cf59c3032c32d34:
name builder F5F7C0 reads it at object+0x88, the by-id lookup
907190 resolves it and the record text at +0x28 prints through the
format). Which spawn-stream read stores it there was not isolated in
that build, so no native byte position is claimed; the id is plainly
server-supplied there (nothing local writes it outside the title
window's choose flow), and the port carries it on its own frame
instead (wire.go): a
tab loaded before this release decodes the spawn row length-strictly,
so a grown row would fail it at the first player spawn, while a client
that predates the frame drops the unknown opcode.

InitTitles is the one load of this table, at wiring time; a missing
file leaves every id unresolved and names print plain, as a native
title lookup miss does. The titles' stat options ride a sibling
table with the same posture (titleoptions.go).

===========================================================================
*/
package title

import (
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf8"
)

// titlesFile is the generated table's name in the server textdata root.
const titlesFile = "titles.txt"

// maxFormatBytes bounds a name-line format. The later client's formats
// are a few dozen bytes, so a longer one is a bad table row, not a
// title. The peer title frame carries the format whole, so its bound
// lives here, where the table is judged.
const maxFormatBytes = 512

// labelOpen and labelClose wrap a later-client title's label in its
// format ("<Big Spender> %s"); the port drops them (bareFormat).
const (
	labelOpen  = "<"
	labelClose = ">"
)

// formatName is the one verb a title format prints the name through.
const formatName = "%s"

// Title is one row of the later client's RefTitle with its resolved
// name-line format.
type Title struct {
	ID       uint32
	Codename string
	Category uint8
	Format   string
}

// table is the loaded title set, replaced whole by InitTitles before
// gameplay starts and read-only after (the loot catalogue's shape).
var table = map[uint32]Title{}

/*
================
InitTitles

Loads titles.txt from the server textdata root. A missing file is not
an error: the generated table is cut on the maintainer's machine, and
without it every title id is simply unresolved. A present file must
parse whole.
================
*/
func InitTitles(textdataDir string) error {
	data, err := os.ReadFile(filepath.Join(textdataDir, titlesFile))
	if os.IsNotExist(err) {
		log.Printf("titles: no %s; title ids resolve to plain names", titlesFile)
		table = map[uint32]Title{}
		return nil
	}
	if err != nil {
		return fmt.Errorf("titles: %w", err)
	}
	parsed, err := ParseTitles(data)
	if err != nil {
		return fmt.Errorf("titles: %w", err)
	}
	table = parsed
	return nil
}

/*
================
ParseTitles

Parses the generated titles.txt: one title per line,
id <TAB> codename <TAB> category <TAB> format, '#' comments and blank
lines aside. Strict, because a half-read table would print some names
titled and some not: a malformed row, a duplicate id, or a format that
is empty, over maxFormatBytes or not UTF-8 refuses the whole file.
================
*/
func ParseTitles(data []byte) (map[uint32]Title, error) {
	parsed := map[uint32]Title{}
	for lineNo, line := range strings.Split(string(data), "\n") {
		line = strings.TrimRight(line, "\r")
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fields := strings.Split(line, "\t")
		if len(fields) != 4 {
			return nil, fmt.Errorf("line %d: %d fields, want 4", lineNo+1, len(fields))
		}
		id, err := strconv.ParseUint(fields[0], 10, 32)
		if err != nil || id == 0 {
			return nil, fmt.Errorf("line %d: bad title id %q", lineNo+1, fields[0])
		}
		category, err := strconv.ParseUint(fields[2], 10, 8)
		if err != nil {
			return nil, fmt.Errorf("line %d: bad category %q", lineNo+1, fields[2])
		}
		if fields[1] == "" || fields[3] == "" {
			return nil, fmt.Errorf("line %d: empty codename or format", lineNo+1)
		}
		// The client decodes the frame's format as strict UTF-8, and a
		// frame that fails to decode breaks the batch it rides in, so a
		// row the frame could not carry whole is refused here.
		if len(fields[3]) > maxFormatBytes || !utf8.ValidString(fields[3]) {
			return nil, fmt.Errorf("line %d: format is over %d bytes or not UTF-8", lineNo+1, maxFormatBytes)
		}
		if _, dup := parsed[uint32(id)]; dup {
			return nil, fmt.Errorf("line %d: duplicate title id %d", lineNo+1, id)
		}
		parsed[uint32(id)] = Title{
			ID:       uint32(id),
			Codename: fields[1],
			Category: uint8(category),
			Format:   bareFormat(fields[3]),
		}
	}
	return parsed, nil
}

/*
================
bareFormat

Port-only, custom (owner, 2026-12-17): the later client's text wraps a
title's label in angle brackets ("<Big Spender> %s"); the port prints
it bare ("Big Spender %s"), as the native Hwan and job titles print
beside a name. Every reader takes the format from this table (the
name line, the chat lead, the Title window, the achievement reward),
so the label is bare everywhere. A format whose lead is not one
bracketed label is kept whole.
================
*/
func bareFormat(format string) string {
	at := strings.Index(format, formatName)
	if at < 0 {
		return format
	}
	lead := strings.TrimSpace(format[:at])
	if !strings.HasPrefix(lead, labelOpen) || !strings.HasSuffix(lead, labelClose) {
		return format
	}
	label := strings.TrimSpace(lead[len(labelOpen) : len(lead)-len(labelClose)])
	if label == "" {
		return format
	}
	return label + " " + format[at:]
}

/*
================
FormatFor

The name-line format for a title id; false for id 0 and for ids the
table does not carry (unlocalized in this build), which print the
plain name.
================
*/
func FormatFor(id uint32) (string, bool) {
	row, ok := Row(id)
	if !ok {
		return "", false
	}
	return row.Format, true
}

/*
================
Known

Whether the table carries a title id at all.
================
*/
func Known(id uint32) bool {
	_, ok := table[id]
	return ok
}

/*
================
Row

The table's row for a title id (codename, category, format); false
for id 0 and for ids the table does not carry.
================
*/
func Row(id uint32) (Title, bool) {
	if IsPodium(id) {
		return podiumRow(id)
	}
	row, ok := table[id]
	return row, ok
}
