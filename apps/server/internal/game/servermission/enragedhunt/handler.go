/*
===========================================================================

handler.go - the Enraged Unique Hunt's lifecycle (Phase 3)

Port-only, custom (SRO_SERVER_MISSIONS). The first production event
kind: waves of Enraged uniques (STR and INT variants scaled to the level
cap) at random outdoor points (near the native spawn points of the
uniques params.spawnPoints names, when it names some), no unique twice
in one wave (selection.go), each alive at most its lifetime from its
actual spawn. The engine owns the event's start, persistence and
cancellation; this handler owns its uniques:

	scheduled -> searching -> spawning -> active -> killed
	                 |            |           \-> expiring -> expired
	                 |            \-> searching (point refused)   \-> killed
	                 \-> failed (no valid point within the retry window)

	and any non-terminal state -> cancelled.

Every wave keeps its own time whatever the others do (F15.1); a unique's
lifetime starts at its actual spawn; the event ends once every unique is
terminal. Outside effects (a spawn, a removal) go through EventRun.Do,
so a step that is not kept never repeats one; the world reports each
outcome by the unique's key on the next tick, and the world alone decides
between a death and an expiry (World.Remove keeps a dead unique killed).
An expiry, a cancellation or a failed spawn is never a kill: the removal
is silent and pays nothing.

===========================================================================
*/
package enragedhunt

import (
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"strings"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/servermission"
)

// Timing units.
const (
	msPerSecond = 1000
	msPerMinute = 60 * msPerSecond
)

// A unique's states, as the event's state keeps them.
const (
	stateScheduled = "scheduled"
	stateSearching = "searching"
	stateSpawning  = "spawning"
	stateActive    = "active"
	stateExpiring  = "expiring"
	stateKilled    = "killed"
	stateExpired   = "expired"
	stateFailed    = "failed"
	stateCancelled = "cancelled"
)

// The event's own notice: the expiry, on chat. The appearance is the
// native unique notice the world sends, enriched with the build and the
// region (F37: one announcement, not two); the kill is the native one,
// its ranking Phase 4's: the message log alone, no banner (owner,
// 2026-12-22).
var (
	presentationExpiry  = servermission.Presentation{Chat: true}
	presentationRanking = servermission.Presentation{Log: true}
)

const (
	textExpiry         = "%s has disappeared."
	textRankingHeader  = "[%s] Final Ranking"
	missedSearchWindow = "spawn retry window elapsed"
	removedFromWorld   = "removed from the world"
	// UnknownZone stands for a region textzonename does not name.
	UnknownZone = "the wilds"
)

/*
================
Handler
================
*/
type Handler struct {
	World  World
	Random func(int) int
	// MapZones sends the uniques' map zones to the clients (EnvMapZones).
	MapZones bool
	// MapCircles withholds the hunting ground so only the search circle is drawn.
	MapCircles bool
}

/*
================
eventState

The event's own block (EventRun.State).
================
*/
type eventState struct {
	Uniques []uniqueState `json:"uniques"`
}

/*
================
uniqueState

One unique instance. DueAtMs is its wave's time; SearchUntilMs the end
of its retry window; ExpiresAtMs its spawn plus its lifetime.
================
*/
type uniqueState struct {
	Slot     int    `json:"slot"`
	Wave     int    `json:"wave"`
	Codename string `json:"codename"`
	Build    string `json:"build"`
	// Field is the hunting field a schedule gave this spawn alone; empty,
	// it draws in every field (Params.huntingFields).
	Field         string    `json:"field,omitempty"`
	RefObjID      uint32    `json:"refObjId"`
	Name          string    `json:"name"`
	Status        string    `json:"status"`
	DueAtMs       int64     `json:"dueAtMs"`
	NextAttemptMs int64     `json:"nextAttemptMs,omitempty"`
	SearchUntilMs int64     `json:"searchUntilMs,omitempty"`
	Attempts      int       `json:"attempts,omitempty"`
	At            Placement `json:"at"`
	// ZoneAt is the centre of its map zone (MapZoneParams), its map
	// block's middle; nil without one.
	ZoneAt      *Placement `json:"zoneAt,omitempty"`
	SpawnedAtMs int64      `json:"spawnedAtMs,omitempty"`
	ExpiresAtMs int64      `json:"expiresAtMs,omitempty"`
	EndedAtMs   int64      `json:"endedAtMs,omitempty"`
	Reason      string     `json:"reason,omitempty"`
}

/*
================
uniqueState.fields

The fields this unique's search draws in: its own, else the event's.
================
*/
func (u uniqueState) fields(params Params) []string {
	if u.Field != "" {
		return []string{u.Field}
	}
	return params.huntingFields()
}

/*
================
uniqueState.terminal
================
*/
func (u uniqueState) terminal() bool {
	switch u.Status {
	case stateKilled, stateExpired, stateFailed, stateCancelled:
		return true
	}
	return false
}

/*
================
Handler.Validate

The params, the variants each pool needs and the boot's scaling.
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
	scaling, _ := params.bootScaling()
	if !sameScaling(scaling, h.World.BootScaling()) {
		return fmt.Errorf("%s: the scaling is not the one the Enraged references were built with at boot; restart to apply it", def.ID)
	}
	for _, pool := range []struct {
		build string
		names []string
	}{{buildSTR, params.StrPool}, {buildINT, params.IntPool}} {
		if err := h.checkVariants(def.ID, pool.build, pool.names); err != nil {
			return err
		}
	}
	if err := h.checkSpawnPoints(def.ID, params.SpawnPoints); err != nil {
		return err
	}
	if err := h.checkHuntingGrounds(def.ID, params.HuntingGrounds); err != nil {
		return err
	}
	if err := h.checkRewardItems(def.ID, params.Rewards); err != nil {
		return err
	}
	return h.checkIdentities(def.ID, params)
}

/*
================
Handler.checkSpawnPoints

Every codename whose spawn points the hunt reuses must have one on this
shard's open world: a typo would otherwise drop its points silently.
================
*/
func (h Handler) checkSpawnPoints(id string, codenames []string) error {
	for _, codename := range codenames {
		if h.World.SpawnPoints(codename) == 0 {
			return fmt.Errorf("%s: spawnPoints names %s, which has no open-world spawn point", id, codename)
		}
	}
	return nil
}

/*
================
Handler.checkHuntingGrounds

Every field must be a #FIELD section of this shard's regioninfo.txt
(a typo would draw from the others silently), and together they must
hold at least one ordinary monster's nest.
================
*/
func (h Handler) checkHuntingGrounds(id string, grounds *HuntingGroundsParams) error {
	if grounds == nil {
		return nil
	}
	for _, field := range grounds.Fields {
		if !h.World.FieldKnown(field) {
			return fmt.Errorf("%s: huntingGrounds names %s, which regioninfo.txt does not hold", id, field)
		}
	}
	if h.World.HuntingGrounds(grounds.Fields) == 0 {
		return fmt.Errorf("%s: huntingGrounds holds no ordinary monster nest", id)
	}
	return nil
}

/*
================
Handler.checkIdentities

Two codenames of one unique (a native _L2/_L3 row beside its base) would
let one instance field the same unique twice under two codenames: the
pools must name each unique once.
================
*/
func (h Handler) checkIdentities(id string, params Params) error {
	owner := map[string]string{}
	for _, codename := range append(append([]string(nil), params.StrPool...), params.IntPool...) {
		variant, _ := h.World.Variant(codename, buildSTR)
		if other, seen := owner[variant.Name]; seen && other != codename {
			return fmt.Errorf("%s: %s and %s are the same unique (%s)", id, other, codename, variant.Name)
		}
		owner[variant.Name] = codename
	}
	return nil
}

/*
================
Handler.checkVariants
================
*/
func (h Handler) checkVariants(id, build string, pool []string) error {
	for _, codename := range pool {
		if _, ok := h.World.Variant(codename, build); !ok {
			return fmt.Errorf("%s: %s has no Enraged %s variant (not an announced native unique)", id, codename, build)
		}
	}
	return nil
}

/*
================
Handler.Start

Draws each wave's uniques (distinct within the wave) and schedules every
wave from the event's start; or the schedule's spawns, drawn for the
whole event at once.
================
*/
func (h Handler) Start(run *servermission.EventRun) error {
	params, err := paramsOf(run.Def)
	if err != nil {
		return err
	}
	if params.Schedule != nil {
		return h.startSchedule(run, params)
	}
	state := eventState{}
	for wave, w := range params.Waves {
		picks, ok := drawWave(params.StrPool, params.IntPool, w.Str, w.Int, h.random())
		if !ok {
			return fmt.Errorf("wave %d asks for %d STR and %d INT distinct uniques and the pools hold too few", wave, w.Str, w.Int)
		}
		due := run.NowMs + int64(w.AtMinutes)*msPerMinute
		for _, p := range picks {
			state.Uniques = append(state.Uniques, h.scheduled(len(state.Uniques), wave, p, due))
		}
	}
	return save(run, state)
}

/*
================
Handler.startSchedule

One unique per spawn, each its own wave, EveryMinutes apart; each keeps
the field drawn for it.
================
*/
func (h Handler) startSchedule(run *servermission.EventRun, params Params) error {
	n := params.Schedule.Spawns
	picks, ok := drawSchedule(params.StrPool, params.IntPool, n, h.random())
	if !ok {
		return fmt.Errorf("the schedule asks for %d distinct uniques and the pools hold too few", n)
	}
	fields := drawFields(params.huntingFields(), n, h.random())
	state := eventState{}
	for i, p := range picks {
		due := run.NowMs + int64(i*params.Schedule.EveryMinutes)*msPerMinute
		u := h.scheduled(i, i, p, due)
		if i < len(fields) {
			u.Field = fields[i]
		}
		state.Uniques = append(state.Uniques, u)
	}
	return save(run, state)
}

/*
================
Handler.scheduled
================
*/
func (h Handler) scheduled(slot, wave int, p pick, due int64) uniqueState {
	variant, _ := h.World.Variant(p.Codename, p.Build)
	return uniqueState{Slot: slot, Wave: wave, Codename: p.Codename, Build: p.Build, RefObjID: variant.RefObjID,
		Name: variant.Name, Status: stateScheduled, DueAtMs: due}
}

/*
================
Handler.Advance

Steps every unique; true once all are terminal.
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
	done := true
	for i := range state.Uniques {
		h.step(run, params, &state.Uniques[i])
		done = done && state.Uniques[i].terminal()
	}
	return done, save(run, state)
}

/*
================
Handler.step

One unique's transition for this tick.
================
*/
func (h Handler) step(run *servermission.EventRun, params Params, u *uniqueState) {
	switch u.Status {
	case stateScheduled:
		if run.NowMs >= u.DueAtMs {
			u.Status = stateSearching
			u.NextAttemptMs = run.NowMs
			u.SearchUntilMs = u.DueAtMs + int64(params.Spawn.RetryWindowMinutes)*msPerMinute
			h.search(run, params, u)
		}
	case stateSearching:
		h.search(run, params, u)
	case stateSpawning:
		h.settleSpawn(run, params, u)
	case stateActive:
		h.watch(run, u)
	case stateExpiring:
		h.settleExpiry(run, u)
	}
}

/*
================
Handler.search

One bounded search when its attempt is due. A miss waits the retry
interval; a miss whose next attempt would pass the retry window fails
the unique for good (F15.1), and nothing else.
================
*/
func (h Handler) search(run *servermission.EventRun, params Params, u *uniqueState) {
	if run.NowMs < u.NextAttemptMs {
		return
	}
	// A zero window allows the initial search only. A delayed tick must
	// not turn a scheduled retry into a late spawn.
	if params.Spawn.RetryWindowMinutes > 0 && run.NowMs > u.SearchUntilMs {
		h.retryOrFail(run, params, u, missedSearchWindow)
		return
	}
	u.Attempts++
	at, found := h.World.Search(run.Division, SearchRequest{RefObjID: u.RefObjID,
		LeashUnits: float64(params.Leash.RadiusMetres * worldUnitsPerMetre), Attempts: params.Spawn.MaxAttempts,
		SpawnPoints: params.SpawnPoints, Fields: u.fields(params)})
	if !found {
		h.retryOrFail(run, params, u, "no valid outdoor point")
		return
	}
	u.Status, u.At = stateSpawning, at
	u.ZoneAt = zoneCentre(params, at)
	request := SpawnRequest{Key: Key(run.Instance, u.Slot), RefObjID: u.RefObjID, At: at,
		LeashUnits:     float64(params.Leash.RadiusMetres * worldUnitsPerMetre),
		ReturnMs:       int64(params.Leash.ReturnSeconds) * msPerSecond,
		ReturnAttempts: params.Leash.ReturnAttempts, LifetimeMs: int64(params.LifetimeMinutes) * msPerMinute,
		AuraSkillID: params.Auras.skillOf(u.Build), Rewards: params.Rewards.Resolve(), NowMs: run.NowMs}
	division, world := run.Division, h.World
	run.Do(func() { world.Spawn(division, request) })
}

/*
================
Handler.retryOrFail
================
*/
func (h Handler) retryOrFail(run *servermission.EventRun, params Params, u *uniqueState, reason string) {
	next := run.NowMs + int64(params.Spawn.RetrySeconds)*msPerSecond
	if next <= u.SearchUntilMs {
		u.Status, u.NextAttemptMs = stateSearching, next
		return
	}
	u.Status, u.EndedAtMs, u.Reason = stateFailed, run.NowMs, reason
	log.Warnf("server missions: %s event %d unique %d (%s %s) failed to spawn after %d attempts: %s",
		run.Division, run.Instance, u.Slot, u.Codename, u.Build, u.Attempts, reason)
}

/*
================
Handler.settleSpawn

The spawn effect ran last tick: the unique stands (its lifetime starts
at the world's spawn time), it already fell (a kill inside that one
step is a kill, never a refused point), or the point was refused
(search again).
================
*/
func (h Handler) settleSpawn(run *servermission.EventRun, params Params, u *uniqueState) {
	key := Key(run.Instance, u.Slot)
	fate := h.World.Fate(run.Division, key)
	switch fate.State {
	case FateKilled:
		h.recordKill(run, u, fate)
		return
	case FateRemoved, FateVanished:
		u.SpawnedAtMs = fate.SpawnedAtMs
		h.end(run, u, stateFailed, run.NowMs, removedFromWorld)
		return
	}
	if fate.State != FatePlaced {
		h.forget(run, key)
		h.retryOrFail(run, params, u, "the spawn refused the point")
		return
	}
	u.Status, u.SpawnedAtMs = stateActive, fate.SpawnedAtMs
	u.ExpiresAtMs = fate.SpawnedAtMs + int64(params.LifetimeMinutes)*msPerMinute
}

/*
================
Handler.watch

A living unique: its death, an outside removal, or its deadline.
================
*/
func (h Handler) watch(run *servermission.EventRun, u *uniqueState) {
	key := Key(run.Instance, u.Slot)
	fate := h.World.Fate(run.Division, key)
	switch fate.State {
	case FateKilled:
		h.recordKill(run, u, fate)
		return
	case FatePlaced:
	default:
		h.end(run, u, stateFailed, run.NowMs, removedFromWorld)
		return
	}
	if run.NowMs < u.ExpiresAtMs {
		return
	}
	u.Status = stateExpiring
	division, world := run.Division, h.World
	run.Do(func() { world.Remove(division, key) })
}

/*
================
Handler.settleExpiry

The removal ran: a death that landed first keeps the kill.
================
*/
func (h Handler) settleExpiry(run *servermission.EventRun, u *uniqueState) {
	key := Key(run.Instance, u.Slot)
	fate := h.World.Fate(run.Division, key)
	switch fate.State {
	case FateKilled:
		h.recordKill(run, u, fate)
	case FatePlaced:
		division, world := run.Division, h.World
		run.Do(func() { world.Remove(division, key) })
	default:
		h.end(run, u, stateExpired, run.NowMs, "")
		run.Announce(fmt.Sprintf(textExpiry, u.Name), presentationExpiry)
	}
}

/*
================
Handler.recordKill

The world already paid the kill. Preserve its times even if the engine
has not yet observed the spawn, then retire only the tracking record.
================
*/
func (h Handler) recordKill(run *servermission.EventRun, u *uniqueState, fate Fate) {
	u.SpawnedAtMs = fate.SpawnedAtMs
	announceRanking(run, u, fate.Ranking)
	h.end(run, u, stateKilled, fate.EndedAtMs, "")
}

/*
================
announceRanking

A ranked kill's places in the chat, under the unique's name without its
build; nothing when nobody ranked. Once: the kill is recorded once.
================
*/
func announceRanking(run *servermission.EventRun, u *uniqueState, lines []string) {
	if len(lines) == 0 {
		return
	}
	run.Announce(fmt.Sprintf(textRankingHeader, strings.TrimPrefix(u.Name, "["+u.Build+"] ")), presentationRanking)
	for _, line := range lines {
		run.Announce(line, presentationRanking)
	}
}

/*
================
Handler.end
================
*/
func (h Handler) end(run *servermission.EventRun, u *uniqueState, status string, atMs int64, reason string) {
	u.Status, u.EndedAtMs, u.Reason = status, atMs, reason
	h.forget(run, Key(run.Instance, u.Slot))
}

/*
================
Handler.forget

Drops the world's record once the state that read it is kept: a step
that is not kept reads the same fate again.
================
*/
func (h Handler) forget(run *servermission.EventRun, key string) {
	division, world := run.Division, h.World
	run.Do(func() { world.Forget(division, key) })
}

/*
================
Handler.Cancel

Keep a kill the world has settled between steps. Cancel the remaining
slots and remove living bosses silently. After a restart the world
holds none, and none is ever spawned again (F4).
================
*/
func (h Handler) Cancel(run *servermission.EventRun, _ string) {
	state, err := load(run)
	if err != nil {
		return
	}
	for i := range state.Uniques {
		u := &state.Uniques[i]
		if u.terminal() {
			continue
		}
		h.cancelOne(run, u)
	}
	_ = save(run, state)
}

/*
================
Handler.cancelOne
================
*/
func (h Handler) cancelOne(run *servermission.EventRun, u *uniqueState) {
	placed := u.Status == stateSpawning || u.Status == stateActive || u.Status == stateExpiring
	u.Status, u.EndedAtMs = stateCancelled, run.NowMs
	if !placed {
		return
	}
	key, division, world := Key(run.Instance, u.Slot), run.Division, h.World
	if fate := world.Fate(division, key); fate.State == FateKilled {
		h.recordKill(run, u, fate)
		return
	}
	run.Do(func() {
		world.Remove(division, key)
		world.Forget(division, key)
	})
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
AuraParams.skillOf
================
*/
func (a AuraParams) skillOf(build string) uint32 {
	if build == buildSTR {
		return a.StrSkillID
	}
	return a.IntSkillID
}

/*
================
load / save
================
*/
func load(run *servermission.EventRun) (eventState, error) {
	var state eventState
	if err := json.Unmarshal(run.State, &state); err != nil {
		return state, fmt.Errorf("%s state: %w", Kind, err)
	}
	return state, nil
}

func save(run *servermission.EventRun, state eventState) error {
	data, err := json.Marshal(state)
	if err != nil {
		return err
	}
	run.State = data
	return nil
}
