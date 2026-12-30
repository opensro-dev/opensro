/*
===========================================================================

handler.go - the Treasure Rush's lifecycle

Port-only, custom (SRO_SERVER_MISSIONS). A reward event: waves of
treasure chests (monster/treasure_chest.go) at random valid points of
one region per wave, for players to break open. The engine owns the
event's start, persistence and cancellation; this handler owns its
waves and chests.

A wave starts every waveIntervalMinutes from the event's start, the
first on the first tick after it (so the engine's start notice comes
first). It draws its region from the event's bag (draw.go), then its
chests, Golden first so the rarest is the last to miss:

	searching -> spawning -> standing -> destroyed
	    |            |            \-> removing -> expired
	    |            \-> searching (point refused)   \-> destroyed
	    \-> failed (no valid point within the retry window)

	and any non-terminal state -> cancelled.

The wave is announced once every chest of it is placed or failed, with
the number that stand (never one that failed); the achievable total
loses every failed chest, so the gauge never waits for one. A Golden
chest's destruction is announced with its finder's name, after its
wave's own notice. At the event's end every chest still standing leaves
silently, and the event ends once every wave started and every chest
is terminal: a wave that placed nothing never ends the event early.

Outside effects (a spawn, a removal) go through EventRun.Do, so a step
that is not kept never repeats one. An expiry, a cancellation or a
failed spawn is never a destruction: it pays nothing.

===========================================================================
*/
package treasurerush

import (
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"slices"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/rewarddraw"
	"opensro.online/server/internal/game/world/monster"
)

// Timing units.
const (
	msPerSecond = 1000
	msPerMinute = 60 * msPerSecond
)

// A chest's states, as the event's state keeps them.
const (
	stateSearching = "searching"
	stateSpawning  = "spawning"
	stateStanding  = "standing"
	stateRemoving  = "removing"
	stateDestroyed = "destroyed"
	stateExpired   = "expired"
	stateFailed    = "failed"
	stateCancelled = "cancelled"
)

// A wave's states.
const (
	waveScheduled = "scheduled"
	wavePlacing   = "placing"
	waveAnnounced = "announced"
	waveSkipped   = "skipped"
)

// noRegion marks a wave whose region is not drawn yet.
const noRegion = -1

// The event's notices: the blue centre plate and the chat log (every
// Server Mission notice is both on the client, wire.MissionNotificationFrame).
var presentationNotice = servermission.Presentation{Chat: true, Center: true}

const (
	textWave       = "%s [Wave %d/%d] - %d treasure chests have appeared in %s!"
	textWaveSingle = "%s [Wave %d/%d] - 1 treasure chest has appeared in %s!"
	textGolden     = "[%s] has discovered a Golden Treasure Chest in %s!"
)

// placementOrder is the order a wave's chests are searched in: the
// rarest first.
var placementOrder = []monster.TreasureRarity{monster.TreasureGolden, monster.TreasureSilver, monster.TreasureBronze}

/*
================
Handler
================
*/
type Handler struct {
	World  World
	Random func(int) int
}

/*
================
eventState

The event's own block (EventRun.State). Bag holds the regions not yet
drawn in this round; Last the region drawn before.
================
*/
type eventState struct {
	EndsAtMs int64        `json:"endsAtMs"`
	Expired  bool         `json:"expired,omitempty"`
	Bag      []int        `json:"bag"`
	Last     int          `json:"last"`
	Waves    []waveState  `json:"waves"`
	Chests   []chestState `json:"chests"`
}

/*
================
waveState
================
*/
type waveState struct {
	DueAtMs int64  `json:"dueAtMs"`
	Region  int    `json:"region"`
	Status  string `json:"status"`
	// Grounds are the wave's hunting grounds (huntingGrounds mode; none
	// otherwise, and in a state an older build kept).
	Grounds []waveGround `json:"grounds,omitempty"`
}

/*
================
waveGround

One hunting ground: a region (an index of params.Regions) and the
ordinary monster and guide tile that mark it.
================
*/
type waveGround struct {
	Region int `json:"region"`
	Ground
}

/*
================
chestState

One chest. SearchUntilMs is the end of its retry window; Notice marks a
Golden destruction whose announcement waits for its wave's.
================
*/
type chestState struct {
	Slot   int    `json:"slot"`
	Wave   int    `json:"wave"`
	Rarity string `json:"rarity"`
	// Ground is the chest's index in its wave's Grounds.
	Ground        int       `json:"ground,omitempty"`
	Status        string    `json:"status"`
	NextAttemptMs int64     `json:"nextAttemptMs,omitempty"`
	SearchUntilMs int64     `json:"searchUntilMs,omitempty"`
	Attempts      int       `json:"attempts,omitempty"`
	At            Placement `json:"at"`
	SpawnedAtMs   int64     `json:"spawnedAtMs,omitempty"`
	EndedAtMs     int64     `json:"endedAtMs,omitempty"`
	Winner        string    `json:"winner,omitempty"`
	Notice        bool      `json:"notice,omitempty"`
}

/*
================
chestState.terminal
================
*/
func (c chestState) terminal() bool {
	switch c.Status {
	case stateDestroyed, stateExpired, stateFailed, stateCancelled:
		return true
	}
	return false
}

/*
================
chestState.placed

Whether the chest stood in the world at some point.
================
*/
func (c chestState) placed() bool {
	return c.SpawnedAtMs != 0
}

/*
================
chestState.settled

Whether the chest's placement is decided: it stood, or it never will.
================
*/
func (c chestState) settled() bool {
	return c.Status != stateSearching && c.Status != stateSpawning
}

/*
================
Handler.Validate

The params, the fields, the items and the boot's chests.
================
*/
func (h Handler) Validate(def servermission.EventDef) error {
	params, err := paramsOf(def)
	if err != nil {
		return err
	}
	if err := params.validate(); err != nil {
		return fmt.Errorf("%s: %w", def.ID, err)
	}
	if !sameChests(params.bootChests(), h.World.BootChests()) {
		return fmt.Errorf("%s: the chests are not the ones the boot built (HP, model, size, ring); restart to apply them", def.ID)
	}
	for _, region := range params.Regions {
		if !h.World.FieldKnown(region.Field) {
			return fmt.Errorf("%s: region %s names the field %q, which regioninfo.txt does not hold", def.ID, region.Name, region.Field)
		}
		if params.HuntingGrounds != nil && len(h.World.Grounds(region.Field)) == 0 {
			return fmt.Errorf("%s: region %s holds no ordinary monster nest for huntingGrounds", def.ID, region.Name)
		}
	}
	for _, rarity := range monster.TreasureRarities {
		for _, entry := range params.chest(rarity).Loot {
			if err := h.checkLoot(entry, params.Pools); err != nil {
				return fmt.Errorf("%s: chests.%s.loot %w", def.ID, rarity.Key(), err)
			}
		}
	}
	return nil
}

/*
================
Handler.checkLoot

Every item the entry may hand out, at the entry's quantity, against the
world's item rules.
================
*/
func (h Handler) checkLoot(entry LootEntry, pools map[string][]string) error {
	for _, model := range entry.Models(pools) {
		if err := h.World.CheckItem(model, entry.Quantity); err != nil {
			if entry.Pool != "" {
				return fmt.Errorf("pool %s %s: %w", entry.Pool, model, err)
			}
			return fmt.Errorf("%s: %w", model, err)
		}
	}
	return nil
}

/*
================
Handler.Start

Schedules every wave from the event's start; the first is due at once
and starts on the next tick.
================
*/
func (h Handler) Start(run *servermission.EventRun) error {
	params, err := paramsOf(run.Def)
	if err != nil {
		return err
	}
	state := eventState{EndsAtMs: run.NowMs + int64(params.DurationMinutes)*msPerMinute, Last: noRegion}
	for wave := range params.Waves {
		due := run.NowMs + int64(wave*params.WaveIntervalMinutes)*msPerMinute
		state.Waves = append(state.Waves, waveState{DueAtMs: due, Region: noRegion, Status: waveScheduled})
	}
	return save(run, state)
}

/*
================
Handler.Advance

One tick: the end, the waves that are due, every chest, the notices;
true once every wave started and every chest is terminal.
================
*/
func (h Handler) Advance(run *servermission.EventRun) (bool, error) {
	params, err := paramsOf(run.Def)
	if err != nil {
		return false, err
	}
	state, err := load(run)
	if err != nil {
		return false, err
	}
	if !state.Expired && run.NowMs >= state.EndsAtMs {
		h.expire(run, &state)
	}
	h.startWaves(run, params, &state)
	for i := range state.Chests {
		h.step(run, params, &state, &state.Chests[i])
	}
	h.announce(run, params, &state)
	return state.finished(), save(run, state)
}

/*
================
eventState.finished
================
*/
func (s eventState) finished() bool {
	for _, wave := range s.Waves {
		if wave.Status != waveAnnounced && wave.Status != waveSkipped {
			return false
		}
	}
	for _, chest := range s.Chests {
		if !chest.terminal() {
			return false
		}
	}
	return true
}

/*
================
Handler.startWaves

Every due wave draws its region and its chests.
================
*/
func (h Handler) startWaves(run *servermission.EventRun, params Params, state *eventState) {
	for index := range state.Waves {
		wave := &state.Waves[index]
		if wave.Status != waveScheduled || run.NowMs < wave.DueAtMs {
			continue
		}
		if params.HuntingGrounds != nil {
			h.startGroundWave(run, params, state, index)
			continue
		}
		wave.Region, state.Bag = drawRegion(state.Bag, len(params.Regions), state.Last, h.random())
		state.Last, wave.Status = wave.Region, wavePlacing
		for _, rarity := range placementOrder {
			for range params.chest(rarity).PerWave {
				state.Chests = append(state.Chests, chestState{Slot: len(state.Chests), Wave: index, Rarity: rarity.Key(),
					Status: stateSearching, NextAttemptMs: run.NowMs,
					SearchUntilMs: run.NowMs + int64(params.Spawn.RetryWindowSeconds)*msPerSecond})
			}
		}
	}
}

/*
================
Handler.startGroundWave

Draws the wave's grounds and deals its chests over them, searched
rarest first as any wave's.
================
*/
func (h Handler) startGroundWave(run *servermission.EventRun, params Params, state *eventState, index int) {
	wave := &state.Waves[index]
	wave.Grounds = drawGrounds(h.groundCandidates(params), state.lastGrounds(index), params.HuntingGrounds.PerWave, h.random())
	wave.Status, wave.Region = wavePlacing, 0
	if len(wave.Grounds) == 0 {
		return
	}
	wave.Region = wave.Grounds[0].Region
	counts := map[monster.TreasureRarity]int{}
	for _, rarity := range monster.TreasureRarities {
		counts[rarity] = params.chest(rarity).PerWave
	}
	type dealtChest struct {
		ground int
		rarity monster.TreasureRarity
	}
	var chests []dealtChest
	for ground, rarities := range dealRarities(counts, len(wave.Grounds), h.random()) {
		for _, rarity := range rarities {
			chests = append(chests, dealtChest{ground: ground, rarity: rarity})
		}
	}
	slices.SortStableFunc(chests, func(a, b dealtChest) int {
		return slices.Index(placementOrder, a.rarity) - slices.Index(placementOrder, b.rarity)
	})
	for _, chest := range chests {
		state.Chests = append(state.Chests, chestState{Slot: len(state.Chests), Wave: index, Rarity: chest.rarity.Key(),
			Ground: chest.ground, Status: stateSearching, NextAttemptMs: run.NowMs,
			SearchUntilMs: run.NowMs + int64(params.Spawn.RetryWindowSeconds)*msPerSecond})
	}
}

/*
================
Handler.groundCandidates

Every region's hunting grounds, in the regions' order.
================
*/
func (h Handler) groundCandidates(params Params) []waveGround {
	var candidates []waveGround
	for region, area := range params.Regions {
		for _, ground := range h.World.Grounds(area.Field) {
			candidates = append(candidates, waveGround{Region: region, Ground: ground})
		}
	}
	return candidates
}

/*
================
eventState.lastGrounds

The grounds of the latest wave before index that drew any.
================
*/
func (s eventState) lastGrounds(index int) []waveGround {
	for i := index - 1; i >= 0; i-- {
		if len(s.Waves[i].Grounds) > 0 {
			return s.Waves[i].Grounds
		}
	}
	return nil
}

/*
================
eventState.chestRegion

The region a chest stands in: its ground's, or its wave's.
================
*/
func (s eventState) chestRegion(c chestState) int {
	wave := s.Waves[c.Wave]
	if c.Ground >= 0 && c.Ground < len(wave.Grounds) {
		return wave.Grounds[c.Ground].Region
	}
	return wave.Region
}

/*
================
Handler.step

One chest's transition for this tick.
================
*/
func (h Handler) step(run *servermission.EventRun, params Params, state *eventState, c *chestState) {
	switch c.Status {
	case stateSearching:
		h.search(run, params, state, c)
	case stateSpawning:
		h.settleSpawn(run, params, state, c)
	case stateStanding:
		h.watch(run, c)
	case stateRemoving:
		h.settleRemoval(run, c)
	}
}

/*
================
Handler.search

One bounded search when its attempt is due. A miss waits the retry
interval and moves on to the wave's next ground; a miss whose next attempt would pass the retry window fails
the chest for good.
================
*/
func (h Handler) search(run *servermission.EventRun, params Params, state *eventState, c *chestState) {
	if run.NowMs < c.NextAttemptMs {
		return
	}
	c.Attempts++
	region := params.Regions[state.chestRegion(*c)]
	var ground Ground
	if grounds := state.Waves[c.Wave].Grounds; c.Ground >= 0 && c.Ground < len(grounds) {
		ground = grounds[c.Ground].Ground
	}
	at, found := h.World.Search(run.Division, SearchRequest{Field: region.Field, Ground: ground, Attempts: params.Spawn.MaxAttempts,
		SpacingUnits: float64(params.Spawn.MinSpacingMetres * worldUnitsPerMetre), Avoid: state.points()})
	if !found {
		// Some grounds are too small for their share: 31 of the shipped 260
		// hold fewer than ten chests at the shipped spacing, one of them
		// only a single one. The next attempt tries the wave's next ground.
		if grounds := len(state.Waves[c.Wave].Grounds); grounds > 0 {
			c.Ground = (c.Ground + 1) % grounds
		}
		h.retryOrFail(run, params, c)
		return
	}
	rarity := rarityOf(c.Rarity)
	chest := params.chest(rarity)
	c.Status, c.At = stateSpawning, at
	request := SpawnRequest{Key: Key(run.Instance, c.Slot), RefObjID: monster.TreasureChestRefID(rarity), At: at,
		Contents: rewarddraw.Draw(chest.Loot, params.Pools, chest.Draws, h.random()), Honor: chest.Honor,
		ReservationMs: int64(params.ReservationSeconds) * msPerSecond, NowMs: run.NowMs}
	division, world := run.Division, h.World
	run.Do(func() { world.Spawn(division, request) })
}

/*
================
eventState.points

Where the event's chests stand or are about to: the spacing keeps the
next one away from them.
================
*/
func (s eventState) points() []Placement {
	var out []Placement
	for _, c := range s.Chests {
		if c.Status == stateSpawning || c.Status == stateStanding || c.Status == stateRemoving {
			out = append(out, c.At)
		}
	}
	return out
}

/*
================
Handler.retryOrFail

A failure is counted, not logged: the wave's notice logs its misses in
one line (Handler.announceWave).
================
*/
func (h Handler) retryOrFail(run *servermission.EventRun, params Params, c *chestState) {
	next := run.NowMs + int64(params.Spawn.RetrySeconds)*msPerSecond
	if next <= c.SearchUntilMs {
		c.Status, c.NextAttemptMs = stateSearching, next
		return
	}
	c.Status, c.EndedAtMs = stateFailed, run.NowMs
}

/*
================
Handler.settleSpawn

The spawn effect ran last tick: the chest stands, it was already
destroyed in that one step, or the point was refused (search again).
================
*/
func (h Handler) settleSpawn(run *servermission.EventRun, params Params, state *eventState, c *chestState) {
	key := Key(run.Instance, c.Slot)
	fate := h.World.Fate(run.Division, key)
	switch fate.State {
	case FateDestroyed:
		c.SpawnedAtMs = fate.SpawnedAtMs
		h.destroyed(run, c, fate)
	case FatePlaced:
		c.Status, c.SpawnedAtMs = stateStanding, fate.SpawnedAtMs
		if state.Expired {
			// Placed in the very step the event ended: it leaves at once.
			c.Status = stateRemoving
			division, world := run.Division, h.World
			run.Do(func() { world.Remove(division, key) })
		}
	default:
		h.forget(run, key)
		if state.Expired {
			c.Status, c.EndedAtMs = stateExpired, run.NowMs
			return
		}
		h.retryOrFail(run, params, c)
	}
}

/*
================
Handler.watch

A standing chest: its destruction, or an outside removal.
================
*/
func (h Handler) watch(run *servermission.EventRun, c *chestState) {
	fate := h.World.Fate(run.Division, Key(run.Instance, c.Slot))
	switch fate.State {
	case FatePlaced:
	case FateDestroyed:
		h.destroyed(run, c, fate)
	default:
		h.end(run, c, stateFailed, run.NowMs)
	}
}

/*
================
Handler.settleRemoval

The expiry's removal ran: a destruction that landed first keeps it.
================
*/
func (h Handler) settleRemoval(run *servermission.EventRun, c *chestState) {
	key := Key(run.Instance, c.Slot)
	fate := h.World.Fate(run.Division, key)
	switch fate.State {
	case FateDestroyed:
		h.destroyed(run, c, fate)
	case FatePlaced:
		division, world := run.Division, h.World
		run.Do(func() { world.Remove(division, key) })
	default:
		h.end(run, c, stateExpired, run.NowMs)
	}
}

/*
================
Handler.destroyed

A Golden chest's finder is announced once its wave was.
================
*/
func (h Handler) destroyed(run *servermission.EventRun, c *chestState, fate Fate) {
	c.Winner = fate.Winner
	c.Notice = rarityOf(c.Rarity) == monster.TreasureGolden && fate.Winner != ""
	h.end(run, c, stateDestroyed, fate.EndedAtMs)
}

/*
================
Handler.end
================
*/
func (h Handler) end(run *servermission.EventRun, c *chestState, status string, atMs int64) {
	c.Status, c.EndedAtMs = status, atMs
	h.forget(run, Key(run.Instance, c.Slot))
}

/*
================
Handler.forget

Drops the world's record once the state that read it is kept.
================
*/
func (h Handler) forget(run *servermission.EventRun, key string) {
	division, world := run.Division, h.World
	run.Do(func() { world.Forget(division, key) })
}

/*
================
Handler.expire

The event's time is up: no wave starts any more, a chest still searching
stops, and every standing one leaves silently.
================
*/
func (h Handler) expire(run *servermission.EventRun, state *eventState) {
	state.Expired = true
	for i := range state.Waves {
		if state.Waves[i].Status == waveScheduled {
			state.Waves[i].Status = waveSkipped
		}
	}
	for i := range state.Chests {
		c := &state.Chests[i]
		switch c.Status {
		case stateSearching:
			c.Status, c.EndedAtMs = stateExpired, run.NowMs
		case stateStanding:
			c.Status = stateRemoving
			key, division, world := Key(run.Instance, c.Slot), run.Division, h.World
			run.Do(func() { world.Remove(division, key) })
		}
	}
}

/*
================
Handler.announce

Each wave whose chests are all settled is announced once, then the
Golden finds of announced waves.
================
*/
func (h Handler) announce(run *servermission.EventRun, params Params, state *eventState) {
	for index := range state.Waves {
		wave := &state.Waves[index]
		if wave.Status != wavePlacing || !state.waveSettled(index) {
			continue
		}
		if state.Expired {
			// The event ended while the wave was being placed: its
			// chests already left, so it is never announced.
			wave.Status = waveSkipped
			continue
		}
		wave.Status = waveAnnounced
		h.announceWave(run, params, state, index)
	}
	for i := range state.Chests {
		c := &state.Chests[i]
		if c.Notice && state.Waves[c.Wave].Status == waveAnnounced {
			c.Notice = false
			region := params.Regions[state.chestRegion(*c)].Name
			run.Announce(fmt.Sprintf(textGolden, c.Winner, region), presentationNotice)
		}
	}
}

/*
================
eventState.waveSettled
================
*/
func (s eventState) waveSettled(wave int) bool {
	for _, c := range s.Chests {
		if c.Wave == wave && !c.settled() {
			return false
		}
	}
	return true
}

/*
================
Handler.announceWave

The number that stand, never the number asked for. A wave that placed
nothing is not announced; its misses go to the log in one line.
================
*/
func (h Handler) announceWave(run *servermission.EventRun, params Params, state *eventState, index int) {
	region := state.waveRegions(params, index)
	placed, failed := 0, 0
	for _, c := range state.Chests {
		if c.Wave != index {
			continue
		}
		if c.placed() {
			placed++
		} else if c.Status == stateFailed {
			failed++
		}
	}
	if failed > 0 {
		log.Warnf("server missions: %s Treasure Rush %d wave %d placed %d of %d chests in %s (%d found no valid point)",
			run.Division, run.Instance, index+1, placed, params.waveSize(), region, failed)
	}
	switch placed {
	case 0:
		return
	case 1:
		run.Announce(fmt.Sprintf(textWaveSingle, run.Def.Name, index+1, len(state.Waves), region), presentationNotice)
	default:
		run.Announce(fmt.Sprintf(textWave, run.Def.Name, index+1, len(state.Waves), placed, region), presentationNotice)
	}
}

/*
================
eventState.waveRegions

The names of the regions the wave fell on, each once: its grounds'
in their order, or its one region.
================
*/
func (s eventState) waveRegions(params Params, index int) string {
	wave := s.Waves[index]
	if len(wave.Grounds) == 0 {
		return params.Regions[wave.Region].Name
	}
	var names []string
	for _, ground := range wave.Grounds {
		if name := params.Regions[ground.Region].Name; !slices.Contains(names, name) {
			names = append(names, name)
		}
	}
	return joinNames(names)
}

/*
================
Handler.Cancel

Every chest not yet terminal is cancelled; a standing one leaves the
world silently (no destruction, no reward). After a restart the world
holds none, and none is ever placed again (F4).
================
*/
func (h Handler) Cancel(run *servermission.EventRun, _ string) {
	state, err := load(run)
	if err != nil {
		return
	}
	for i := range state.Waves {
		if state.Waves[i].Status == waveScheduled || state.Waves[i].Status == wavePlacing {
			state.Waves[i].Status = waveSkipped
		}
	}
	for i := range state.Chests {
		c := &state.Chests[i]
		if c.terminal() {
			continue
		}
		placed := c.Status != stateSearching
		c.Status, c.EndedAtMs, c.Notice = stateCancelled, run.NowMs, false
		if !placed {
			continue
		}
		key, division, world := Key(run.Instance, c.Slot), run.Division, h.World
		run.Do(func() {
			world.Remove(division, key)
			world.Forget(division, key)
		})
	}
	_ = save(run, state)
}

/*
================
rarityOf
================
*/
func rarityOf(key string) monster.TreasureRarity {
	for _, rarity := range monster.TreasureRarities {
		if rarity.Key() == key {
			return rarity
		}
	}
	return monster.TreasureNone
}

/*
================
Handler.random
================
*/
func (h Handler) random() func(int) int {
	if h.Random != nil {
		return h.Random
	}
	return rand.IntN
}

/*
================
load / save
================
*/
func load(run *servermission.EventRun) (eventState, error) {
	return decodeState(run.State)
}

func decodeState(data json.RawMessage) (eventState, error) {
	var state eventState
	if err := json.Unmarshal(data, &state); err != nil {
		return state, fmt.Errorf("%s state: %w", Kind, err)
	}
	return state, nil
}

func save(run *servermission.EventRun, state eventState) error {
	data, err := encode(state)
	if err != nil {
		return err
	}
	run.State = data
	return nil
}

func encode(state eventState) (json.RawMessage, error) {
	return json.Marshal(state)
}
