/*
===========================================================================

talisman_test.go - the talisman factor follows the beta drop rate

The exporter publishes a talisman's scaled chance only while the planner
scales it: beta growth on with a drop rate above 1 (monsterloot.go
talismanFactor). Off, or at rate 1, the roll is native.

===========================================================================
*/
package catalogue

import (
	"testing"

	"opensro.online/server/internal/game/progression"
)

/*
================
TestTalismanFactorFollowsTheBetaRate
================
*/
func TestTalismanFactorFollowsTheBetaRate(t *testing.T) {
	t.Setenv(progression.EnvBetaGrowth, "on")
	t.Setenv(progression.EnvBetaDropRate, "20")
	if got := TalismanFactorFromEnv(); got != progression.BetaTalismanFactor {
		t.Fatalf("beta at rate 20: factor %d, want %d", got, progression.BetaTalismanFactor)
	}
	t.Setenv(progression.EnvBetaDropRate, "1")
	if got := TalismanFactorFromEnv(); got != 1 {
		t.Fatalf("beta at rate 1: factor %d, want 1", got)
	}
	t.Setenv(progression.EnvBetaGrowth, "off")
	t.Setenv(progression.EnvBetaDropRate, "20")
	if got := TalismanFactorFromEnv(); got != 1 {
		t.Fatalf("beta off: factor %d, want 1", got)
	}
}
