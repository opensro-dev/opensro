package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
	"testing"
)

// --- A named kill in history need not be eligible for the monthly contest. ---
func TestMonthlySpawnProvenance(t *testing.T) {
	var hit simulation.MonsterDamageResult
	hit.Instance.NaturalUnique = true
	if monthlySpawn(hit) {
		t.Fatal("unknown world")
	}
	hit.Population.ID = instance.ID(domain.DefaultWorldInstance)
	if !monthlySpawn(hit) {
		t.Fatal("natural open-world kill missing")
	}
	hit.Instance.GMSpawned = true
	if monthlySpawn(hit) {
		t.Fatal("GM spawn")
	}
	hit.Instance.GMSpawned = false
	hit.Instance.SummonerGID = 1
	if monthlySpawn(hit) {
		t.Fatal("summon")
	}
	hit.Instance.SummonerGID = 0
	hit.Instance.NestDetached = true
	if !monthlySpawn(hit) {
		t.Fatal("released natural Unique lost credit")
	}
	hit.Instance.NaturalUnique = false
	if monthlySpawn(hit) {
		t.Fatal("detached spawn")
	}
}
