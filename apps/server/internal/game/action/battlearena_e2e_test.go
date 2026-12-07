/*
===========================================================================

battlearena_e2e_test.go - the Battle Arena driven whole (#3910)

Port-only, not native to v1.150. The composed loops the slices never
drove in one place: characters stand at the arena manager in the
shipped roster, select it (its select result carries the state word),
apply over the real 0x74D3 handler, and the schedule's close fields
them through the real matcher onto a Score or Flag world at their
gates. They fight there through the engine's death and monster-kill
doors, the clock decides, the result pays coins into the bag and skill
EXP through the progression updater, and the close returns everyone.
A winner then spends coins at the exchanger through the real shop.

Identities are read by codename from the roster, never as fixed
reference ids: the variant's tables may author the arena NPCs under
other ids. The game-data tests skip without the projected tree.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"fmt"
	"opensro.online/server/internal/testsupport/clientdata"
	"sort"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/styria"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// The e2e windows (UTC): random Score and Flag at 02:20, party Score
// at 03:50, guild Score at 05:00, job Score at 06:00; each runs ten
// minutes.
var arenaE2ESlots = []battlearena.Slot{
	{Mode: battlearena.ModeRandom, OpenMinute: 2*60 + 20, RuleMask: battlearena.MaskScore | battlearena.MaskFlag},
	{Mode: battlearena.ModeParty, OpenMinute: 3*60 + 50, RuleMask: battlearena.MaskScore},
	{Mode: battlearena.ModeGuild, OpenMinute: 5 * 60, RuleMask: battlearena.MaskScore},
	{Mode: battlearena.ModeJob, OpenMinute: 6 * 60, RuleMask: battlearena.MaskScore},
}

// arenaE2EWindowMinutes is a window's length (open to close).
const arenaE2EWindowMinutes = 10

// arenaE2EFirstBagSlot is the first bag slot past the equipment.
const arenaE2EFirstBagSlot = 13

// arenaE2ECoinRefID stands the coin in for a tree that has not staged
// the later client's row yet (v1.696 27465, TID 3/3/5/1).
const arenaE2ECoinRefID = 27465

// arenaCoinMaxStack is one coin stack's limit: the v1.696 row's
// MaxStack (itemdata 27465) is 200. A character may hold any number of
// stacks; nothing caps the coins owned.
const arenaCoinMaxStack = 200

/*
================
arenaE2EItems

The tree's item references plus the arena coin, for a projection built
before the coin's row was staged.
================
*/
type arenaE2EItems struct {
	enterworld.ItemRefSource
	coin *enterworld.ItemRef
}

/*
================
arenaE2EItems.ItemRefByCodename
================
*/
func (s arenaE2EItems) ItemRefByCodename(codename string) (*enterworld.ItemRef, bool) {
	if ref, ok := s.ItemRefSource.ItemRefByCodename(codename); ok {
		return ref, true
	}
	if codename == battlearena.CoinCodename {
		return s.coin, true
	}
	return nil, false
}

/*
================
arenaE2EItems.ItemRefByID
================
*/
func (s arenaE2EItems) ItemRefByID(id uint32) (*enterworld.ItemRef, bool) {
	if ref, ok := s.ItemRefSource.ItemRefByID(id); ok {
		return ref, true
	}
	if id == s.coin.RefObjID {
		return s.coin, true
	}
	return nil, false
}

/*
================
arenaE2EItemSource
================
*/
func arenaE2EItemSource(t *testing.T) arenaE2EItems {
	t.Helper()
	coin := &enterworld.ItemRef{RefObjID: arenaE2ECoinRefID, Codename: battlearena.CoinCodename,
		TypeIDs: [4]int64{3, 3, 5, 1}, NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": arenaCoinMaxStack})}
	return arenaE2EItems{ItemRefSource: enterworld.NewTextdataItems(gamedatatest.TextdataDir(t)), coin: coin}
}

/*
================
arenaE2EGuilds

A guild store of several guilds, the two doors the arena's guild
admission reads.
================
*/
type arenaE2EGuilds struct {
	enterworld.GuildStore
	members map[int64][]domain.GuildMemberRecord
}

/*
================
arenaE2EGuilds.Guild
================
*/
func (g arenaE2EGuilds) Guild(_ string, id int64) (domain.GuildRecord, []domain.GuildMemberRecord, bool) {
	members, ok := g.members[id]
	return domain.GuildRecord{ID: id}, members, ok
}

/*
================
arenaE2EGuilds.GuildOfCharacter
================
*/
func (g arenaE2EGuilds) GuildOfCharacter(_ string, characterID int64) (int64, bool) {
	for id, members := range g.members {
		for _, member := range members {
			if member.CharID == characterID {
				return id, true
			}
		}
	}
	return 0, false
}

/*
================
arenaE2E

One composed rig: the runtime, its clock, the pushes, the manager.
================
*/
type arenaE2E struct {
	rt      *Runtime
	clock   *fakeClock
	pushes  *arenaPushes
	manager simulation.NpcDef
}

/*
================
newArenaE2E

The switch on with the shipped roster, the e2e windows, the tree's
levels and items (plus the coin), the progression updater, the Score
and Flag worlds, a pinned coin flip, and every character admitted at
the manager's stand. The beta growth is off, so rewards are native.
================
*/
func newArenaE2E(t *testing.T, characters ...*enterworld.Character) *arenaE2E {
	t.Helper()
	e := newArenaE2ERig(t, characters...)
	for index, c := range characters {
		admitInstanceWorldCharacter(t, e.rt, c, uint64(index+1), e.manager.Spawn)
	}
	return e
}

/*
================
newArenaE2ERig

newArenaE2E's runtime with nobody admitted yet: a freshly booted
server whose records are as the previous process left them.
================
*/
func newArenaE2ERig(t *testing.T, characters ...*enterworld.Character) *arenaE2E {
	t.Helper()
	// The manager, the arena maps and the coin exist only in a tree built
	// with the arena's import.
	clientdata.RequireGameDataImport(t, "battle-arena")
	t.Setenv(battlearena.Env, "on")
	t.Setenv(progression.EnvBetaGrowth, "off")
	if err := instance.RegisterPortOnly(instance.BattleArenaDefinitions()); err != nil {
		t.Fatal(err)
	}
	dir := gamedatatest.TextdataDir(t)
	deps := &enterworld.Deps{
		Characters: enterworld.StaticCharacterSource{testDivision: characters},
		Items:      arenaE2EItemSource(t),
		Levels:     enterworld.NewTextdataLevels(dir),
		NpcSpawns:  enterworld.NpcSpawnConfig{Roster: simulation.DefaultNpcRoster()},
	}
	rt := NewRuntime(deps, nil)
	clock := &fakeClock{now: time.Date(2026, 1, 5, 2, 22, 0, 0, time.UTC)}
	rt.Now = clock.Now
	pushes := &arenaPushes{byName: map[string][]wire.Frame{}}
	rt.PushCharacterFrames = func(_, name string, frames []wire.Frame) {
		pushes.mu.Lock()
		pushes.byName[name] = append(pushes.byName[name], frames...)
		pushes.mu.Unlock()
	}
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	stats := progression.NewRuntime(rt.deps)
	rt.UpdateExperience = stats.ExperienceUpdater()
	rt.GrantFixedSkillExperience = stats.FixedSkillExperienceUpdater()
	rt.BattleArenaSlots = arenaE2ESlots
	rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true, AtPlayer: true}
	rt.NpcRoster = simulation.LoadNpcWorldRoster(dir)
	rt.ConfigureBattleArena("on")
	rt.battleArenaFlip = func() bool { return true }
	manager, ok := arenaE2ERosterNpc(rt, styria.ManagerCodename)
	if !ok {
		t.Fatal("no arena manager stands in the shipped roster with the switch on")
	}
	return &arenaE2E{rt: rt, clock: clock, pushes: pushes, manager: manager}
}

/*
================
arenaE2ERosterNpc

The first roster NPC with a codename (identities are the tables', so
the test never names a reference id).
================
*/
func arenaE2ERosterNpc(rt *Runtime, codename string) (simulation.NpcDef, bool) {
	for _, npc := range rt.NpcRoster {
		if npc.Codename == codename {
			return npc, true
		}
	}
	return simulation.NpcDef{}, false
}

/*
================
arenaE2EFighters

n characters at a level, ids from first.
================
*/
func arenaE2EFighters(n int, level int64, first int64, prefix string) []*enterworld.Character {
	out := make([]*enterworld.Character, 0, n)
	for index := 0; index < n; index++ {
		c := rebirthTestCharacter(level, 100)
		c.ID = first + int64(index)
		c.Name = fmt.Sprintf("%s%d", prefix, index+1)
		out = append(out, c)
	}
	return out
}

/*
================
arenaE2E.selectManager

The real select of the manager: refused never, and the select result
grows by the state word (6 + 1 + 4 + ... ; the word is the last two
bytes).
================
*/
func (e *arenaE2E) selectManager(t *testing.T, c *enterworld.Character) uint16 {
	t.Helper()
	outcome := e.rt.HandleObjectSelect(testDivision, c, selectBody(e.manager.ObjectID))
	if outcome.Refusal != "" || len(outcome.Frames) == 0 {
		t.Fatalf("%s could not select the manager: %q", c.Name, outcome.Refusal)
	}
	payload := outcome.Frames[0].Payload
	if outcome.Frames[0].Opcode != wire.OpObjectSelectResult || len(payload) < 2 {
		t.Fatalf("%s's select result = %+v, want the grant with its state word", c.Name, outcome.Frames[0])
	}
	return binary.LittleEndian.Uint16(payload[len(payload)-2:])
}

/*
================
arenaE2E.apply

Select the manager, then the real 0x74D3 apply: the answer is the
accept {FF 00 mode 01}.
================
*/
func (e *arenaE2E) apply(t *testing.T, c *enterworld.Character, payload []byte) []byte {
	t.Helper()
	e.selectManager(t, c)
	return battleArenaReply(t, e.rt.HandleBattleArenaRequest(testDivision, c, payload))
}

/*
================
arenaE2E.applyAccepted
================
*/
func (e *arenaE2E) applyAccepted(t *testing.T, c *enterworld.Character, mode, rule uint8) {
	t.Helper()
	got := e.apply(t, c, []byte{battlearena.ActionApply, mode, rule})
	if len(got) != 4 || got[0] != 0xFF || got[1] != 0x00 || got[2] != mode || got[3] != battlearena.ActionApply {
		t.Fatalf("%s's apply answered % X, want accepted", c.Name, got)
	}
}

/*
================
arenaE2E.closeWindow

Ticks the schedule at the window's open minute (its notices) and at
its close, which fields the closed buckets through the matcher.
================
*/
func (e *arenaE2E) closeWindow(slot battlearena.Slot) {
	day := time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC)
	e.rt.advanceBattleArena(e.clock.NowMs())
	e.clock.now = day.Add(time.Duration(slot.OpenMinute+arenaE2EWindowMinutes) * time.Minute)
	e.rt.advanceBattleArena(e.clock.NowMs())
}

/*
================
arenaE2E.matches
================
*/
func (e *arenaE2E) matches() []*battleArenaMatch {
	e.rt.battleArena.matches.mu.Lock()
	defer e.rt.battleArena.matches.mu.Unlock()
	return append([]*battleArenaMatch(nil), e.rt.battleArena.matches.list...)
}

/*
================
arenaE2E.tick
================
*/
func (e *arenaE2E) tick(by int64) {
	e.clock.now = e.clock.now.Add(time.Duration(by) * time.Millisecond)
	e.rt.advanceBattleArenaMatches(e.clock.NowMs())
}

/*
================
arenaE2EResult

A character's result frame {9, mode, outcome, coins, u32 skill EXP}.
================
*/
type arenaE2EResult struct {
	mode, outcome, coins uint8
	skillExp             uint32
}

/*
================
arenaE2E.result
================
*/
func (e *arenaE2E) result(t *testing.T, name string) arenaE2EResult {
	t.Helper()
	for _, payload := range e.pushes.payloads(name) {
		if len(payload) == 8 && payload[0] == 0x09 {
			return arenaE2EResult{mode: payload[1], outcome: payload[2], coins: payload[3],
				skillExp: binary.LittleEndian.Uint32(payload[4:])}
		}
	}
	t.Fatalf("%s heard no result frame", name)
	return arenaE2EResult{}
}

/*
================
arenaE2ECoins

The arena coins a bag holds.
================
*/
func arenaE2ECoins(t *testing.T, c *enterworld.Character) int64 {
	t.Helper()
	// The coin's identity is the tree's own once the variant stages it
	// (battle_arena_items_import.py), else the stand-in's.
	coin, ok := arenaE2EItemSource(t).ItemRefByCodename(battlearena.CoinCodename)
	if !ok {
		t.Fatalf("no %s reference", battlearena.CoinCodename)
	}
	var coins int64
	for _, row := range c.MissionInventory {
		if row.RefObjID == coin.RefObjID {
			coins += row.StackCount
		}
	}
	return coins
}

/*
================
arenaE2ECoinStacks

The bag's arena coin stacks in slot order.
================
*/
func arenaE2ECoinStacks(t *testing.T, c *enterworld.Character) []int64 {
	t.Helper()
	coin, ok := arenaE2EItemSource(t).ItemRefByCodename(battlearena.CoinCodename)
	if !ok {
		t.Fatalf("no %s reference", battlearena.CoinCodename)
	}
	bySlot := map[int64]int64{}
	var slots []int64
	for _, row := range c.MissionInventory {
		if row.RefObjID == coin.RefObjID {
			bySlot[row.Slot] += row.StackCount
			slots = append(slots, row.Slot)
		}
	}
	sort.Slice(slots, func(i, j int) bool { return slots[i] < slots[j] })
	stacks := make([]int64, 0, len(slots))
	for _, slot := range slots {
		stacks = append(stacks, bySlot[slot])
	}
	return stacks
}

/*
================
arenaE2EExpectedSkill

The skill EXP a result pays at a level: the level row's monster EXP
basis times the world's factor.
================
*/
func arenaE2EExpectedSkill(t *testing.T, rt *Runtime, world battlearena.World, result int, level int64) int64 {
	t.Helper()
	basis, ok := rt.deps.LevelData().MonsterExpBasis(level)
	if !ok || basis <= 0 {
		t.Fatalf("the tree has no monster EXP basis for level %d", level)
	}
	return battlearena.SkillExp(world, result, basis)
}

/*
================
arenaE2ESides

The two sides of a match, in participant order.
================
*/
func arenaE2ESides(match *battleArenaMatch, characters []*enterworld.Character) [2][]*enterworld.Character {
	var sides [2][]*enterworld.Character
	for _, c := range characters {
		if p, ok := match.participants[c.ID]; ok && p.entered {
			sides[p.side] = append(sides[p.side], c)
		}
	}
	return sides
}
