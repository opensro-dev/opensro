package quest

import (
	"path/filepath"
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/testsupport/clientdata"
)

// The White Snake falls inside the killer's update door. The real store
// refuses a second door there, so the bottles fill on the next layer pass.
func TestBaekryoung17FillsBottlesOutsideTheKillDoor(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung17World(t)
	leader := w.accept(t, "leader")
	leader.MissionInventory = nil
	rows, _, err := w.rt.PlanInventory(leader, nil, []inventory.ItemAmount{{Codename: baekryoungItemEmptyBottle, Count: 1}})
	if err != nil {
		t.Fatal(err)
	}
	leader.MissionInventory = rows
	authority, err := store.Open(filepath.Join(t.TempDir(), "authority"), store.Options{DefaultSkills: rewardTestSkillSeeder})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(authority.Close)
	if err := authority.CreateCharacter(baekryoungTestDivision, "account", leader); err != nil {
		t.Fatal(err)
	}
	deps := w.rt.deps.(*enterworld.Deps)
	deps.UpdateCharacter = authority.UpdateCharacter

	lease := instance.Lease{ID: instance.Pack(baekryoung17Stage3Definition, 2), Generation: 1}
	w.leases = append(w.leases, lease)
	w.enterWorld(lease, 2, leader)
	pass := func(ms int64) {
		*w.nowMs += ms
		w.event(InstanceEventUpdate, baekryoung17Stage3Definition, lease.ID, "")
	}
	pass(baekryoung17SpawnDelayMs)
	pass(baekryoung17SpeechMs)
	deps.Update(leader, "test-kill", func() bool {
		return len(w.rt.NoteKillChains(leader, baekryoung17BossWhiteSnake)) != 0
	})
	pass(0)
	if captureItemCount(leader, baekryoungItemWhiteSnakeBlood) != 1 || captureItemCount(leader, baekryoungItemEmptyBottle) != 0 {
		t.Fatal("the White Snake's fall did not fill the bottle")
	}
	pass(0)
	if captureItemCount(leader, baekryoungItemWhiteSnakeBlood) != 1 {
		t.Fatal("the bottle filled twice")
	}
}
