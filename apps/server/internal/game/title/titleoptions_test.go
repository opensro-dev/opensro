/*
===========================================================================

titleoptions_test.go - the title option table's contract (#3502 D)

titleoptions.txt rows join a title id to its MATTR_* codename and
value; a malformed row, a duplicate id or a zero value refuses the
whole table, and a missing file leaves titles option-less.

===========================================================================
*/
package title

import (
	"os"
	"path/filepath"
	"testing"
)

const titleOptionsFixture = "# opensro-title-options-v1 - generated fixture\n" +
	"3\tMATTR_STR\t5\n" +
	"15\tMATTR_SHARE_PARTY_DAMAGE_UP_TITLE\t10\n" +
	"56\tMATTR_HP\t3000\n"

/*
================
TestParseTitleOptions

Rows parse by id; comments and blanks aside.
================
*/
func TestParseTitleOptions(t *testing.T) {
	parsed, err := ParseTitleOptions([]byte(titleOptionsFixture))
	if err != nil {
		t.Fatal(err)
	}
	if len(parsed) != 3 || parsed[15].Codename != "MATTR_SHARE_PARTY_DAMAGE_UP_TITLE" || parsed[15].Value != 10 {
		t.Fatalf("parsed %+v", parsed)
	}
}

/*
================
TestParseTitleOptionsRefusesBadRows
================
*/
func TestParseTitleOptionsRefusesBadRows(t *testing.T) {
	for _, body := range []string{
		"3\tMATTR_STR\n",
		"x\tMATTR_STR\t5\n",
		"0\tMATTR_STR\t5\n",
		"3\tMATTR_STR\t0\n",
		"3\t\t5\n",
		"3\tMATTR_STR\t5\n3\tMATTR_INT\t7\n",
	} {
		if _, err := ParseTitleOptions([]byte(body)); err == nil {
			t.Fatalf("row set %q parsed, want refusal", body)
		}
	}
}

/*
================
TestInitTitleOptions

A present table loads whole; OptionOf and the sorted codename
audit read it. A missing file is an empty table, not an error.
================
*/
func TestInitTitleOptions(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, titleOptionsFile), []byte(titleOptionsFixture), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := InitTitleOptions(dir); err != nil {
		t.Fatal(err)
	}
	option, ok := OptionOf(56)
	if !ok || option.Codename != "MATTR_HP" || option.Value != 3000 {
		t.Fatalf("title 56 option %+v (%v)", option, ok)
	}
	if _, ok := OptionOf(1); ok {
		t.Fatal("title 1 carries no option row")
	}
	codenames := OptionCodenames()
	want := []string{"MATTR_HP", "MATTR_SHARE_PARTY_DAMAGE_UP_TITLE", "MATTR_STR"}
	if len(codenames) != len(want) {
		t.Fatalf("codenames %v, want %v", codenames, want)
	}
	for i := range want {
		if codenames[i] != want[i] {
			t.Fatalf("codenames %v, want %v", codenames, want)
		}
	}
	if err := InitTitleOptions(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	if _, ok := OptionOf(56); ok {
		t.Fatal("a missing option table left title 56 an option")
	}
}
