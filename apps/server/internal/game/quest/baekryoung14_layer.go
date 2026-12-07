/*
===========================================================================

baekryoung14_layer.go - with Sinmu to the fourth floor: the escort

The instance programme of QNO_TQ_BAEKRYOUNG_14 (baekryoung.go). The
quest is never offered: step 13's programme starts it as the letter
pays, and Baekryong's talk then carries the passage row into the
escort world (INS_QNO_TQ_BAEKRYEONG_14, definition 21; its sister
world, definition 28, runs the same programme and is never entered
directly in the port). Inside, the programme raises Sinmu beside
the traveller as the captured follower the tomb staging bands as
the one companion class, starts the thirty-minute clock the
mission word carries, and walks the native encounter's beats:

  - two Assassin thieves (MOB_QT_TQ_THIEF_02) fall on the party
    every minute while the escort runs;
  - the clock warns at ten and at five minutes left (the lines
    the native event clock speaks) and fails the step at zero;
  - reaching any of the four Rae caves' ground (the native probe
    points, region and radius below) opens the parting scene:
    Sinmu speaks his four lines five seconds apart, and the step
    pays where he stands, with no reward, as its popup promises;
  - losing Sinmu - his death, the clock, or the player's own
    give-up (the spec's forgets list) - fails the step and
    reopens step 13, which the traveller starts again at
    Baekryong, as the failure line itself directs.

The native raise lands some eighty seconds after entry, behind
the confrontation scene between Baekryong and Sinmu whose lines
ride its script handlers; the port raises on entry and speaks the
escort line at once. The native speeches after arrival are the
escort actor's own; the port banners them to the traveller, the
presentation the chain's other scenes use. Owner death mid-escort
reads as the capture family's release - the follower is a
runtime-only companion, gone at relog - and re-entering the world
raises him again on the record's standing clock.

===========================================================================
*/
package quest

import (
	"fmt"
	"strings"
	"sync"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// baekryoung14Definition is INS_QNO_TQ_BAEKRYEONG_14 in the
	// shipped gameworld table, and baekryoung14SecondDefinition
	// its _14_1 sister: layer limit 100, player limit 1.
	baekryoung14Definition       = instance.DefinitionID(21)
	baekryoung14SecondDefinition = instance.DefinitionID(28)

	// baekryoung14TravelPrefix marks the dialogue token of
	// Baekryong's passage row (AdvanceNpcQuest routes it).
	baekryoung14TravelPrefix = "baekryoung14:"

	// The escort the initializer resolves by name, and the
	// Assassin thieves the encounter's sweep spawns in pairs.
	baekryoung14CosCodename   = "NPC_CH_QT_FLAMEMASTER_COS"
	baekryoung14ThiefCodename = "MOB_QT_TQ_THIEF_02"
	baekryoung14ThiefCount    = 2

	// The mission's clock word: thirty minutes, warned at ten
	// and five left, counted here in milliseconds.
	baekryoung14EscortMinutes   = 30
	baekryoung14MinuteMs        = 60_000
	baekryoung14ThiefPeriodMs   = 60_000 // the sweep's own minute
	baekryoung14ThiefRadiusMin  = 90     // the sweep's landing ring
	baekryoung14ThiefRadiusSpan = 10

	// A cave mouth counts as reached within the native probe
	// radius of its point.
	baekryoung14ExitRadius = 100

	// The layer deadline the invitation carries: the escort's
	// thirty minutes with room to enter, arrive and be returned.
	baekryoung14LayerLifetimeMs = 2_700_000
)

// baekryoung14Exits are the native probe points of the arrival
// test: the mouths of the East, West, South and North Caves (Rae)
// across the two escort regions, in the tomb's own region frame.
var baekryoung14Exits = []simulation.Spawn{
	{RegionID: 0x8006, X: -13797, Z: 5604},
	{RegionID: 0x8005, X: 15685, Z: -19136},
	{RegionID: 0x8005, X: -15539, Z: 19983},
	{RegionID: 0x8005, X: -19279, Z: -15979},
	{RegionID: 0x8005, X: 19343, Z: 15631},
}

// The parting scene's beats after arrival, in milliseconds: the
// four speeches five seconds apart, the pay five after the last.
var baekryoung14CeremonyBeats = []struct {
	AtMs   int64
	Symbol string
}{
	{0, baekryoung14SymGone},
	{5_000, baekryoung14SymAsk},
	{10_000, baekryoung14SymAskMore},
	{15_000, baekryoung14SymReturn},
}

const baekryoung14CeremonyPayMs = 25_000 // the scene's last beat lands the pay

const baekryoung14SymBusy = baekryoung14SymNotAchieved // no way in now: his confused line

/*
================
baekryoung14Layer

One open escort layer, keyed by its world. The resident is the
name currently inside (one, by the definition's limit); the lease
arrives with the invitation outcome, so the close reads it lazily.
The escort's clock is absolute on the runtime clock: raisedMs
opens it, deadlineMs ends it, and arrivedMs (zero while the
escort runs) opens the parting scene, whose beats count from it.
================
*/
type baekryoung14Layer struct {
	division   string
	leader     string
	residents  map[string]bool
	lease      instance.Lease
	raisedMs   int64
	deadlineMs int64
	nextThief  int64
	warnedTen  bool
	warnedFive bool
	arrivedMs  int64
	beat       int
	ended      bool
}

/*
================
baekryoung14Programme

The programme's runtime state: one layer per open world, the
leases the invitations returned, and which leader already holds a
layer. Process-local, like the leases themselves.
================
*/
type baekryoung14Programme struct {
	mu         sync.Mutex
	layers     map[instance.ID]*baekryoung14Layer
	leases     map[instance.ID]instance.Lease
	leaderOpen map[string]instance.ID
}

/*
================
baekryoung14Now

The programme clock: milliseconds on the runtime clock, zero when
unwired (detached tests then see no elapsed time and nothing fires).
================
*/
func (rt *Runtime) baekryoung14Now() int64 {
	if rt.NowMs == nil {
		return 0
	}
	return rt.NowMs()
}

/*
================
RegisterBaekryoung14Programme

Subscribes the escort programme to both of its instance
definitions' lifecycles. Party-change and invitation-answer go
unregistered: the world takes one resident, who enters with the
invitation itself.
================
*/
func (rt *Runtime) RegisterBaekryoung14Programme() {
	handler := InstanceHandler{
		Setup:     rt.baekryoung14Setup,
		Enter:     rt.baekryoung14Enter,
		Leave:     rt.baekryoung14Leave,
		Update:    rt.baekryoung14Update,
		Activated: rt.baekryoung14Activated,
	}
	rt.RegisterInstanceHandler(baekryoung14Definition, handler)
	rt.RegisterInstanceHandler(baekryoung14SecondDefinition, handler)
}

/*
================
baekryoung14TalkReady

Whether a completion talk row may open: every quest but this one
is ready as soon as its own objective rule says so; the escort
never pays at a talk (its scene pays in the caves), so Baekryong's
row for it stays shut. The talk-row pass asks this of every
definition, so any other codename answers ready at once.
================
*/
func (rt *Runtime) baekryoung14TalkReady(c *enterworld.Character, def *Definition) bool {
	return def.Codename != baekryoung14QuestCodename
}

/*
================
baekryoung14TravelOption

Baekryong's passage row, offered while the escort runs and no
layer stands open for this traveller. It takes the doing row's
place; choosing and confirming it runs the invitation in
advanceBaekryoung14Travel.
================
*/
func (rt *Runtime) baekryoung14TravelOption(c *enterworld.Character, def *Definition, npc string) (NpcOption, bool) {
	if def.Codename != baekryoung14QuestCodename || npc != baekryoung10NpcCodename {
		return NpcOption{}, false
	}
	if activeQuestIndex(c, def.RefID) < 0 || rt.baekryoung14.leaderHasLayer(c.Name) {
		return NpcOption{}, false
	}
	return NpcOption{
		Codename:     baekryoung14TravelPrefix + def.Codename,
		TitleSymbol:  def.TitleSymbol,
		PromptSymbol: baekryoung14SymEscort,
		Complete:     true,
	}, true
}

/*
================
advanceBaekryoung14Travel

The confirmed passage row: a layer already open for this
traveller, or one that would not open, answers his confused line;
a good invitation moves the traveller in alone.
================
*/
func (rt *Runtime) advanceBaekryoung14Travel(c *enterworld.Character, npc string) (OpResult, error) {
	def, ok := rt.Defs.ByCodename(baekryoung14QuestCodename)
	if !ok || npc != baekryoung10NpcCodename {
		return OpResult{}, fmt.Errorf("quest %s wrong travel NPC", baekryoung14QuestCodename)
	}
	if activeQuestIndex(c, def.RefID) < 0 {
		return OpResult{}, fmt.Errorf("quest %s is not active", baekryoung14QuestCodename)
	}
	if rt.InstanceInvite == nil {
		return OpResult{}, fmt.Errorf("instance owner unavailable")
	}
	if rt.baekryoung14.leaderHasLayer(c.Name) {
		return OpResult{}, &dialogueRefusal{fmt.Errorf("a layer is already open"), baekryoung14SymBusy}
	}
	outcome := rt.InstanceInvite(c, InstanceInviteCall{
		Definition: baekryoung14Definition,
		Entry:      baekryoung13EntrySpawn,
		DeadlineMs: rt.baekryoung14Now() + baekryoung14LayerLifetimeMs,
		Solo:       true,
	})
	if !outcome.Opened || !outcome.LeaderIn {
		return OpResult{}, &dialogueRefusal{fmt.Errorf("the layer would not open"), baekryoung14SymBusy}
	}
	rt.baekryoung14.rememberLease(outcome.Lease, c.Name)
	return OpResult{}, nil
}

/*
================
leaderHasLayer

Whether this traveller already holds an open layer, on either
world of the escort.
================
*/
func (p *baekryoung14Programme) leaderHasLayer(name string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	_, open := p.leaderOpen[name]
	return open
}

/*
================
rememberLease

Keeps the invitation's lease and its traveller under the world
the layer opened as. The setup event may already have been
delivered; the layer adopts the lease at its next update.
================
*/
func (p *baekryoung14Programme) rememberLease(lease instance.Lease, leader string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.leases == nil {
		p.leases = make(map[instance.ID]instance.Lease)
	}
	if p.leaderOpen == nil {
		p.leaderOpen = make(map[string]instance.ID)
	}
	p.leases[lease.ID] = lease
	p.leaderOpen[leader] = lease.ID
}

/*
================
baekryoung14LayerFor

The layer state for one world, created on first sight (setup, or
an enter that raced it).
================
*/
func (rt *Runtime) baekryoung14LayerFor(event InstanceEvent) *baekryoung14Layer {
	p := &rt.baekryoung14
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.layers == nil {
		p.layers = make(map[instance.ID]*baekryoung14Layer)
	}
	layer := p.layers[event.World]
	if layer == nil {
		layer = &baekryoung14Layer{
			division:  event.Division,
			residents: make(map[string]bool),
		}
		p.layers[event.World] = layer
	}
	return layer
}

/*
================
baekryoung14ForgetLayer

Drops a finished layer and everything that pointed at it.
================
*/
func (rt *Runtime) baekryoung14ForgetLayer(world instance.ID) {
	p := &rt.baekryoung14
	p.mu.Lock()
	defer p.mu.Unlock()
	for name, id := range p.leaderOpen {
		if id == world {
			delete(p.leaderOpen, name)
		}
	}
	delete(p.layers, world)
	delete(p.leases, world)
}

/*
================
baekryoung14Setup

A layer opened.
================
*/
func (rt *Runtime) baekryoung14Setup(event InstanceEvent) {
	rt.baekryoung14LayerFor(event)
}

/*
================
baekryoung14Enter

A resident arrived: the first (and, by the definition's limit,
only) one through the door is the traveller who opened the gate.
================
*/
func (rt *Runtime) baekryoung14Enter(event InstanceEvent) {
	layer := rt.baekryoung14LayerFor(event)
	rt.baekryoung14.mu.Lock()
	layer.residents[event.Name] = true
	if layer.leader == "" {
		layer.leader = event.Name
	}
	rt.baekryoung14.mu.Unlock()
}

/*
================
baekryoung14Leave

A resident returned. When the world empties before its end, the
room closes behind them instead of idling to its deadline; the
escort itself is the owner's companion and walks out with them,
so re-entering takes the escort up again.
================
*/
func (rt *Runtime) baekryoung14Leave(event InstanceEvent) {
	rt.baekryoung14.mu.Lock()
	layer := rt.baekryoung14.layers[event.World]
	rt.baekryoung14.mu.Unlock()
	if layer == nil {
		return
	}
	rt.baekryoung14.mu.Lock()
	delete(layer.residents, event.Name)
	empty := len(layer.residents) == 0
	ended := layer.ended
	lease := layer.lease
	if lease.ID == 0 {
		lease = rt.baekryoung14.leases[event.World]
	}
	rt.baekryoung14.mu.Unlock()
	if !empty || ended {
		return
	}
	rt.baekryoung14ForgetLayer(event.World)
	if rt.InstanceClose != nil && lease.ID != 0 {
		rt.InstanceClose(lease)
	}
}

/*
================
baekryoung14Activated

The post-entry checkpoint: a resident who is not walking the
escort does not belong in its world - they hear the
instance-condition line and are returned (the native tail loop).
================
*/
func (rt *Runtime) baekryoung14Activated(event InstanceEvent) {
	character := rt.baekryoung14Character(event.Division, event.Name)
	if character == nil {
		return
	}
	def, ok := rt.Defs.ByCodename(baekryoung14QuestCodename)
	if !ok {
		return
	}
	if activeQuestIndex(character, def.RefID) >= 0 {
		return
	}
	rt.baekryoung14PushOne(event.Name, baekryoung10SymCondition)
	if rt.InstanceReturn != nil {
		rt.InstanceReturn(character)
	}
}

/*
================
baekryoung14Character

One division character by name, from the character source.
================
*/
func (rt *Runtime) baekryoung14Character(division, name string) *enterworld.Character {
	for _, candidate := range rt.deps.CharactersForDivision(division) {
		if candidate != nil && strings.EqualFold(candidate.Name, name) {
			return candidate
		}
	}
	return nil
}

/*
================
baekryoung14PushOne

One quest-notification frame to one character, when the push door
is wired.
================
*/
func (rt *Runtime) baekryoung14PushOne(name, symbol string) {
	if rt.PushCharacterFrames == nil || name == "" {
		return
	}
	rt.PushCharacterFrames(name, []wire.Frame{questNotification(symbol)})
}

/*
================
baekryoung14Update

The escort clock. One pass per layer tick; elapsed time comes
from the runtime clock, never from counting ticks. The escort
raises on the first pass, warns and sweeps thieves by the minute
while it runs, and ends - paid in the caves, or failed - where
the file banner lays out.
================
*/
func (rt *Runtime) baekryoung14Update(event InstanceEvent) {
	layer := rt.baekryoung14LayerFor(event)
	rt.baekryoung14.mu.Lock()
	if layer.lease.ID == 0 {
		layer.lease = rt.baekryoung14.leases[event.World]
	}
	ended := layer.ended
	leader := layer.leader
	rt.baekryoung14.mu.Unlock()
	if ended || leader == "" {
		return
	}
	character := rt.baekryoung14Character(event.Division, leader)
	def, ok := rt.Defs.ByCodename(baekryoung14QuestCodename)
	if character == nil || !ok {
		return
	}
	if activeQuestIndex(character, def.RefID) < 0 {
		rt.baekryoung14RetireEscort(character)
		rt.baekryoung14EndLayer(event, layer)
		return
	}
	now := rt.baekryoung14Now()
	if layer.arrivedMs > 0 {
		rt.baekryoung14Ceremony(event, layer, character, now)
		return
	}
	if layer.raisedMs == 0 && !rt.baekryoung14Raise(event, layer, character, now) {
		return
	}
	if now >= layer.deadlineMs {
		rt.baekryoung14Fail(event, layer, character)
		return
	}
	rt.baekryoung14Warnings(layer, now)
	rt.baekryoung14Sweep(event, layer, character, now)
	if rt.baekryoung14AtExit(character) {
		layer.arrivedMs = now
		rt.baekryoung14Ceremony(event, layer, character, now)
	}
}

/*
================
baekryoung14Raise

Sinmu rises beside the traveller and the clock starts: the raise
and the record's clock word commit in the traveller's character
door, as the capture's own raise does. A follower already
standing (the traveller came back into the world) is adopted on
the record's standing clock instead. Answers whether the escort
stands.
================
*/
func (rt *Runtime) baekryoung14Raise(event InstanceEvent, layer *baekryoung14Layer, character *enterworld.Character, now int64) bool {
	def, ok := rt.Defs.ByCodename(baekryoung14QuestCodename)
	if !ok {
		return false
	}
	minutes := int64(baekryoung14EscortMinutes)
	if index := activeQuestIndex(character, def.RefID); index >= 0 && character.ActiveQuests[index].RemainingMinutes > 0 {
		minutes = int64(character.ActiveQuests[index].RemainingMinutes)
	}
	var frames []wire.Frame
	adopted := character.CapturedCOS != nil && character.CapturedCOS.Summoned
	if !adopted {
		if rt.RaiseCapturedFollower == nil {
			return false
		}
		changed := rt.deps.Update(character, "baekryoung14-raise", func() bool {
			frames = rt.RaiseCapturedFollower(character, baekryoung14CosCodename)
			if frames == nil {
				return false
			}
			index := activeQuestIndex(character, def.RefID)
			if index < 0 {
				return false
			}
			record := character.ActiveQuests[index]
			record.RemainingMinutes = uint8(minutes)
			record.Progress = packQuestMinutes(uint16(minutes))
			record.Flags |= 4
			character.ActiveQuests[index] = record
			record.Flags = 4
			frames = append(frames, wire.Frame{Opcode: OpQuestUpdate, Payload: EncodeQuestUpdateUpdate(record)})
			return true
		})
		if !changed || frames == nil {
			return false
		}
		frames = append(frames, questNotification(baekryoung14SymEscort))
		if rt.PushCharacterFrames != nil {
			rt.PushCharacterFrames(layer.leader, frames)
		}
	}
	layer.raisedMs = now
	layer.deadlineMs = now + minutes*baekryoung14MinuteMs
	layer.nextThief = now + baekryoung14ThiefPeriodMs
	layer.warnedTen = minutes <= 10
	layer.warnedFive = minutes <= 5
	return true
}

/*
================
baekryoung14Warnings

The clock's two spoken warnings, each once, at ten and at five
minutes left.
================
*/
func (rt *Runtime) baekryoung14Warnings(layer *baekryoung14Layer, now int64) {
	remaining := layer.deadlineMs - now
	if remaining <= 10*baekryoung14MinuteMs && !layer.warnedTen {
		layer.warnedTen = true
		rt.baekryoung14PushOne(layer.leader, baekryoung14SymTenMinutes)
	}
	if remaining <= 5*baekryoung14MinuteMs && !layer.warnedFive {
		layer.warnedFive = true
		rt.baekryoung14PushOne(layer.leader, baekryoung14SymFiveMinutes)
	}
}

/*
================
baekryoung14Sweep

The encounter's ambush: two Assassin thieves fall on the party
every minute while the escort runs, landing on the native ring
round the traveller.
================
*/
func (rt *Runtime) baekryoung14Sweep(event InstanceEvent, layer *baekryoung14Layer, character *enterworld.Character, now int64) {
	if now < layer.nextThief || rt.SpawnQuestMonster == nil || rt.CharacterPosition == nil {
		return
	}
	layer.nextThief = now + baekryoung14ThiefPeriodMs
	pose, ok := rt.CharacterPosition(character)
	if !ok {
		return
	}
	for i := 0; i < baekryoung14ThiefCount; i++ {
		rt.SpawnQuestMonster(character, simulation.QuestMonsterSpawn{
			Division:   event.Division,
			Population: layer.lease,
			Codename:   baekryoung14ThiefCodename,
			Position:   pose,
			RadiusMin:  baekryoung14ThiefRadiusMin,
			RadiusSpan: baekryoung14ThiefRadiusSpan,
			NowMs:      now,
		})
	}
}

/*
================
baekryoung14AtExit

Whether the traveller stands within the probe radius of one of
the four cave mouths (baekryoung14Exits).
================
*/
func (rt *Runtime) baekryoung14AtExit(character *enterworld.Character) bool {
	if rt.CharacterPosition == nil {
		return false
	}
	pose, ok := rt.CharacterPosition(character)
	if !ok {
		return false
	}
	for _, exit := range baekryoung14Exits {
		if exit.RegionID == pose.RegionID && simulation.WorldDistance2D(pose, exit) <= baekryoung14ExitRadius {
			return true
		}
	}
	return false
}

/*
================
baekryoung14Ceremony

The parting scene: Sinmu's four lines five seconds apart, then
the pay where he stands, the follower's dismissal, and the
return.
================
*/
func (rt *Runtime) baekryoung14Ceremony(event InstanceEvent, layer *baekryoung14Layer, character *enterworld.Character, now int64) {
	for layer.beat < len(baekryoung14CeremonyBeats) {
		beat := baekryoung14CeremonyBeats[layer.beat]
		if now < layer.arrivedMs+beat.AtMs {
			return
		}
		rt.baekryoung14PushOne(layer.leader, beat.Symbol)
		layer.beat++
	}
	if now < layer.arrivedMs+baekryoung14CeremonyPayMs {
		return
	}
	result, err := rt.CompleteTalkQuest(character, baekryoung14QuestCodename)
	if err != nil {
		return
	}
	if rt.PushCharacterFrames != nil && len(result.Frames) > 0 {
		rt.PushCharacterFrames(layer.leader, result.Frames)
	}
	rt.baekryoung14RetireEscort(character)
	rt.baekryoung14EndLayer(event, layer)
}

/*
================
baekryoung14RetireEscort

The follower's dismissal, its frames pushed to the traveller:
the pay's own tail, the failure's, and the close of a quest that
ended outside the world (a give-up) alike.
================
*/
func (rt *Runtime) baekryoung14RetireEscort(character *enterworld.Character) {
	if rt.DismissCapturedFollower == nil {
		return
	}
	frames := rt.DismissCapturedFollower(character)
	if len(frames) > 0 && rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(character.Name, frames)
	}
}

/*
================
baekryoung14Fail

The clock ran out: the step fails and step 13 reopens, the
traveller hears the failure line and is returned.
================
*/
func (rt *Runtime) baekryoung14Fail(event InstanceEvent, layer *baekryoung14Layer, character *enterworld.Character) {
	var frames []wire.Frame
	rt.deps.Update(character, "baekryoung14-fail", func() bool {
		frames = rt.failBaekryoung14Locked(character)
		return frames != nil
	})
	if frames != nil && rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(layer.leader, frames)
	}
	rt.baekryoung14EndLayer(event, layer)
}

/*
================
failBaekryoung14Locked

The native fail handling of the escort step, one transaction in
the character door (the caller holds it, or wraps with the door as
baekryoung14Fail does): the follower is dismissed, the step's
record goes without history, step 13's completion is forgotten -
so Baekryong offers it again - and the failure line closes. The
player's give-up reaches the same end through the spec's forgets
list (giveup.go); this body serves the programme's own endings
(the clock, and Sinmu's death through NoteCapturedFollowerDeath).
================
*/
func (rt *Runtime) failBaekryoung14Locked(c *enterworld.Character) []wire.Frame {
	def, ok := rt.Defs.ByCodename(baekryoung14QuestCodename)
	if !ok {
		return nil
	}
	index := activeQuestIndex(c, def.RefID)
	if index < 0 {
		return nil
	}
	var frames []wire.Frame
	if rt.DismissCapturedFollower != nil {
		frames = append(frames, rt.DismissCapturedFollower(c)...)
	}
	cleanup, err := rt.abandonActiveLocked(c, def, index)
	if err != nil {
		return frames
	}
	frames = append(frames, cleanup...)
	if def13, ok := rt.Defs.ByCodename(baekryoung13QuestCodename); ok {
		forgetQuests(c, []uint32{def13.RefID})
	}
	frames = append(frames,
		wire.Frame{Opcode: OpQuestUpdate, Payload: EncodeQuestUpdateAbandon(def.RefID)},
		questNotification(baekryoung14SymFailed))
	return frames
}

/*
================
baekryoung14EndLayer

Returns the resident to their anchor and closes the layer; the
close evacuates anyone the return missed, so nobody is stranded.
================
*/
func (rt *Runtime) baekryoung14EndLayer(event InstanceEvent, layer *baekryoung14Layer) {
	rt.baekryoung14.mu.Lock()
	if layer.ended {
		rt.baekryoung14.mu.Unlock()
		return
	}
	layer.ended = true
	lease := layer.lease
	if lease.ID == 0 {
		lease = rt.baekryoung14.leases[event.World]
	}
	leader := layer.leader
	rt.baekryoung14.mu.Unlock()
	if character := rt.baekryoung14Character(event.Division, leader); character != nil && rt.InstanceReturn != nil {
		rt.InstanceReturn(character)
	}
	rt.baekryoung14ForgetLayer(event.World)
	if rt.InstanceClose != nil && lease.ID != 0 {
		rt.InstanceClose(lease)
	}
}
