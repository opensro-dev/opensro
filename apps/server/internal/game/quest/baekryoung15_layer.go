/*
===========================================================================

baekryoung15_layer.go - The Truth 1: the confrontation scene

The instance programme of QNO_TQ_BAEKRYOUNG_15 (baekryoung.go).
Baekryong's talk carries the follow-me row while the apology runs
- his doing line names the gift inside the building - and the
invitation lane opens the Hall of Blazing Fire (instance
definition 22, one resident) and sets the traveller down before
Sinmu, where Baekryong and Moonshadow are already waiting in the
native scene.

Inside, the programme owns one clock, on the native encounter
update's own state machine: the scene opens the moment the world
does, holds for its 202 s while the confrontation plays (the
port banners its spoken beats at the open, the presentation the
chain's other scenes use), and then pays the step in the world
and accepts step 16 on the same resident, as the native Step 2
does. The traveller is returned, and Baekryong's own talk keeps
the claim (his state-2 row) for a pay the world somehow missed.
Leaving before the scene ends keeps nothing: the latch below is
simply never written, and a fresh world starts the scene again,
as its world variables do.

The achieved latch rides the active quest's own progress word
(ActiveQuestRecord.Progress, set to 1 as the scene pays): the
completion talk at Baekryong reads it exactly where the native
state gates that talk, and an abandoned quest takes the latch
with it. No store schema step is owed.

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
	// baekryoung15Definition is INS_QNO_TQ_BAEKRYEONG_15 in the
	// shipped gameworld table: layer limit 100, player limit 1.
	baekryoung15Definition = instance.DefinitionID(22)

	// baekryoung15TravelPrefix marks the dialogue token of
	// Baekryong's follow-me row (AdvanceNpcQuest routes it).
	baekryoung15TravelPrefix = "baekryoung15:"

	// The scene's hold, read off the native encounter update:
	// its Step 1 flips at an elapsed 0x31510 = 202,000 ms.
	baekryoung15SceneMs = 202_000

	// The layer deadline the invitation carries: the scene with
	// room to enter and be returned, authored here as no native
	// lifetime word survives for this class.
	baekryoung15LayerLifetimeMs = 600_000
)

// baekryoung15EntrySpawn is where the invited traveller lands:
// the flame master's own ground, the pose the chain's hall
// programmes authored from his shipped nest - the same floor.
var baekryoung15EntrySpawn = simulation.Spawn{RegionID: 32771, X: -1215, Y: -51, Z: -950, Angle: 0}

// The confrontation's spoken beats, in story order
// (SN_TALK_QNO_TQ_BAEKRYEONG_15_*): Baekryong draws, the player
// stops him, Moonshadow is named and speaks.
var baekryoung15SceneLines = []string{
	"SN_TALK_QNO_TQ_BAEKRYEONG_15_04", // Baekryong turns on the traveller
	"SN_TALK_QNO_TQ_BAEKRYEONG_15_05", // "Stop!"
	"SN_TALK_QNO_TQ_BAEKRYEONG_15_06", // "Moo... Moonshadow..."
	"SN_TALK_QNO_TQ_BAEKRYEONG_15_07", // the traveller mediates
	"SN_TALK_QNO_TQ_BAEKRYEONG_15_08", // Moonshadow names the attempt on their lives
}

const (
	baekryoung15SymTravelTitle = "SN_TALK_QNO_TQ_BAEKRYEONG_15_03" // "Follow Lee Baekryong."
	baekryoung15SymTravelAsk   = "SN_TALK_QNO_TQ_BAEKRYEONG_15_36" // "The gift is inside that building. Follow me."
	baekryoung15SymBusy        = baekryoung15SymAccept             // no way in now: the come-back line
)

/*
================
baekryoung15Layer

One open hall layer, keyed by its world. The resident is the name
currently inside (one, by the definition's limit); the lease
arrives with the invitation outcome, so the close reads it lazily.
Times are absolute on the runtime clock.
================
*/
type baekryoung15Layer struct {
	division  string
	leader    string
	residents map[string]bool
	lease     instance.Lease
	openedMs  int64
	sceneOpen bool
	done      bool
	ended     bool
}

/*
================
baekryoung15Programme

The programme's runtime state: one layer per open world, the
leases the invitations returned, and which leader already holds a
layer. Process-local, like the leases themselves.
================
*/
type baekryoung15Programme struct {
	mu         sync.Mutex
	layers     map[instance.ID]*baekryoung15Layer
	leases     map[instance.ID]instance.Lease
	leaderOpen map[string]instance.ID
}

/*
================
baekryoung15Now

The programme clock: milliseconds on the runtime clock, zero when
unwired (detached tests then see no elapsed time and nothing fires).
================
*/
func (rt *Runtime) baekryoung15Now() int64 {
	if rt.NowMs == nil {
		return 0
	}
	return rt.NowMs()
}

/*
================
RegisterBaekryoung15Programme

Subscribes The Truth 1 programme to its instance definition's
lifecycle. Party-change and invitation-answer go unregistered:
the hall takes one resident, who enters with the invitation itself.
================
*/
func (rt *Runtime) RegisterBaekryoung15Programme() {
	rt.RegisterInstanceHandler(baekryoung15Definition, InstanceHandler{
		Setup:     rt.baekryoung15Setup,
		Enter:     rt.baekryoung15Enter,
		Leave:     rt.baekryoung15Leave,
		Update:    rt.baekryoung15Update,
		Activated: rt.baekryoung15Activated,
	})
}

/*
================
baekryoung15SceneSeen

Whether the traveller's active quest carries the scene's latch:
the progress word the scene's end writes (Progress 1). The
completion talk and the travel row both read it, where the
native state gates the same two talks.
================
*/
func (rt *Runtime) baekryoung15SceneSeen(c *enterworld.Character, def *Definition) bool {
	index := activeQuestIndex(c, def.RefID)
	if index < 0 {
		return false
	}
	return c.ActiveQuests[index].Progress > 0
}

/*
================
baekryoung15TalkReady

Whether a completion talk row may open: every quest but this one
is ready as soon as its own objective rule says so; The Truth 1's
claim additionally waits for the scene's latch. The talk-row pass
asks this of every definition, so any other codename answers
ready at once.
================
*/
func (rt *Runtime) baekryoung15TalkReady(c *enterworld.Character, def *Definition) bool {
	if def.Codename != baekryoung15QuestCodename {
		return true
	}
	return rt.baekryoung15SceneSeen(c, def)
}

/*
================
baekryoung15TravelOption

Baekryong's follow-me row, offered while the apology runs with
the scene unseen. It takes the plain doing row's place; choosing
and confirming it runs the invitation in advanceBaekryoung15Travel.
================
*/
func (rt *Runtime) baekryoung15TravelOption(c *enterworld.Character, def *Definition, npc string) (NpcOption, bool) {
	if def.Codename != baekryoung15QuestCodename || npc != baekryoung10NpcCodename {
		return NpcOption{}, false
	}
	if activeQuestIndex(c, def.RefID) < 0 || rt.baekryoung15SceneSeen(c, def) {
		return NpcOption{}, false
	}
	return NpcOption{
		Codename:     baekryoung15TravelPrefix + def.Codename,
		TitleSymbol:  baekryoung15SymTravelTitle,
		PromptSymbol: baekryoung15SymTravelAsk,
		Complete:     true,
	}, true
}

/*
================
advanceBaekryoung15Travel

The confirmed follow-me row: a layer already open for this
traveller, or one that would not open, answers the accept line; a
good invitation moves the traveller in alone.
================
*/
func (rt *Runtime) advanceBaekryoung15Travel(c *enterworld.Character, npc string) (OpResult, error) {
	def, ok := rt.Defs.ByCodename(baekryoung15QuestCodename)
	if !ok || npc != baekryoung10NpcCodename {
		return OpResult{}, fmt.Errorf("quest %s wrong travel NPC", baekryoung15QuestCodename)
	}
	if activeQuestIndex(c, def.RefID) < 0 {
		return OpResult{}, fmt.Errorf("quest %s is not active", baekryoung15QuestCodename)
	}
	if rt.InstanceInvite == nil {
		return OpResult{}, fmt.Errorf("instance owner unavailable")
	}
	if rt.baekryoung15.leaderHasLayer(c.Name) {
		return OpResult{}, &dialogueRefusal{fmt.Errorf("a layer is already open"), baekryoung15SymBusy}
	}
	outcome := rt.InstanceInvite(c, InstanceInviteCall{
		Definition: baekryoung15Definition,
		Entry:      baekryoung15EntrySpawn,
		DeadlineMs: rt.baekryoung15Now() + baekryoung15LayerLifetimeMs,
		Solo:       true,
	})
	if !outcome.Opened || !outcome.LeaderIn {
		return OpResult{}, &dialogueRefusal{fmt.Errorf("the layer would not open"), baekryoung15SymBusy}
	}
	rt.baekryoung15.rememberLease(outcome.Lease, c.Name)
	return OpResult{}, nil
}

/*
================
leaderHasLayer

Whether this traveller already holds an open layer.
================
*/
func (p *baekryoung15Programme) leaderHasLayer(name string) bool {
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
func (p *baekryoung15Programme) rememberLease(lease instance.Lease, leader string) {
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
baekryoung15LayerFor

The layer state for one world, created on first sight (setup, or
an enter that raced it).
================
*/
func (rt *Runtime) baekryoung15LayerFor(event InstanceEvent) *baekryoung15Layer {
	p := &rt.baekryoung15
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.layers == nil {
		p.layers = make(map[instance.ID]*baekryoung15Layer)
	}
	layer := p.layers[event.World]
	if layer == nil {
		layer = &baekryoung15Layer{
			division:  event.Division,
			residents: make(map[string]bool),
			openedMs:  rt.baekryoung15Now(),
		}
		p.layers[event.World] = layer
	}
	return layer
}

/*
================
baekryoung15ForgetLayer

Drops a finished layer and everything that pointed at it.
================
*/
func (rt *Runtime) baekryoung15ForgetLayer(world instance.ID) {
	p := &rt.baekryoung15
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
baekryoung15Setup

A layer opened: start its scene clock.
================
*/
func (rt *Runtime) baekryoung15Setup(event InstanceEvent) {
	rt.baekryoung15LayerFor(event)
}

/*
================
baekryoung15Enter

A resident arrived: the first (and, by the definition's limit,
only) one through the door is the traveller who opened the gate.
================
*/
func (rt *Runtime) baekryoung15Enter(event InstanceEvent) {
	layer := rt.baekryoung15LayerFor(event)
	rt.baekryoung15.mu.Lock()
	layer.residents[event.Name] = true
	if layer.leader == "" {
		layer.leader = event.Name
	}
	rt.baekryoung15.mu.Unlock()
}

/*
================
baekryoung15Leave

A resident returned. When the hall empties before its end, the
room closes behind them instead of idling to its deadline.
================
*/
func (rt *Runtime) baekryoung15Leave(event InstanceEvent) {
	rt.baekryoung15.mu.Lock()
	layer := rt.baekryoung15.layers[event.World]
	rt.baekryoung15.mu.Unlock()
	if layer == nil {
		return
	}
	rt.baekryoung15.mu.Lock()
	delete(layer.residents, event.Name)
	empty := len(layer.residents) == 0
	ended := layer.ended
	lease := layer.lease
	if lease.ID == 0 {
		lease = rt.baekryoung15.leases[event.World]
	}
	rt.baekryoung15.mu.Unlock()
	if !empty || ended {
		return
	}
	rt.baekryoung15ForgetLayer(event.World)
	if rt.InstanceClose != nil && lease.ID != 0 {
		rt.InstanceClose(lease)
	}
}

/*
================
baekryoung15Activated

The post-entry checkpoint: a resident who is neither doing nor
has finished this quest does not belong in the hall - they hear
the instance-condition line and are returned (the native tail loop).
================
*/
func (rt *Runtime) baekryoung15Activated(event InstanceEvent) {
	character := rt.baekryoung15Character(event.Division, event.Name)
	if character == nil {
		return
	}
	def, ok := rt.Defs.ByCodename(baekryoung15QuestCodename)
	if !ok {
		return
	}
	if activeQuestIndex(character, def.RefID) >= 0 || questCompleted(character, def.RefID) {
		return
	}
	rt.baekryoung15PushOne(event.Name, baekryoung10SymCondition)
	if rt.InstanceReturn != nil {
		rt.InstanceReturn(character)
	}
}

/*
================
baekryoung15Character

One division character by name, from the character source.
================
*/
func (rt *Runtime) baekryoung15Character(division, name string) *enterworld.Character {
	for _, candidate := range rt.deps.CharactersForDivision(division) {
		if candidate != nil && strings.EqualFold(candidate.Name, name) {
			return candidate
		}
	}
	return nil
}

/*
================
baekryoung15PushOne

One quest-notification frame to one character, when the push door
is wired.
================
*/
func (rt *Runtime) baekryoung15PushOne(name, symbol string) {
	if rt.PushCharacterFrames == nil || name == "" {
		return
	}
	rt.PushCharacterFrames(name, []wire.Frame{questNotification(symbol)})
}

/*
================
baekryoung15Update

The scene clock. One pass per layer tick; elapsed time comes from
the runtime clock, never from counting ticks. The scene opens on
the first pass (the confrontation speaks), and at 202 s the latch
lands, the step pays in the world, step 16 begins on the same
resident, and the traveller is returned.
================
*/
func (rt *Runtime) baekryoung15Update(event InstanceEvent) {
	layer := rt.baekryoung15LayerFor(event)
	rt.baekryoung15.mu.Lock()
	if layer.lease.ID == 0 {
		layer.lease = rt.baekryoung15.leases[event.World]
	}
	finished := layer.ended || layer.done
	leader := layer.leader
	rt.baekryoung15.mu.Unlock()
	if finished || leader == "" {
		return
	}
	if !layer.sceneOpen {
		layer.sceneOpen = true
		for _, line := range baekryoung15SceneLines {
			rt.baekryoung15PushOne(leader, line)
		}
	}
	if rt.baekryoung15Now()-layer.openedMs < baekryoung15SceneMs {
		return
	}
	character := rt.baekryoung15Character(event.Division, leader)
	def, ok := rt.Defs.ByCodename(baekryoung15QuestCodename)
	if character == nil || !ok || activeQuestIndex(character, def.RefID) < 0 {
		return
	}
	rt.baekryoung15MarkSceneSeen(character, def)
	result, err := rt.CompleteTalkQuest(character, baekryoung15QuestCodename)
	if err != nil {
		return
	}
	layer.done = true
	if rt.PushCharacterFrames != nil && len(result.Frames) > 0 {
		rt.PushCharacterFrames(leader, result.Frames)
	}
	if started, err := rt.StartQuest(character, baekryoung16QuestCodename); err == nil && rt.PushCharacterFrames != nil && len(started.Frames) > 0 {
		rt.PushCharacterFrames(leader, started.Frames)
	}
	rt.baekryoung15EndLayer(event, layer)
}

/*
================
baekryoung15MarkSceneSeen

Writes the scene's latch on the resident's active quest, inside
their character door: the progress word the completion talk reads.
================
*/
func (rt *Runtime) baekryoung15MarkSceneSeen(character *enterworld.Character, def *Definition) {
	rt.deps.Update(character, "baekryoung15-scene", func() bool {
		index := activeQuestIndex(character, def.RefID)
		if index < 0 {
			return false
		}
		character.ActiveQuests[index].Progress = 1
		return true
	})
}

/*
================
baekryoung15EndLayer

Returns the resident to their anchor and closes the layer; the
close evacuates anyone the return missed, so nobody is stranded.
================
*/
func (rt *Runtime) baekryoung15EndLayer(event InstanceEvent, layer *baekryoung15Layer) {
	rt.baekryoung15.mu.Lock()
	if layer.ended {
		rt.baekryoung15.mu.Unlock()
		return
	}
	layer.ended = true
	lease := layer.lease
	if lease.ID == 0 {
		lease = rt.baekryoung15.leases[event.World]
	}
	leader := layer.leader
	rt.baekryoung15.mu.Unlock()
	if character := rt.baekryoung15Character(event.Division, leader); character != nil && rt.InstanceReturn != nil {
		rt.InstanceReturn(character)
	}
	rt.baekryoung15ForgetLayer(event.World)
	if rt.InstanceClose != nil && lease.ID != 0 {
		rt.InstanceClose(lease)
	}
}
