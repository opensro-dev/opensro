/*
===========================================================================

freegoods_test.go - who may take goods, and who hears of a change

===========================================================================
*/
package freegoods

import (
	"slices"
	"testing"
)

/*
================
TestRead
================
*/
func TestRead(t *testing.T) {
	var changed []string
	list := &List{}
	list.Changed = func(id string) { changed = append(changed, id) }
	for _, step := range []struct {
		answer  string
		refused bool
		changed []string
		a       bool
	}{
		{`["a","b"]`, false, []string{"a", "b"}, true},
		{`["b","a","a"]`, false, nil, true},
		{`{"a":1}`, true, nil, true},
		{`null`, true, nil, true},
		{`["b",""]`, true, nil, true},
		{`["b","c"]`, false, []string{"a", "c"}, false},
		{`[]`, false, []string{"b", "c"}, false},
	} {
		changed = nil
		err := list.read([]byte(step.answer))
		slices.Sort(changed)
		if (err != nil) != step.refused || !slices.Equal(changed, step.changed) || list.Has("a") != step.a {
			t.Fatalf("%s: %v, changed %v, has a %t", step.answer, err, changed, list.Has("a"))
		}
	}
}
