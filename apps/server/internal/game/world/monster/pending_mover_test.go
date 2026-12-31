package monster

import "testing"

func TestCompactSpawnMoverPreservesDeadlineAndState(t *testing.T) {
	m := NewSpawnMover(Instance{Spawn: SpawnPoint{RegionID: 0x6060, X: 123.25, Y: -4.5, Z: 678.75}, SpawnHeading: 234}, 98765)
	p, ok := m.PendingSnapshot()
	if !ok || p.Expand() != m {
		t.Fatal("spawn compaction changed authoritative state")
	}
	m.DepartMs = 1
	if _, ok := m.PendingSnapshot(); ok {
		t.Fatal("moving actor compacted")
	}
}

/*
================
TestPendingSnapshotKeepsOnlyASummonedBinding

A summoned monster sleeps with its dead summoner's binding. An owned or
passive one never takes the compact row, and nothing drops its binding.
================
*/
func TestPendingSnapshotKeepsOnlyASummonedBinding(t *testing.T) {
	const controllerGID = 77
	for _, mode := range []ControlMode{ControlOwned, ControlSummoned, ControlPassive} {
		m := MoverState{mode: MoverPending, control: actorControl{gid: controllerGID, mode: mode}}
		p, ok := m.PendingSnapshot()
		if want := mode == ControlSummoned; ok != want {
			t.Fatalf("control mode %d: compact %t, want %t", mode, ok, want)
		}
		if ok && p.Expand() != m {
			t.Fatalf("control mode %d changed across the compact row", mode)
		}
	}
}
