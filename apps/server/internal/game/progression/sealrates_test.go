/*
===========================================================================

sealrates_test.go - tests for sealrates.go

===========================================================================
*/

package progression

import (
	"reflect"
	"testing"
)

/*
================
TestBetaSealRatesFromEnv

Off (unset, "off", anything else) is every multiplier 1; on is the owner's
table, by ItemClass: three classes per degree, Star, Moon, Sun.
================
*/
func TestBetaSealRatesFromEnv(t *testing.T) {
	for _, value := range []string{"", "off", "0", "yes"} {
		t.Setenv(EnvBetaSealRates, value)
		rates := BetaSealRatesFromEnv()
		if rates.Enabled() || rates.Widening() != 1 || rates.Table() != nil {
			t.Fatalf("%q: %+v", value, rates)
		}
		for class := 0; class <= 31; class++ {
			if rates.Multiplier(class) != 1 {
				t.Fatalf("%q: class %d multiplier %d", value, class, rates.Multiplier(class))
			}
		}
	}
	t.Setenv(EnvBetaSealRates, "on")
	rates := BetaSealRatesFromEnv()
	if !rates.Enabled() || rates.Widening() != 3 {
		t.Fatalf("on: %+v", rates)
	}
	// Degree 10 keeps degree 9's row (owner 2026-12-17).
	want := [][]int{{3, 3, 3}, {3, 3, 3}, {3, 3, 3}, {3, 3, 3}, {3, 3, 3}, {3, 3, 3}, {3, 3, 3}, {3, 3, 3}, {3, 2, 1}, {3, 2, 1}}
	if !reflect.DeepEqual(rates.Table(), want) {
		t.Fatalf("table %v", rates.Table())
	}
	for class, m := range map[int]int{1: 3, 3: 3, 24: 3, 25: 3, 26: 2, 27: 1, 28: 3, 29: 2, 30: 1, 0: 1, 31: 1} {
		if rates.Multiplier(class) != m {
			t.Fatalf("class %d multiplier %d, want %d", class, rates.Multiplier(class), m)
		}
	}
}
