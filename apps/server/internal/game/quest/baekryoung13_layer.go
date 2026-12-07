/*
===========================================================================

baekryoung13_layer.go - the letter to Sinmu: gate, hall and handover

The instance programme of QNO_TQ_BAEKRYOUNG_13 (baekryoung.go).
Baekryong's talk carries the secret-gate row while the letter runs -
the native giver shows step 10's own gate line over it - and the
invitation lane opens the Hall of Blazing Fire again (instance
definition 20, one resident) and sets the traveller down before the
Flame Master, who is Sinmu. His talk pays the delivery (the letter
leaves, his word rides the pay), and the programme then starts
step 14 on the same resident, as the native scene accepts it inside
the world once the delivery stands: the port starts it on the first
update after the pay and returns the traveller, where Baekryong's
own gate (baekryoung14_layer.go) takes the escort on.

The native scene also completes a delivered quest itself some
thirty seconds after entry and undoes the delivery latch when the
holder leaves early; the port pays only at the talk, which is the
same scene's other native path, so neither timer nor latch is
kept. Leaving before the pay keeps nothing either way.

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
	// baekryoung13Definition is INS_QNO_TQ_BAEKRYEONG_13 in the
	// shipped gameworld table: layer limit 100, player limit 1.
	baekryoung13Definition = instance.DefinitionID(20)

	// baekryoung13TravelPrefix marks the dialogue token of
	// Baekryong's gate row (AdvanceNpcQuest routes it).
	baekryoung13TravelPrefix = "baekryoung13:"

	// The layer deadline the invitation carries. No native
	// lifetime word survives for this class, so it is authored
	// here with room to cross the hall and talk.
	baekryoung13LayerLifetimeMs = 300_000
)

// baekryoung13EntrySpawn is where the invited traveller lands: the
// flame master's own ground, the pose step 10's hall authored from
// his shipped nest (baekryoung10EntrySpawn) - the same floor.
var baekryoung13EntrySpawn = simulation.Spawn{RegionID: 32771, X: -1215, Y: -51, Z: -950, Angle: 0}

const (
	// The gate row's title: delivering the letter, the row the
	// native doing-talk hangs under step 10's gate line.
	baekryoung13SymTravelTitle = "SN_TALK_QNO_TQ_BAEKRYEONG_13_03" // "Moving to the secret gate."
	baekryoung13SymTravelAsk   = baekryoung10SymTravelAsk          // "I will now open the secret gate."
	baekryoung13SymBusy        = baekryoung13SymAccept             // no way in now: the come-back line
)

/*
================
baekryoung13Layer

One open hall layer, keyed by its world. The resident is the name
currently inside (one, by the definition's limit); the lease
arrives with the invitation outcome (the setup event can be
delivered before it lands), so the close reads it lazily. Once
step 14 stands started the layer's work is done.
================
*/
type baekryoung13Layer struct {
	division  string
	leader    string
	residents map[string]bool
	lease     instance.Lease
	started   bool
	ended     bool
}

/*
================
baekryoung13Programme

The programme's runtime state: one layer per open world, the
leases the invitations returned, and which leader already holds a
layer. Process-local, like the leases themselves.
================
*/
type baekryoung13Programme struct {
	mu         sync.Mutex
	layers     map[instance.ID]*baekryoung13Layer
	leases     map[instance.ID]instance.Lease
	leaderOpen map[string]instance.ID
}

/*
================
baekryoung13Now

The programme clock: milliseconds on the runtime clock, zero when
unwired.
================
*/
func (rt *Runtime) baekryoung13Now() int64 {
	if rt.NowMs == nil {
		return 0
	}
	return rt.NowMs()
}

/*
================
RegisterBaekryoung13Programme

Subscribes the letter programme to its instance definition's
lifecycle. Party-change and invitation-answer go unregistered: the
hall takes one resident, who enters with the invitation itself.
================
*/
func (rt *Runtime) RegisterBaekryoung13Programme() {
	rt.RegisterInstanceHandler(baekryoung13Definition, InstanceHandler{
		Setup:     rt.baekryoung13Setup,
		Enter:     rt.baekryoung13Enter,
		Leave:     rt.baekryoung13Leave,
		Update:    rt.baekryoung13Update,
		Activated: rt.baekryoung13Activated,
	})
}

/*
================
baekryoung13TravelOption

Baekryong's secret-gate row, offered while the letter runs. The
native giver shows step 10's gate line over the row in his doing
states; the row takes the place of anything else his talk would
say to a letter carrier.
================
*/
func (rt *Runtime) baekryoung13TravelOption(c *enterworld.Character, def *Definition, npc string) (NpcOption, bool) {
	if def.Codename != baekryoung13QuestCodename || npc != baekryoung10NpcCodename {
		return NpcOption{}, false
	}
	if activeQuestIndex(c, def.RefID) < 0 {
		return NpcOption{}, false
	}
	return NpcOption{
		Codename:     baekryoung13TravelPrefix + def.Codename,
		TitleSymbol:  baekryoung13SymTravelTitle,
		PromptSymbol: baekryoung13SymTravelAsk,
		Complete:     true,
	}, true
}

/*
================
advanceBaekryoung13Travel

The confirmed secret-gate row: a layer already open for this
traveller, or one that would not open, answers the accept line; a
good invitation moves the traveller in alone.
================
*/
func (rt *Runtime) advanceBaekryoung13Travel(c *enterworld.Character, npc string) (OpResult, error) {
	def, ok := rt.Defs.ByCodename(baekryoung13QuestCodename)
	if !ok || npc != baekryoung10NpcCodename {
		return OpResult{}, fmt.Errorf("quest %s wrong travel NPC", baekryoung13QuestCodename)
	}
	if activeQuestIndex(c, def.RefID) < 0 {
		return OpResult{}, fmt.Errorf("quest %s is not active", baekryoung13QuestCodename)
	}
	if rt.InstanceInvite == nil {
		return OpResult{}, fmt.Errorf("instance owner unavailable")
	}
	if rt.baekryoung13.leaderHasLayer(c.Name) {
		return OpResult{}, &dialogueRefusal{fmt.Errorf("a layer is already open"), baekryoung13SymBusy}
	}
	outcome := rt.InstanceInvite(c, InstanceInviteCall{
		Definition: baekryoung13Definition,
		Entry:      baekryoung13EntrySpawn,
		DeadlineMs: rt.baekryoung13Now() + baekryoung13LayerLifetimeMs,
		Solo:       true,
	})
	if !outcome.Opened || !outcome.LeaderIn {
		return OpResult{}, &dialogueRefusal{fmt.Errorf("the layer would not open"), baekryoung13SymBusy}
	}
	rt.baekryoung13.rememberLease(outcome.Lease, c.Name)
	return OpResult{}, nil
}

/*
================
leaderHasLayer

Whether this traveller already holds an open layer.
================
*/
func (p *baekryoung13Programme) leaderHasLayer(name string) bool {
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
func (p *baekryoung13Programme) rememberLease(lease instance.Lease, leader string) {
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
baekryoung13LayerFor

The layer state for one world, created on first sight (setup, or
an enter that raced it).
================
*/
func (rt *Runtime) baekryoung13LayerFor(event InstanceEvent) *baekryoung13Layer {
	p := &rt.baekryoung13
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.layers == nil {
		p.layers = make(map[instance.ID]*baekryoung13Layer)
	}
	layer := p.layers[event.World]
	if layer == nil {
		layer = &baekryoung13Layer{
			division:  event.Division,
			residents: make(map[string]bool),
		}
		p.layers[event.World] = layer
	}
	return layer
}

/*
================
baekryoung13ForgetLayer

Drops a finished layer and everything that pointed at it.
================
*/
func (rt *Runtime) baekryoung13ForgetLayer(world instance.ID) {
	p := &rt.baekryoung13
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
baekryoung13Setup

A layer opened.
================
*/
func (rt *Runtime) baekryoung13Setup(event InstanceEvent) {
	rt.baekryoung13LayerFor(event)
}

/*
================
baekryoung13Enter

A resident arrived: the first (and, by the definition's limit,
only) one through the door is the traveller who opened the gate.
================
*/
func (rt *Runtime) baekryoung13Enter(event InstanceEvent) {
	layer := rt.baekryoung13LayerFor(event)
	rt.baekryoung13.mu.Lock()
	layer.residents[event.Name] = true
	if layer.leader == "" {
		layer.leader = event.Name
	}
	rt.baekryoung13.mu.Unlock()
}

/*
================
baekryoung13Leave

A resident returned. When the hall empties before its end, the
room closes behind them instead of idling to its deadline.
================
*/
func (rt *Runtime) baekryoung13Leave(event InstanceEvent) {
	rt.baekryoung13.mu.Lock()
	layer := rt.baekryoung13.layers[event.World]
	rt.baekryoung13.mu.Unlock()
	if layer == nil {
		return
	}
	rt.baekryoung13.mu.Lock()
	delete(layer.residents, event.Name)
	empty := len(layer.residents) == 0
	ended := layer.ended
	lease := layer.lease
	if lease.ID == 0 {
		lease = rt.baekryoung13.leases[event.World]
	}
	rt.baekryoung13.mu.Unlock()
	if !empty || ended {
		return
	}
	rt.baekryoung13ForgetLayer(event.World)
	if rt.InstanceClose != nil && lease.ID != 0 {
		rt.InstanceClose(lease)
	}
}

/*
================
baekryoung13Activated

The post-entry checkpoint: a resident who is neither carrying the
letter nor standing where it paid does not belong in the hall -
they hear the instance-condition line and are returned (the
native tail loop).
================
*/
func (rt *Runtime) baekryoung13Activated(event InstanceEvent) {
	character := rt.baekryoung13Character(event.Division, event.Name)
	if character == nil {
		return
	}
	def, ok := rt.Defs.ByCodename(baekryoung13QuestCodename)
	if !ok {
		return
	}
	if activeQuestIndex(character, def.RefID) >= 0 || questCompleted(character, def.RefID) {
		return
	}
	rt.baekryoung13PushOne(event.Name, baekryoung10SymCondition)
	if rt.InstanceReturn != nil {
		rt.InstanceReturn(character)
	}
}

/*
================
baekryoung13Character

One division character by name, from the character source.
================
*/
func (rt *Runtime) baekryoung13Character(division, name string) *enterworld.Character {
	for _, candidate := range rt.deps.CharactersForDivision(division) {
		if candidate != nil && strings.EqualFold(candidate.Name, name) {
			return candidate
		}
	}
	return nil
}

/*
================
baekryoung13PushOne

One quest-notification frame to one character, when the push door
is wired.
================
*/
func (rt *Runtime) baekryoung13PushOne(name, symbol string) {
	if rt.PushCharacterFrames == nil || name == "" {
		return
	}
	rt.PushCharacterFrames(name, []wire.Frame{questNotification(symbol)})
}

/*
================
baekryoung13Update

The handover watch. Once the letter stands paid on the resident -
step 13 completed, step 14 neither running nor done - the escort
begins where the native scene accepts it: the start's own frames
go to the resident, who is then returned; Baekryong's gate row
(baekryoung14_layer.go) opens the escort's world from there.
================
*/
func (rt *Runtime) baekryoung13Update(event InstanceEvent) {
	layer := rt.baekryoung13LayerFor(event)
	rt.baekryoung13.mu.Lock()
	if layer.lease.ID == 0 {
		layer.lease = rt.baekryoung13.leases[event.World]
	}
	done := layer.ended || layer.started
	leader := layer.leader
	rt.baekryoung13.mu.Unlock()
	if done || leader == "" {
		return
	}
	character := rt.baekryoung13Character(event.Division, leader)
	if character == nil {
		return
	}
	def13, ok13 := rt.Defs.ByCodename(baekryoung13QuestCodename)
	def14, ok14 := rt.Defs.ByCodename(baekryoung14QuestCodename)
	if !ok13 || !ok14 || !questCompleted(character, def13.RefID) {
		return
	}
	if activeQuestIndex(character, def14.RefID) >= 0 || questCompleted(character, def14.RefID) {
		return
	}
	result, err := rt.StartQuest(character, baekryoung14QuestCodename)
	if err != nil {
		return
	}
	rt.baekryoung13.mu.Lock()
	layer.started = true
	rt.baekryoung13.mu.Unlock()
	if rt.PushCharacterFrames != nil && len(result.Frames) > 0 {
		rt.PushCharacterFrames(leader, result.Frames)
	}
	rt.baekryoung13EndLayer(event, layer)
}

/*
================
baekryoung13EndLayer

Returns the resident to their anchor and closes the layer; the
close evacuates anyone the return missed, so nobody is stranded.
================
*/
func (rt *Runtime) baekryoung13EndLayer(event InstanceEvent, layer *baekryoung13Layer) {
	rt.baekryoung13.mu.Lock()
	if layer.ended {
		rt.baekryoung13.mu.Unlock()
		return
	}
	layer.ended = true
	lease := layer.lease
	if lease.ID == 0 {
		lease = rt.baekryoung13.leases[event.World]
	}
	leader := layer.leader
	rt.baekryoung13.mu.Unlock()
	if character := rt.baekryoung13Character(event.Division, leader); character != nil && rt.InstanceReturn != nil {
		rt.InstanceReturn(character)
	}
	rt.baekryoung13ForgetLayer(event.World)
	if rt.InstanceClose != nil && lease.ID != 0 {
		rt.InstanceClose(lease)
	}
}
