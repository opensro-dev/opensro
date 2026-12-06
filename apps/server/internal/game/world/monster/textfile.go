/*
===========================================================================

textfile.go - reading the client's tab-separated textdata files

The media's textdata tables arrive as UTF-16LE (with or without a BOM) or
UTF-8; this file decodes one into rows of cells for the package's readers:
the monster references and ride metadata (textdata.go), npcpos.go and
the Qin Shi tomb table (qinshi_tomb.go).

===========================================================================
*/

package monster

import (
	"encoding/binary"
	"os"
	"strings"
	"unicode/utf16"

	"opensro.online/server/internal/data/texttable"
)

const (
	// textdataSniffBytes is how much of a BOM-less file is sampled for nulls.
	textdataSniffBytes = 512
	// textdataUTF16NullRatio: a sample more than this share nulls is UTF-16LE.
	textdataUTF16NullRatio = 0.2
)

/*
==================
readTabbedFile

readTabbedFile reads one tab-separated textdata file, tolerant of the
encodings the v1.150 media ships (UTF-16LE with BOM, null-heavy UTF-16LE,
UTF-8 with or without BOM), skipping blank and // comment lines. Same
semantics as the bootstrap package's private readTextdataFile; duplicated
so this package stays a leaf (bootstrap imports monster).
==================
*/
func readTabbedFile(path string) [][]string {
	buffer, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	text := decodeTextdata(buffer)
	return splitTabbedText(text)
}

/*
================
splitTabbedText
================
*/
func splitTabbedText(text string) [][]string {
	cells := make(texttable.Cells)
	text = strings.TrimPrefix(text, "\ufeff")
	var rows [][]string
	for _, rawLine := range strings.Split(text, "\n") {
		line := strings.TrimRight(rawLine, "\r\t ")
		if line == "" || strings.HasPrefix(line, "//") {
			continue
		}
		rows = append(rows, cells.Split(line))
	}
	return rows
}

/*
================
decodeTextdata
================
*/
func decodeTextdata(buffer []byte) string {
	if len(buffer) >= 2 && buffer[0] == 0xff && buffer[1] == 0xfe {
		return decodeUTF16LE(buffer[2:])
	}
	sampled := len(buffer)
	if sampled > textdataSniffBytes {
		sampled = textdataSniffBytes
	}
	nulls := 0
	for i := 0; i < sampled; i++ {
		if buffer[i] == 0x00 {
			nulls++
		}
	}
	if sampled > 0 && float64(nulls)/float64(sampled) > textdataUTF16NullRatio {
		return decodeUTF16LE(buffer)
	}
	return string(buffer)
}

/*
================
decodeUTF16LE
================
*/
func decodeUTF16LE(buffer []byte) string {
	units := make([]uint16, 0, len(buffer)/2)
	for i := 0; i+1 < len(buffer); i += 2 {
		units = append(units, binary.LittleEndian.Uint16(buffer[i:i+2]))
	}
	return string(utf16.Decode(units))
}
