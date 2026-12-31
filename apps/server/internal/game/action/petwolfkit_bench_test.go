/*
===========================================================================

petwolfkit_bench_test.go - the per-tick wolf-howl grant read

Every character's appearance snapshot asks the howl store for its owner's
grant once a tick (EntryActionSpeed -> wolfHowlWrites -> wolfHowlFor).
With no howl active the read must not reach the owner's spawn or its
equipment.

===========================================================================
*/
package action

import "testing"

/*
================
BenchmarkWolfHowlForNoGrant

The no-howl read: no row is stored, so the answer is the zero grant.
================
*/
func BenchmarkWolfHowlForNoGrant(b *testing.B) {
	rt, _, c, _ := newCombatTestRuntime(b, 100)
	rt.AttackPetExpansion = true
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if howl := rt.wolfHowlFor(testDivision, c); howl.percent != 0 {
			b.Fatal("unexpected howl grant")
		}
	}
}
