/*
===========================================================================

flagwar_tick_test.go - idle tick cost of a full hourly schedule

===========================================================================
*/
package action

import (
	"testing"
	"time"
)

/*
================
BenchmarkFlagWarIdleHourly
================
*/
func BenchmarkFlagWarIdleHourly(b *testing.B) {
	rt := &Runtime{}
	for hour := 0; hour < 24; hour++ {
		rt.FlagWar.StartMinutes = append(rt.FlagWar.StartMinutes, hour*60)
	}
	rt.FlagWar.Hourly = true
	stamp := time.Date(2026, 1, 1, 10, 12, 0, 0, time.UTC).UnixMilli()
	rt.advanceFlagWar(stamp)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		rt.advanceFlagWar(stamp + int64(i%1000))
	}
}
