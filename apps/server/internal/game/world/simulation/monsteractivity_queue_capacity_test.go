/*
===========================================================================

monsteractivity_queue_capacity_test.go - the wheel's capacity total

Pins that behaviorQueue.capacity answers the backing capacity of every
list the wheel holds, after every way a list can grow or be rebuilt, and
that an idle leg's shrinkExcess check stays constant time.

===========================================================================
*/
package simulation

import "testing"

/*
================
behaviorQueueCapacityFull

The slow sum of every list's cap: the ring buckets, the immediate and
far lists, and the slot and free lists.
================
*/
func behaviorQueueCapacityFull(q *behaviorQueue) int {
	total := cap(q.due) + cap(q.far) + cap(q.slots) + cap(q.free)
	for i := range q.buckets {
		total += cap(q.buckets[i])
	}
	return total
}

/*
================
TestBehaviorQueueCapacityTracksEveryList

The running total matches the full sum across growth in each list, a
drain, and the shrink that rebuilds the buckets from the live slots.
================
*/
func TestBehaviorQueueCapacityTracksEveryList(t *testing.T) {
	var q behaviorQueue
	check := func(stage string) {
		t.Helper()
		if got, want := q.capacity(), behaviorQueueCapacityFull(&q); got != want {
			t.Fatalf("%s: capacity = %d, want %d", stage, got, want)
		}
	}
	check("empty")
	const ringActors = 9000
	for gid := uint32(1); gid <= ringActors; gid++ {
		q.set(gid, int64(gid%behaviorHorizonMs))
	}
	check("ring")
	for gid := uint32(ringActors + 1); gid <= ringActors+200; gid++ {
		q.set(gid, int64(behaviorHorizonMs)+int64(gid))
	}
	check("far")
	q.now = 16
	q.set(ringActors+201, 8)
	check("due")
	if due := q.takeDue(64, nil); len(due) == 0 {
		t.Fatal("drain fired nothing")
	}
	check("drained")
	for gid := uint32(1); gid <= 8000; gid++ {
		q.remove(gid)
	}
	before := len(q.slots)
	q.shrinkExcess()
	if len(q.slots) >= before {
		t.Fatalf("shrink kept %d of %d rows; the rebuild path was not taken", len(q.slots), before)
	}
	check("shrunk")
	for gid := uint32(1); gid <= 64; gid++ {
		q.set(gid, int64(q.now)+64+int64(gid))
	}
	check("regrown")
}

/*
================
BenchmarkBehaviorQueueShrinkExcessIdle

compactDormantIndexes calls shrinkExcess once per leg per population;
with an ordinary wheel there is nothing to shrink, so the check must not
walk the ring's 512 buckets.
================
*/
func BenchmarkBehaviorQueueShrinkExcessIdle(b *testing.B) {
	var q behaviorQueue
	for gid := uint32(1); gid <= 512; gid++ {
		q.set(gid, int64(gid*8))
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		q.shrinkExcess()
	}
}
