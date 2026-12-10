/*
===========================================================================

rentdays_test.go - a rental package names its days, a kept one none

===========================================================================
*/
package commerce

import "testing"

func TestPackageRentDaysNamesTheTerm(t *testing.T) {
	for _, tc := range []struct {
		name     string
		contents []Content
		want     uint16
	}{
		{"kept", []Content{{}}, 0},
		{"one day", []Content{{RentMinutes: 1440}}, 1},
		{"four weeks", []Content{{RentMinutes: 40320}}, 28},
		{"one term for the whole bundle", []Content{{RentMinutes: 10080}, {RentMinutes: 10080}}, 7},
		{"a mixed bundle names none", []Content{{RentMinutes: 10080}, {}}, 0},
		{"empty", nil, 0},
	} {
		if got := packageRentDays(tc.contents); got != tc.want {
			t.Errorf("%s: %d days, want %d", tc.name, got, tc.want)
		}
	}
}
