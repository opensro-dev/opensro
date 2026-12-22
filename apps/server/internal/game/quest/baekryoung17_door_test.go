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

// The White Snake falls inside the killer's update door, where the real store
// refuses a second door. Whoever stood in the room then gets the blood from the
// layer's next event, once: also those who left at once, never a late arrival.
func TestBaekryoung17FillsBottlesOutsideTheKillDoor(t *testing.T) {
	clientdata.RequireGameData(t)
	for _, everyoneLeaves := range []bool{false, true} {
		w := newBaekryoung17World(t)
		authority, err := store.Open(filepath.Join(t.TempDir(), "authority"), store.Options{DefaultSkills: rewardTestSkillSeeder})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(authority.Close)
		hunter := func(id int64, name string) *enterworld.Character {
			c := w.accept(t, name)
			c.ID, c.MissionInventory = id, nil
			rows, _, err := w.rt.PlanInventory(c, nil, []inventory.ItemAmount{{Codename: baekryoungItemEmptyBottle, Count: 1}})
			if err != nil {
				t.Fatal(err)
			}
			c.MissionInventory = rows
			if err := authority.CreateCharacter(baekryoungTestDivision, "account-"+name, c); err != nil {
				t.Fatal(err)
			}
			return c
		}
		killer, leaver, late := hunter(11, "killer"), hunter(12, "leaver"), hunter(13, "late")
		deps := w.rt.deps.(*enterworld.Deps)
		deps.UpdateCharacter = authority.UpdateCharacter

		lease := instance.Lease{ID: instance.Pack(baekryoung17Stage3Definition, 2), Generation: 1}
		w.leases = append(w.leases, lease)
		w.enterWorld(lease, 2, killer, leaver)
		send := func(kind InstanceEventKind, name string) {
			w.event(kind, baekryoung17Stage3Definition, lease.ID, name)
		}
		pass := func(ms int64) {
			*w.nowMs += ms
			send(InstanceEventUpdate, "")
		}
		pass(baekryoung17SpawnDelayMs)
		pass(baekryoung17SpeechMs)
		deps.Update(killer, "test-kill", func() bool {
			return len(w.rt.NoteKillChains(killer, baekryoung17BossWhiteSnake)) != 0
		})
		if !everyoneLeaves {
			send(InstanceEventEnter, late.Name)
		}
		send(InstanceEventLeave, leaver.Name)
		if everyoneLeaves {
			send(InstanceEventLeave, killer.Name)
		}
		pass(0)
		pass(0)
		for _, c := range []*enterworld.Character{killer, leaver} {
			if captureItemCount(c, baekryoungItemWhiteSnakeBlood) != 1 || captureItemCount(c, baekryoungItemEmptyBottle) != 0 {
				t.Fatalf("everyone leaves %v: %s's bottle was not filled once", everyoneLeaves, c.Name)
			}
		}
		if captureItemCount(late, baekryoungItemWhiteSnakeBlood) != 0 {
			t.Fatal("a late arrival got the blood")
		}
	}
}
