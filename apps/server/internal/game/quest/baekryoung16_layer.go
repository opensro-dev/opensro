/*
===========================================================================

baekryoung16_layer.go - The Truth 2: Moonshadow's escort to Sinmu

The instance programme of QNO_TQ_BAEKRYOUNG_16 (baekryoung.go),
walking the same shape as step 14's escort (baekryoung14_layer.go)
with its own cast. The quest is never offered: step 15's programme
starts it as the truth pays, and Moonshadow's talk in Jangan then
carries the passage row into the escort world
(INS_QNO_TQ_BAEKRYEONG_16_1, definition 23; its sister world,
definition 24, runs the same programme and is never entered
directly in the port). Inside, the programme raises Moonshadow
beside the traveller as the captured follower the tomb staging
bands as the one companion class, starts the thirty-minute clock
the mission word carries, and walks the native encounter's beats:

  - two Sarin Cheon (MOB_QT_TQ_SNAKEMAN) fall on the party every
    minute while the escort runs;
  - the clock warns at ten and at five minutes left (the lines
    the native event clock speaks) and fails the step at zero;
  - reaching the Hall of Blazing Fire's ground (the native probe
    point, region and radius below) opens the reunion: the port
    banners the spoken beats five seconds apart, latches the
    arrival on the quest record, dismisses the follower - she is
    home - and returns the traveller;
  - her thanks in Jangan then pays the five Instant Recovery
    Potions her popup advertises, where the completion row's
    latch gate stands (baekryoung16TalkReady);
  - losing Moonshadow - her death, the clock, or the player's
    own give-up (the spec's forgets list) - fails the step and
    reopens The Truth 1, which the traveller starts again at
    Baekryong, as the failure line itself directs.

The native raise follows an entry service some moments after the
world opens; the port raises on entry and speaks the escort line
at once. The native speeches after arrival are the escort actor's
own and the actors'; the port banners them to the traveller, the
presentation the chain's other scenes use. Owner death mid-escort
reads as the capture family's release - the follower is a
runtime-only companion, gone at relog - and re-entering the world
raises her again on the record's standing clock.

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
	// baekryoung16Definition is INS_QNO_TQ_BAEKRYEONG_16_1 in the
	// shipped gameworld table, and baekryoung16SecondDefinition
	// its _16_2 sister: layer limit 100, player limit 1.
	baekryoung16Definition       = instance.DefinitionID(23)
	baekryoung16SecondDefinition = instance.DefinitionID(24)

	// baekryoung16TravelPrefix marks the dialogue token of
	// Moonshadow's passage row (AdvanceNpcQuest routes it).
	baekryoung16TravelPrefix = "baekryoung16:"

	// The escort the initializer resolves by name, and the Sarin
	// Cheon the encounter's sweep spawns in pairs.
	baekryoung16CosCodename   = "NPC_CH_QT_MOONSHADOW_COS"
	baekryoung16ThiefCodename = "MOB_QT_TQ_SNAKEMAN"
	baekryoung16ThiefCount    = 2

	// The mission's clock word: thirty minutes, warned at ten
	// and five left, counted here in milliseconds.
	baekryoung16EscortMinutes   = 30
	baekryoung16MinuteMs        = 60_000
	baekryoung16ThiefPeriodMs   = 60_000 // the sweep's own minute
	baekryoung16ThiefRadiusMin  = 90     // the sweep's landing ring
	baekryoung16ThiefRadiusSpan = 10

	// The hall counts as reached within the native probe radius
	// of its point.
	baekryoung16ExitRadius = 500

	// The layer deadline the invitation carries: the escort's
	// thirty minutes with room to enter, arrive and be returned.
	baekryoung16LayerLifetimeMs = 2_700_000
)

// baekryoung16Exit is the native probe point of the arrival test:
// the Hall of Blazing Fire's ground in the tomb's own region frame.
var baekryoung16Exit = simulation.Spawn{RegionID: 0x8003, X: 141, Z: -2584}

// The reunion's beats after arrival, in milliseconds: the spoken
// lines five seconds apart, the latch five after the last.
var baekryoung16ReunionBeats = []struct {
	AtMs   int64
	Symbol string
}{
	{0, "SN_TALK_QNO_TQ_BAEKRYEONG_16_10"},      // "Moonshadow... how are you here..."
	{5_000, "SN_TALK_QNO_TQ_BAEKRYEONG_16_11"},  // "Sinmu... you were alive."
	{10_000, "SN_TALK_QNO_TQ_BAEKRYEONG_16_12"}, // "I have no face to show you."
	{15_000, "SN_TALK_QNO_TQ_BAEKRYEONG_16_13"}, // "I cannot leave until I hear your answer."
	{20_000, "SN_TALK_QNO_TQ_BAEKRYEONG_16_14"}, // "It was... all because of you."
	{25_000, "SN_TALK_QNO_TQ_BAEKRYEONG_16_15"}, // "Then the one who brought blood each month..."
	{30_000, "SN_TALK_QNO_TQ_BAEKRYEONG_16_16"}, // "It was I."
	{35_000, "SN_TALK_QNO_TQ_BAEKRYEONG_16_17"}, // "I see... sad, but glad to know the truth."
}

const baekryoung16ReunionLatchMs = 40_000 // the latch lands after the last line

const baekryoung16SymBusy = baekryoung16SymNotAchieved // no way in now: her confused line

/*
================
baekryoung16Layer

One open escort layer, keyed by its world. The resident is the
name currently inside (one, by the definition's limit); the lease
arrives with the invitation outcome, so the close reads it lazily.
The escort's clock is absolute on the runtime clock: raisedMs
opens it, deadlineMs ends it, and arrivedMs (zero while the
escort runs) opens the reunion, whose beats count from it.
================
*/
type baekryoung16Layer struct {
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
baekryoung16Programme

The programme's runtime state: one layer per open world, the
leases the invitations returned, and which leader already holds a
layer. Process-local, like the leases themselves.
================
*/
type baekryoung16Programme struct {
	mu         sync.Mutex
	layers     map[instance.ID]*baekryoung16Layer
	leases     map[instance.ID]instance.Lease
	leaderOpen map[string]instance.ID
}

/*
================
baekryoung16Now

The programme clock: milliseconds on the runtime clock, zero when
unwired (detached tests then see no elapsed time and nothing fires).
================
*/
func (rt *Runtime) baekryoung16Now() int64 {
	if rt.NowMs == nil {
		return 0
	}
	return rt.NowMs()
}

/*
================
RegisterBaekryoung16Programme

Subscribes the escort programme to both of its instance
definitions' lifecycles. Party-change and invitation-answer go
unregistered: the world takes one resident, who enters with the
invitation itself.
================
*/
func (rt *Runtime) RegisterBaekryoung16Programme() {
	handler := InstanceHandler{
		Setup:     rt.baekryoung16Setup,
		Enter:     rt.baekryoung16Enter,
		Leave:     rt.baekryoung16Leave,
		Update:    rt.baekryoung16Update,
		Activated: rt.baekryoung16Activated,
	}
	rt.RegisterInstanceHandler(baekryoung16Definition, handler)
	rt.RegisterInstanceHandler(baekryoung16SecondDefinition, handler)
}

/*
================
baekryoung16Arrived

Whether the traveller's active quest carries the arrival latch:
the progress word the reunion writes (Progress 1). Moonshadow's
completion talk reads it, where the native objective state gates
the same talk.
================
*/
func (rt *Runtime) baekryoung16Arrived(c *enterworld.Character, def *Definition) bool {
	index := activeQuestIndex(c, def.RefID)
	if index < 0 {
		return false
	}
	return c.ActiveQuests[index].Progress > 0
}

/*
================
baekryoung16TalkReady

Whether a completion talk row may open: every quest but this one
is ready as soon as its own objective rule says so; Moonshadow's
thanks additionally waits for the arrival latch. The talk-row
pass asks this of every definition, so any other codename answers
ready at once.
================
*/
func (rt *Runtime) baekryoung16TalkReady(c *enterworld.Character, def *Definition) bool {
	if def.Codename != baekryoung16QuestCodename {
		return true
	}
	return rt.baekryoung16Arrived(c, def)
}

/*
================
baekryoung16TravelOption

Moonshadow's passage row, offered while the escort runs and no
layer stands open for this traveller. It takes the doing row's
place; choosing and confirming it runs the invitation in
advanceBaekryoung16Travel.
================
*/
func (rt *Runtime) baekryoung16TravelOption(c *enterworld.Character, def *Definition, npc string) (NpcOption, bool) {
	if def.Codename != baekryoung16QuestCodename || npc != baekryoungNpcMoonshadow {
		return NpcOption{}, false
	}
	if activeQuestIndex(c, def.RefID) < 0 || rt.baekryoung16.leaderHasLayer(c.Name) {
		return NpcOption{}, false
	}
	return NpcOption{
		Codename:     baekryoung16TravelPrefix + def.Codename,
		TitleSymbol:  def.TitleSymbol,
		PromptSymbol: baekryoung16SymEscort,
		Complete:     true,
	}, true
}

/*
================
advanceBaekryoung16Travel

The confirmed passage row: a layer already open for this
traveller, or one that would not open, answers her confused line;
a good invitation moves the traveller in alone.
================
*/
func (rt *Runtime) advanceBaekryoung16Travel(c *enterworld.Character, npc string) (OpResult, error) {
	def, ok := rt.Defs.ByCodename(baekryoung16QuestCodename)
	if !ok || npc != baekryoungNpcMoonshadow {
		return OpResult{}, fmt.Errorf("quest %s wrong travel NPC", baekryoung16QuestCodename)
	}
	if activeQuestIndex(c, def.RefID) < 0 {
		return OpResult{}, fmt.Errorf("quest %s is not active", baekryoung16QuestCodename)
	}
	if rt.InstanceInvite == nil {
		return OpResult{}, fmt.Errorf("instance owner unavailable")
	}
	if rt.baekryoung16.leaderHasLayer(c.Name) {
		return OpResult{}, &dialogueRefusal{fmt.Errorf("a layer is already open"), baekryoung16SymBusy}
	}
	outcome := rt.InstanceInvite(c, InstanceInviteCall{
		Definition: baekryoung16Definition,
		Entry:      baekryoung15EntrySpawn,
		DeadlineMs: rt.baekryoung16Now() + baekryoung16LayerLifetimeMs,
		Solo:       true,
	})
	if !outcome.Opened || !outcome.LeaderIn {
		return OpResult{}, &dialogueRefusal{fmt.Errorf("the layer would not open"), baekryoung16SymBusy}
	}
	rt.baekryoung16.rememberLease(outcome.Lease, c.Name)
	return OpResult{}, nil
}

/*
================
leaderHasLayer

Whether this traveller already holds an open layer, on either
world of the escort.
================
*/
func (p *baekryoung16Programme) leaderHasLayer(name string) bool {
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
func (p *baekryoung16Programme) rememberLease(lease instance.Lease, leader string) {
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
baekryoung16LayerFor

The layer state for one world, created on first sight (setup, or
an enter that raced it).
================
*/
func (rt *Runtime) baekryoung16LayerFor(event InstanceEvent) *baekryoung16Layer {
	p := &rt.baekryoung16
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.layers == nil {
		p.layers = make(map[instance.ID]*baekryoung16Layer)
	}
	layer := p.layers[event.World]
	if layer == nil {
		layer = &baekryoung16Layer{
			division:  event.Division,
			residents: make(map[string]bool),
		}
		p.layers[event.World] = layer
	}
	return layer
}

/*
================
baekryoung16ForgetLayer

Drops a finished layer and everything that pointed at it.
================
*/
func (rt *Runtime) baekryoung16ForgetLayer(world instance.ID) {
	p := &rt.baekryoung16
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
baekryoung16Setup

A layer opened.
================
*/
func (rt *Runtime) baekryoung16Setup(event InstanceEvent) {
	rt.baekryoung16LayerFor(event)
}

/*
================
baekryoung16Enter

A resident arrived: the first (and, by the definition's limit,
only) one through the door is the traveller who opened the gate.
================
*/
func (rt *Runtime) baekryoung16Enter(event InstanceEvent) {
	layer := rt.baekryoung16LayerFor(event)
	rt.baekryoung16.mu.Lock()
	layer.residents[event.Name] = true
	if layer.leader == "" {
		layer.leader = event.Name
	}
	rt.baekryoung16.mu.Unlock()
}

/*
================
baekryoung16Leave

A resident returned. When the world empties before its end, the
room closes behind them instead of idling to its deadline; the
escort itself is the owner's companion and walks out with them,
so re-entering takes the escort up again.
================
*/
func (rt *Runtime) baekryoung16Leave(event InstanceEvent) {
	rt.baekryoung16.mu.Lock()
	layer := rt.baekryoung16.layers[event.World]
	rt.baekryoung16.mu.Unlock()
	if layer == nil {
		return
	}
	rt.baekryoung16.mu.Lock()
	delete(layer.residents, event.Name)
	empty := len(layer.residents) == 0
	ended := layer.ended
	lease := layer.lease
	if lease.ID == 0 {
		lease = rt.baekryoung16.leases[event.World]
	}
	rt.baekryoung16.mu.Unlock()
	if !empty || ended {
		return
	}
	rt.baekryoung16ForgetLayer(event.World)
	if rt.InstanceClose != nil && lease.ID != 0 {
		rt.InstanceClose(lease)
	}
}

/*
================
baekryoung16Activated

The post-entry checkpoint: a resident who is not walking the
escort does not belong in its world - they hear the
instance-condition line and are returned (the native tail loop).
================
*/
func (rt *Runtime) baekryoung16Activated(event InstanceEvent) {
	character := rt.baekryoung16Character(event.Division, event.Name)
	if character == nil {
		return
	}
	def, ok := rt.Defs.ByCodename(baekryoung16QuestCodename)
	if !ok {
		return
	}
	if activeQuestIndex(character, def.RefID) >= 0 {
		return
	}
	rt.baekryoung16PushOne(event.Name, baekryoung10SymCondition)
	if rt.InstanceReturn != nil {
		rt.InstanceReturn(character)
	}
}

/*
================
baekryoung16Character

One division character by name, from the character source.
================
*/
func (rt *Runtime) baekryoung16Character(division, name string) *enterworld.Character {
	for _, candidate := range rt.deps.CharactersForDivision(division) {
		if candidate != nil && strings.EqualFold(candidate.Name, name) {
			return candidate
		}
	}
	return nil
}

/*
================
baekryoung16PushOne

One quest-notification frame to one character, when the push door
is wired.
================
*/
func (rt *Runtime) baekryoung16PushOne(name, symbol string) {
	if rt.PushCharacterFrames == nil || name == "" {
		return
	}
	rt.PushCharacterFrames(name, []wire.Frame{questNotification(symbol)})
}

/*
================
baekryoung16Update

The escort clock. One pass per layer tick; elapsed time comes
from the runtime clock, never from counting ticks. The escort
raises on the first pass, warns and sweeps Sarin Cheon by the
minute while it runs, and ends - latched in the hall, or failed -
where the file banner lays out.
================
*/
func (rt *Runtime) baekryoung16Update(event InstanceEvent) {
	layer := rt.baekryoung16LayerFor(event)
	rt.baekryoung16.mu.Lock()
	if layer.lease.ID == 0 {
		layer.lease = rt.baekryoung16.leases[event.World]
	}
	ended := layer.ended
	leader := layer.leader
	rt.baekryoung16.mu.Unlock()
	if ended || leader == "" {
		return
	}
	character := rt.baekryoung16Character(event.Division, leader)
	def, ok := rt.Defs.ByCodename(baekryoung16QuestCodename)
	if character == nil || !ok {
		return
	}
	if activeQuestIndex(character, def.RefID) < 0 {
		rt.baekryoung16RetireEscort(character)
		rt.baekryoung16EndLayer(event, layer)
		return
	}
	now := rt.baekryoung16Now()
	if layer.arrivedMs > 0 {
		rt.baekryoung16Reunion(event, layer, character, now)
		return
	}
	if layer.raisedMs == 0 && !rt.baekryoung16Raise(event, layer, character, now) {
		return
	}
	if now >= layer.deadlineMs {
		rt.baekryoung16Fail(event, layer, character)
		return
	}
	rt.baekryoung16Warnings(layer, now)
	rt.baekryoung16Sweep(event, layer, character, now)
	if rt.baekryoung16AtExit(character) {
		layer.arrivedMs = now
		rt.baekryoung16Reunion(event, layer, character, now)
	}
}

/*
================
baekryoung16Raise

Moonshadow rises beside the traveller and the clock starts: the
raise and the record's clock word commit in the traveller's
character door, as the capture's own raise does. A follower
already standing (the traveller came back into the world) is
adopted on the record's standing clock instead. Answers whether
the escort stands.
================
*/
func (rt *Runtime) baekryoung16Raise(event InstanceEvent, layer *baekryoung16Layer, character *enterworld.Character, now int64) bool {
	def, ok := rt.Defs.ByCodename(baekryoung16QuestCodename)
	if !ok {
		return false
	}
	minutes := int64(baekryoung16EscortMinutes)
	if index := activeQuestIndex(character, def.RefID); index >= 0 && character.ActiveQuests[index].RemainingMinutes > 0 {
		minutes = int64(character.ActiveQuests[index].RemainingMinutes)
	}
	var frames []wire.Frame
	adopted := character.CapturedCOS != nil && character.CapturedCOS.Summoned
	if !adopted {
		if rt.RaiseCapturedFollower == nil {
			return false
		}
		changed := rt.deps.Update(character, "baekryoung16-raise", func() bool {
			frames = rt.RaiseCapturedFollower(character, baekryoung16CosCodename)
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
		frames = append(frames, questNotification(baekryoung16SymGuide), questNotification(baekryoung16SymEscort))
		if rt.PushCharacterFrames != nil {
			rt.PushCharacterFrames(layer.leader, frames)
		}
	}
	layer.raisedMs = now
	layer.deadlineMs = now + minutes*baekryoung16MinuteMs
	layer.nextThief = now + baekryoung16ThiefPeriodMs
	layer.warnedTen = minutes <= 10
	layer.warnedFive = minutes <= 5
	return true
}

/*
================
baekryoung16Warnings

The clock's two spoken warnings, each once, at ten and at five
minutes left.
================
*/
func (rt *Runtime) baekryoung16Warnings(layer *baekryoung16Layer, now int64) {
	remaining := layer.deadlineMs - now
	if remaining <= 10*baekryoung16MinuteMs && !layer.warnedTen {
		layer.warnedTen = true
		rt.baekryoung16PushOne(layer.leader, baekryoung16SymTenMinutes)
	}
	if remaining <= 5*baekryoung16MinuteMs && !layer.warnedFive {
		layer.warnedFive = true
		rt.baekryoung16PushOne(layer.leader, baekryoung16SymFiveMinutes)
	}
}

/*
================
baekryoung16Sweep

The encounter's ambush: two Sarin Cheon fall on the party every
minute while the escort runs, landing on the native ring round
the traveller.
================
*/
func (rt *Runtime) baekryoung16Sweep(event InstanceEvent, layer *baekryoung16Layer, character *enterworld.Character, now int64) {
	if now < layer.nextThief || rt.SpawnQuestMonster == nil || rt.CharacterPosition == nil {
		return
	}
	layer.nextThief = now + baekryoung16ThiefPeriodMs
	pose, ok := rt.CharacterPosition(character)
	if !ok {
		return
	}
	for i := 0; i < baekryoung16ThiefCount; i++ {
		rt.SpawnQuestMonster(character, simulation.QuestMonsterSpawn{
			Division:   event.Division,
			Population: layer.lease,
			Codename:   baekryoung16ThiefCodename,
			Position:   pose,
			RadiusMin:  baekryoung16ThiefRadiusMin,
			RadiusSpan: baekryoung16ThiefRadiusSpan,
			NowMs:      now,
		})
	}
}

/*
================
baekryoung16AtExit

Whether the traveller stands within the probe radius of the
Hall of Blazing Fire's ground (baekryoung16Exit).
================
*/
func (rt *Runtime) baekryoung16AtExit(character *enterworld.Character) bool {
	if rt.CharacterPosition == nil {
		return false
	}
	pose, ok := rt.CharacterPosition(character)
	if !ok {
		return false
	}
	return pose.RegionID == baekryoung16Exit.RegionID &&
		simulation.WorldDistance2D(pose, baekryoung16Exit) <= baekryoung16ExitRadius
}

/*
================
baekryoung16Reunion

The reunion scene: the spoken lines five seconds apart, then
the arrival latch lands on the record, Moonshadow is dismissed
where she stands, and the traveller is returned - her thanks in
Jangan pays the potions.
================
*/
func (rt *Runtime) baekryoung16Reunion(event InstanceEvent, layer *baekryoung16Layer, character *enterworld.Character, now int64) {
	for layer.beat < len(baekryoung16ReunionBeats) {
		beat := baekryoung16ReunionBeats[layer.beat]
		if now < layer.arrivedMs+beat.AtMs {
			return
		}
		rt.baekryoung16PushOne(layer.leader, beat.Symbol)
		layer.beat++
	}
	if now < layer.arrivedMs+baekryoung16ReunionLatchMs {
		return
	}
	def, ok := rt.Defs.ByCodename(baekryoung16QuestCodename)
	if !ok {
		return
	}
	rt.deps.Update(character, "baekryoung16-arrival", func() bool {
		index := activeQuestIndex(character, def.RefID)
		if index < 0 {
			return false
		}
		character.ActiveQuests[index].Progress = 1
		return true
	})
	rt.baekryoung16RetireEscort(character)
	rt.baekryoung16EndLayer(event, layer)
}

/*
================
baekryoung16RetireEscort

The follower's dismissal, its frames pushed to the traveller:
the reunion's tail, the failure's, and the close of a quest that
ended outside the world (a give-up) alike.
================
*/
func (rt *Runtime) baekryoung16RetireEscort(character *enterworld.Character) {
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
baekryoung16Fail

The clock ran out: the step fails and The Truth 1 reopens, the
traveller hears the failure line and is returned.
================
*/
func (rt *Runtime) baekryoung16Fail(event InstanceEvent, layer *baekryoung16Layer, character *enterworld.Character) {
	var frames []wire.Frame
	rt.deps.Update(character, "baekryoung16-fail", func() bool {
		frames = rt.failBaekryoung16Locked(character)
		return frames != nil
	})
	if frames != nil && rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(layer.leader, frames)
	}
	rt.baekryoung16EndLayer(event, layer)
}

/*
================
failBaekryoung16Locked

The native fail handling of the escort step, one transaction in
the character door (the caller holds it, or wraps with the door
as baekryoung16Fail does): the follower is dismissed, the step's
record goes without history, The Truth 1's completion is
forgotten - so Baekryong offers it again - and the failure line
closes. The player's give-up reaches the same end through the
spec's forgets list (giveup.go); this body serves the programme's
own endings (the clock, and Moonshadow's death through
NoteCapturedFollowerDeath).
================
*/
func (rt *Runtime) failBaekryoung16Locked(c *enterworld.Character) []wire.Frame {
	def, ok := rt.Defs.ByCodename(baekryoung16QuestCodename)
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
	if def15, ok := rt.Defs.ByCodename(baekryoung15QuestCodename); ok {
		forgetQuests(c, []uint32{def15.RefID})
	}
	frames = append(frames,
		wire.Frame{Opcode: OpQuestUpdate, Payload: EncodeQuestUpdateAbandon(def.RefID)},
		questNotification(baekryoung16SymFailed))
	return frames
}

/*
================
baekryoung16EndLayer

Returns the resident to their anchor and closes the layer; the
close evacuates anyone the return missed, so nobody is stranded.
================
*/
func (rt *Runtime) baekryoung16EndLayer(event InstanceEvent, layer *baekryoung16Layer) {
	rt.baekryoung16.mu.Lock()
	if layer.ended {
		rt.baekryoung16.mu.Unlock()
		return
	}
	layer.ended = true
	lease := layer.lease
	if lease.ID == 0 {
		lease = rt.baekryoung16.leases[event.World]
	}
	leader := layer.leader
	rt.baekryoung16.mu.Unlock()
	if character := rt.baekryoung16Character(event.Division, leader); character != nil && rt.InstanceReturn != nil {
		rt.InstanceReturn(character)
	}
	rt.baekryoung16ForgetLayer(event.World)
	if rt.InstanceClose != nil && lease.ID != 0 {
		rt.InstanceClose(lease)
	}
}
