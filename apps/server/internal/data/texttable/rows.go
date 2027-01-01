/*
===========================================================================

rows.go - one shipped text table split into its rows

The shipped tables end a row with CR LF, and a text cell may hold bare line
feeds of its own. Splitting at every line feed cut such a row in the middle,
and the cells after the break, the English name among them, were lost.
Tables written for this port may end their rows with a line feed alone.

===========================================================================
*/
package texttable

import "strings"

const (
	shippedRowEnd = "\r\n"
	plainRowEnd   = "\n"
	commentMark   = "//"
	byteOrderMark = "\ufeff"
	// rowPadding is what a row may trail after its last cell with text.
	rowPadding = "\r\t "
)

/*
================
Rows

The rows of a decoded tab-separated table as cells, without blank rows and
comment rows.
================
*/
func Rows(text string) [][]string {
	text = strings.TrimPrefix(text, byteOrderMark)
	rowEnd := plainRowEnd
	if strings.Contains(text, shippedRowEnd) {
		rowEnd = shippedRowEnd
	}
	cells := make(Cells)
	var rows [][]string
	for _, raw := range strings.Split(text, rowEnd) {
		line := strings.TrimRight(raw, rowPadding)
		if line == "" || strings.HasPrefix(line, commentMark) {
			continue
		}
		rows = append(rows, cells.Split(line))
	}
	return rows
}
