/*
===========================================================================

baekryoung10_layer.go - In Search of the White Snake: the scene

The instance programme of QNO_TQ_BAEKRYOUNG_10 (baekryoung.go), third
programme slice of #5734 after Rahid 6 and Removing the Danger.
Baekryong's talk carries a secret-gate row: the traveller picks it,
and the invitation lane opens the Hall of Blazing Fire (instance
definition 19, one resident) and sets them down before Sinmu.

Inside, the programme owns one clock, on the native encounter
update's own state machine: the scene opens the moment the world
does (its Step 0 fires the scene at the first update), holds for
39 s while Sinmu speaks, and then writes every present member's
quest progress achieved (its Step 2) - the class carries no kill or
death mission, because the confrontation is a scripted beating, not
a fight. The port holds the same beats: Sinmu's lines arrive as
banners in the native order (the Rahid 6 presentation choice) at the
scene's open, his parting line at its end, and then the traveller is
returned and the layer closes. Leaving before the scene ends keeps
nothing: the native leave resets the progress word, and the port's
latch (below) is simply never written.

The achieved latch rides the active quest's own progress word
(ActiveQuestRecord.Progress, set to 1 at the scene's end): the
completion talk at Baekryong reads it exactly where the native
progress state (its state 4) gates that talk, and an abandoned quest
takes the latch with it, as the native reset does. No store schema
step is owed.

The entry pose is the flame master's own ground: Sinmu is the Flame
Master of the texts, and his shipped nest stands in region 32771 at
(-1215, -51, -950) - the same floor Removing the Danger layers over.
The exact native start pose is authored in the native instance
start table, which no readable copy survives in this checkout; the
region and the nest pose are the recorded inference.

===========================================================================
*/
package quest

import (
	"fmt"
	"sort"
	"strings"
	"sync"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// baekryoung10Definition is INS_QNO_TQ_BAEKRYEONG_10 in the
	// shipped gameworld table: layer limit 100, player limit 1.
	baekryoung10Definition = instance.DefinitionID(19)

	// baekryoung10TravelPrefix marks the dialogue token of
	// Baekryong's travel row (AdvanceNpcQuest routes it).
	baekryoung10TravelPrefix = "baekryoung10:"

	// The scene's hold, read off the native encounter update: its
	// Step 1 flips at an elapsed 0x9858 = 39,000 ms.
	baekryoung10SceneMs = 39_000

	// The layer deadline the invitation carries: the 39 s scene
	// with room to enter and be returned. No native lifetime word
	// survives for this class (its talk's TeleportQuestArgs are the
	// later server's own), so the deadline is the scene plus slack,
	// authored here.
	baekryoung10LayerLifetimeMs = 300_000
)

// baekryoung10EntrySpawn is where the invited traveller lands: the
// flame master's floor (region 32771) at his shipped nest; see the
// file banner for the inference.
var baekryoung10EntrySpawn = simulation.Spawn{RegionID: 32771, X: -1215, Y: -51, Z: -950, Angle: 0}

// Sinmu's scene lines, in the native order (SN_TALK_QNO_TQ_BAEKRYEONG_10_*).
var baekryoung10SceneLines = []string{
	"SN_TALK_QNO_TQ_BAEKRYEONG_10_05", // "A visitor, after such a long time."
	"SN_TALK_QNO_TQ_BAEKRYEONG_10_06", // "Did you come looking for the white snake too?"
	"SN_TALK_QNO_TQ_BAEKRYEONG_10_07", // "have you come looking for the white snake's treasure?"
	"SN_TALK_QNO_TQ_BAEKRYEONG_10_08", // "My name is Sinmu, the Flame Master."
}

const (
	baekryoung10SymTravelTitle = "SN_TALK_QNO_TQ_BAEKRYEONG_10_03" // "Moving to the secret gate."
	baekryoung10SymTravelAsk   = "SN_TALK_QNO_TQ_BAEKRYEONG_10_15" // "I will now open the secret gate."
	baekryoung10SymParting     = "SN_TALK_QNO_TQ_BAEKRYEONG_10_16" // "If you value your life, never come here again."
	baekryoung10SymBusy        = baekryoung10SymAccept             // no way in now: the come-back line
	baekryoung10SymCondition   = "UIIT_MSG_QUEST_INS_CONDITION"
)

/*
================
baekryoung10Layer

One open hall layer, keyed by its world. Residents are the names
currently inside (one, by the definition's limit); the lease arrives
with the invitation outcome (the setup event can be delivered before
it lands), so the close reads it lazily. Times are absolute on the
runtime clock.
================
*/
type baekryoung10Layer struct {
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
baekryoung10Programme

The programme's runtime state: one layer per open world, the leases
the invitations returned, and which leader already holds a layer.
Process-local, like the leases themselves.
================
*/
type baekryoung10Programme struct {
	mu         sync.Mutex
	layers     map[instance.ID]*baekryoung10Layer
	leases     map[instance.ID]instance.Lease
	leaderOpen map[string]instance.ID
}

/*
================
baekryoung10Now

The programme clock: milliseconds on the runtime clock, zero when
unwired (detached tests then see no elapsed time and nothing fires).
================
*/
func (rt *Runtime) baekryoung10Now() int64 {
	if rt.NowMs == nil {
		return 0
	}
	return rt.NowMs()
}

/*
================
RegisterBaekryoung10Programme

Subscribes the White Snake programme to its instance definition's
lifecycle. Party-change and invitation-answer go unregistered: the
hall takes one resident, who enters with the invitation itself.
================
*/
func (rt *Runtime) RegisterBaekryoung10Programme() {
	rt.RegisterInstanceHandler(baekryoung10Definition, InstanceHandler{
		Setup:     rt.baekryoung10Setup,
		Enter:     rt.baekryoung10Enter,
		Leave:     rt.baekryoung10Leave,
		Update:    rt.baekryoung10Update,
		Activated: rt.baekryoung10Activated,
	})
}

/*
================
baekryoung10SceneSeen

Whether the traveller's active quest carries the scene's latch: the
progress word the scene's end writes (Progress 1). The completion
talk and the travel row both read it, where the native progress
state gates the same two talks.
================
*/
func (rt *Runtime) baekryoung10SceneSeen(c *enterworld.Character, def *Definition) bool {
	index := activeQuestIndex(c, def.RefID)
	if index < 0 {
		return false
	}
	return c.ActiveQuests[index].Progress > 0
}

/*
================
baekryoung10TalkReady

Whether a completion talk row may open: every quest but this one
is ready as soon as its own objective rule says so; the White
Snake's report additionally waits for the scene's latch (the
native state 4). The talk-row pass asks this of every definition,
so any other codename answers ready at once.
================
*/
func (rt *Runtime) baekryoung10TalkReady(c *enterworld.Character, def *Definition) bool {
	if def.Codename != baekryoung10QuestCodename {
		return true
	}
	return rt.baekryoung10SceneSeen(c, def)
}

/*
================
baekryoung10TravelOption

Baekryong's secret-gate row, offered while the quest runs with the
scene unseen. It takes the plain not-achieved row's place; choosing
and confirming it runs the invitation in advanceBaekryoung10Travel.
Once the scene is seen the completion talk takes the row's place.
================
*/
func (rt *Runtime) baekryoung10TravelOption(c *enterworld.Character, def *Definition, npc string) (NpcOption, bool) {
	if def.Codename != baekryoung10QuestCodename || npc != baekryoung10NpcCodename {
		return NpcOption{}, false
	}
	if activeQuestIndex(c, def.RefID) < 0 || rt.baekryoung10SceneSeen(c, def) {
		return NpcOption{}, false
	}
	return NpcOption{
		Codename:     baekryoung10TravelPrefix + def.Codename,
		TitleSymbol:  baekryoung10SymTravelTitle,
		PromptSymbol: baekryoung10SymTravelAsk,
		Complete:     true,
	}, true
}

/*
================
advanceBaekryoung10Travel

The confirmed secret-gate row: a layer already open for this
traveller, or one that would not open, answers the come-back line;
a good invitation moves the traveller in alone (the definition's
limit is one, so no member prompt follows).
================
*/
func (rt *Runtime) advanceBaekryoung10Travel(c *enterworld.Character, npc string) (OpResult, error) {
	def, ok := rt.Defs.ByCodename(baekryoung10QuestCodename)
	if !ok || npc != baekryoung10NpcCodename {
		return OpResult{}, fmt.Errorf("quest %s wrong travel NPC", baekryoung10QuestCodename)
	}
	if activeQuestIndex(c, def.RefID) < 0 {
		return OpResult{}, fmt.Errorf("quest %s is not active", baekryoung10QuestCodename)
	}
	if rt.InstanceInvite == nil {
		return OpResult{}, fmt.Errorf("instance owner unavailable")
	}
	if rt.baekryoung10.leaderHasLayer(c.Name) {
		return OpResult{}, &dialogueRefusal{fmt.Errorf("a layer is already open"), baekryoung10SymBusy}
	}
	outcome := rt.InstanceInvite(c, InstanceInviteCall{
		Definition: baekryoung10Definition,
		Entry:      baekryoung10EntrySpawn,
		DeadlineMs: rt.baekryoung10Now() + baekryoung10LayerLifetimeMs,
		Solo:       true,
	})
	if !outcome.Opened || !outcome.LeaderIn {
		return OpResult{}, &dialogueRefusal{fmt.Errorf("the layer would not open"), baekryoung10SymBusy}
	}
	rt.baekryoung10.rememberLease(outcome.Lease, c.Name)
	return OpResult{}, nil
}

/*
================
leaderHasLayer

Whether this traveller already holds an open layer.
================
*/
func (p *baekryoung10Programme) leaderHasLayer(name string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	_, open := p.leaderOpen[name]
	return open
}

/*
================
rememberLease

Keeps the invitation's lease and its traveller under the world the
layer opened as. The setup event may already have been delivered;
the layer adopts the lease at its next update.
================
*/
func (p *baekryoung10Programme) rememberLease(lease instance.Lease, leader string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.leases == nil {
		p.leases = make(map[instance.ID]instance.Lease)
	}
	if p.leaderOpen == nil {
		p.leaderOpen = make(map[string]instance.ID)
	}
	p.leases[lease.ID] = lease
	// Recorded unconditionally: the setup event may not have landed
	// yet, and baekryoung10ForgetLayer sweeps every entry naming the
	// world, so a layer that already ended cannot refuse its
	// traveller forever.
	p.leaderOpen[leader] = lease.ID
}

/*
================
layerFor

The layer state for one world, created on first sight (setup, or an
enter that raced it).
================
*/
func (rt *Runtime) baekryoung10LayerFor(event InstanceEvent) *baekryoung10Layer {
	p := &rt.baekryoung10
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.layers == nil {
		p.layers = make(map[instance.ID]*baekryoung10Layer)
	}
	layer := p.layers[event.World]
	if layer == nil {
		layer = &baekryoung10Layer{
			division:  event.Division,
			residents: make(map[string]bool),
			openedMs:  rt.baekryoung10Now(),
		}
		p.layers[event.World] = layer
	}
	return layer
}

/*
================
forgetLayer

Drops a finished layer and everything that pointed at it.
================
*/
func (rt *Runtime) baekryoung10ForgetLayer(world instance.ID) {
	p := &rt.baekryoung10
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
baekryoung10Setup

A layer opened: start its scene clock.
================
*/
func (rt *Runtime) baekryoung10Setup(event InstanceEvent) {
	rt.baekryoung10LayerFor(event)
}

/*
================
baekryoung10Enter

A resident arrived: the first (and, by the definition's limit, only)
one through the door is the traveller who opened the gate.
================
*/
func (rt *Runtime) baekryoung10Enter(event InstanceEvent) {
	layer := rt.baekryoung10LayerFor(event)
	rt.baekryoung10.mu.Lock()
	layer.residents[event.Name] = true
	if layer.leader == "" {
		layer.leader = event.Name
	}
	rt.baekryoung10.mu.Unlock()
}

/*
================
baekryoung10Leave

A resident returned. When the hall empties before its end, the room
closes behind them instead of idling to its deadline; the scene's
latch was never written, so the quest keeps nothing (the native
leave's own reset).
================
*/
func (rt *Runtime) baekryoung10Leave(event InstanceEvent) {
	rt.baekryoung10.mu.Lock()
	layer := rt.baekryoung10.layers[event.World]
	rt.baekryoung10.mu.Unlock()
	if layer == nil {
		// The layer already ended and was forgotten; this leave is
		// its echo (the return the end itself issued).
		return
	}
	rt.baekryoung10.mu.Lock()
	delete(layer.residents, event.Name)
	empty := len(layer.residents) == 0
	ended := layer.ended
	lease := layer.lease
	if lease.ID == 0 {
		lease = rt.baekryoung10.leases[event.World]
	}
	rt.baekryoung10.mu.Unlock()
	if !empty || ended {
		return
	}
	rt.baekryoung10ForgetLayer(event.World)
	if rt.InstanceClose != nil && lease.ID != 0 {
		rt.InstanceClose(lease)
	}
}

/*
================
baekryoung10Activated

The post-entry checkpoint: a resident who is neither doing nor has
finished this quest does not belong in the hall - they hear the
instance-condition line and are returned (the native tail loop).
================
*/
func (rt *Runtime) baekryoung10Activated(event InstanceEvent) {
	character := rt.baekryoung10Character(event.Division, event.Name)
	if character == nil {
		return
	}
	def, ok := rt.Defs.ByCodename(baekryoung10QuestCodename)
	if !ok {
		return
	}
	if activeQuestIndex(character, def.RefID) >= 0 || questCompleted(character, def.RefID) {
		return
	}
	rt.baekryoung10PushOne(event.Name, baekryoung10SymCondition)
	if rt.InstanceReturn != nil {
		rt.InstanceReturn(character)
	}
}

/*
================
baekryoung10Character

One division character by name, from the character source.
================
*/
func (rt *Runtime) baekryoung10Character(division, name string) *enterworld.Character {
	for _, candidate := range rt.deps.CharactersForDivision(division) {
		if candidate != nil && strings.EqualFold(candidate.Name, name) {
			return candidate
		}
	}
	return nil
}

/*
================
baekryoung10PushOne

One quest-notification frame to one character, when the push door
is wired.
================
*/
func (rt *Runtime) baekryoung10PushOne(name, symbol string) {
	if rt.PushCharacterFrames == nil || name == "" {
		return
	}
	rt.PushCharacterFrames(name, []wire.Frame{questNotification(symbol)})
}

/*
================
baekryoung10Push

One notice to every resident, in name order so a test (and a log)
reads the same sequence every time.
================
*/
func (rt *Runtime) baekryoung10Push(layer *baekryoung10Layer, symbol string) {
	for _, name := range baekryoung10ResidentNames(layer) {
		rt.baekryoung10PushOne(name, symbol)
	}
}

/*
================
baekryoung10ResidentNames

A layer's residents, sorted.
================
*/
func baekryoung10ResidentNames(layer *baekryoung10Layer) []string {
	names := make([]string, 0, len(layer.residents))
	for name := range layer.residents {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

/*
================
baekryoung10Update

The scene clock. One pass per layer tick; elapsed time comes from
the runtime clock, never from counting ticks. The scene opens on
the first pass (Sinmu speaks), and at 39 s every resident's quest
takes the latch, hears the parting line, and is returned.
================
*/
func (rt *Runtime) baekryoung10Update(event InstanceEvent) {
	layer := rt.baekryoung10LayerFor(event)
	rt.baekryoung10.mu.Lock()
	if layer.lease.ID == 0 {
		layer.lease = rt.baekryoung10.leases[event.World]
	}
	finished := layer.ended || layer.done
	rt.baekryoung10.mu.Unlock()
	if finished {
		return
	}
	if !layer.sceneOpen {
		layer.sceneOpen = true
		for _, line := range baekryoung10SceneLines {
			rt.baekryoung10Push(layer, line)
		}
	}
	if rt.baekryoung10Now()-layer.openedMs < baekryoung10SceneMs {
		return
	}
	layer.done = true
	for _, name := range baekryoung10ResidentNames(layer) {
		rt.baekryoung10MarkSceneSeen(event, name)
		rt.baekryoung10PushOne(name, baekryoung10SymParting)
	}
	rt.baekryoung10EndLayer(event, layer)
}

/*
================
baekryoung10MarkSceneSeen

Writes the scene's latch on one resident's active quest, inside
their character door: the progress word the completion talk reads.
A resident whose quest went away mid-scene keeps nothing.
================
*/
func (rt *Runtime) baekryoung10MarkSceneSeen(event InstanceEvent, name string) {
	def, ok := rt.Defs.ByCodename(baekryoung10QuestCodename)
	if !ok {
		return
	}
	character := rt.baekryoung10Character(event.Division, name)
	if character == nil {
		return
	}
	rt.deps.Update(character, "baekryoung10-scene", func() bool {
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
baekryoung10EndLayer

Returns every resident to their anchor and closes the layer; the
close evacuates anyone the returns missed, so nobody is stranded.
================
*/
func (rt *Runtime) baekryoung10EndLayer(event InstanceEvent, layer *baekryoung10Layer) {
	rt.baekryoung10.mu.Lock()
	if layer.ended {
		rt.baekryoung10.mu.Unlock()
		return
	}
	layer.ended = true
	lease := layer.lease
	if lease.ID == 0 {
		// No update has adopted the invitation's lease yet; the close
		// below must still name the layer.
		lease = rt.baekryoung10.leases[event.World]
	}
	rt.baekryoung10.mu.Unlock()
	for _, name := range baekryoung10ResidentNames(layer) {
		if character := rt.baekryoung10Character(event.Division, name); character != nil && rt.InstanceReturn != nil {
			rt.InstanceReturn(character)
		}
	}
	rt.baekryoung10ForgetLayer(event.World)
	if rt.InstanceClose != nil && lease.ID != 0 {
		rt.InstanceClose(lease)
	}
}
