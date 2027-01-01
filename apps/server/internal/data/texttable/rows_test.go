/*
===========================================================================

rows_test.go - a shipped row keeps its cells across a line break inside one

===========================================================================
*/
package texttable

import (
	"reflect"
	"testing"
)

/*
================
TestRowsKeepALineBreakInsideACell
================
*/
func TestRowsKeepALineBreakInsideACell(t *testing.T) {
	text := "\ufeff// comment\r\n1\tGATE\tnote one\nnote two\t\tGate of the Sarin Tribe\t\r\n\r\n1\tDOOR\tnote\t\tDoor\r\n"
	want := [][]string{
		{"1", "GATE", "note one\nnote two", "", "Gate of the Sarin Tribe"},
		{"1", "DOOR", "note", "", "Door"},
	}
	if got := Rows(text); !reflect.DeepEqual(got, want) {
		t.Fatalf("rows = %q, want %q", got, want)
	}
}

/*
================
TestRowsReadPlainLineEnds
================
*/
func TestRowsReadPlainLineEnds(t *testing.T) {
	want := [][]string{{"1", "a"}, {"2", "b"}}
	if got := Rows("1\ta\n// comment\n\n2\tb \n"); !reflect.DeepEqual(got, want) {
		t.Fatalf("rows = %q, want %q", got, want)
	}
}
