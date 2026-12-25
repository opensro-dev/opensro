/*
===========================================================================

decor_test.go - the answer's rules, and who is sent the roster

===========================================================================
*/
package decor

import (
	"slices"
	"strings"
	"testing"
)

/*
================
TestRead
================
*/
func TestRead(t *testing.T) {
	long := `{"x":"` + strings.Repeat("a", maxDecorBytes) + `"}`
	book, err := New(nil, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := book.read([]byte(`[{"account_id":"a","decor":{ "lead": {"text": "Hi"} },"other":1},{"account_id":"b"},
		{"account_id":"c","decor":"words"},{"account_id":"d","decor":` + long + `},{"account_id":"e","decor":null}]`)); err != nil {
		t.Fatal(err)
	}
	if len(book.worn) != 1 || string(book.worn["a"]) != `{"lead":{"text":"Hi"}}` {
		t.Fatalf("read %q", book.worn)
	}
	for _, broken := range []string{"", "{}", `[{"decor":{}}]`} {
		if err := book.read([]byte(broken)); err == nil || book.worn["a"] == nil {
			t.Fatalf("%q took what the account had", broken)
		}
	}
	if err := book.read([]byte(`[]`)); err != nil || len(book.worn) != 0 {
		t.Fatalf("an ended decoration stayed: %v, %q", err, book.worn)
	}
	if _, err := New(nil, strings.Repeat("/", maxBookBytes+1)); err == nil {
		t.Error("accepted an endless address")
	}
}

/*
================
TestPush
================
*/
func TestPush(t *testing.T) {
	book := &Book{pictures: "/b", worn: map[string][]byte{"a": []byte(`{"x":1}`)}}
	hero, sage := Online{"s1", "a", "Hero"}, Online{"s2", "b", "Sage"}
	payload, _, all := book.Push([]Online{hero}, 0)
	want := []byte("\x02\x00/b\x01\x00\x04Hero\x07\x00{\"x\":1}")
	if !all || !slices.Equal(payload, want) {
		t.Fatalf("sent %q to all %t", payload, all)
	}
	if payload, _, _ := book.Push([]Online{hero, sage}, 1); payload != nil {
		t.Fatal("sent off the pace")
	}
	payload, targets, all := book.Push([]Online{hero, sage}, pushIntervalMs)
	if all || !slices.Equal(targets, []string{"s2"}) || !slices.Equal(payload, want) {
		t.Fatalf("an arrival: %q to %v, all %t", payload, targets, all)
	}
	if payload, _, _ := book.Push([]Online{hero, sage}, 2*pushIntervalMs); payload != nil {
		t.Fatal("sent what everyone has")
	}
	book.worn = nil
	if payload, _, all := book.Push([]Online{hero, sage}, 3*pushIntervalMs); !all || string(payload) != "\x02\x00/b\x00\x00" {
		t.Fatalf("an ended decoration: %q, all %t", payload, all)
	}
}
