/*
===========================================================================

mainmenu_test.go - the Main Menu entry switch words

Port-only, not native (#4962): only "on", "1" and "true" publish the
Main Menu entries; everything else, unset included, is the native menu.
SRO_GRANT_NAME (#4959) publishes the Grant Name entry on the same word.

===========================================================================
*/
package enterworld

import "testing"

/*
================
TestMainMenuFromEnv
================
*/
func TestMainMenuFromEnv(t *testing.T) {
	for _, value := range []string{"on", "1", "true", "ON", " True "} {
		t.Setenv(EnvMainMenu, value)
		if !MainMenuFromEnv() {
			t.Errorf("%s=%q: MainMenuFromEnv() = false, want true", EnvMainMenu, value)
		}
	}
	for _, value := range []string{"", "off", "0", "false", "yes"} {
		t.Setenv(EnvMainMenu, value)
		if MainMenuFromEnv() {
			t.Errorf("%s=%q: MainMenuFromEnv() = true, want false", EnvMainMenu, value)
		}
	}
}

/*
================
TestGrantNameFromEnv
================
*/
func TestGrantNameFromEnv(t *testing.T) {
	for _, value := range []string{"on", "1", "true", "ON", " True "} {
		t.Setenv(EnvGrantName, value)
		if !GrantNameFromEnv() {
			t.Errorf("%s=%q: GrantNameFromEnv() = false, want true", EnvGrantName, value)
		}
	}
	for _, value := range []string{"", "off", "0", "false", "yes"} {
		t.Setenv(EnvGrantName, value)
		if GrantNameFromEnv() {
			t.Errorf("%s=%q: GrantNameFromEnv() = true, want false", EnvGrantName, value)
		}
	}
}
