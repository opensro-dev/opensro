/*
===========================================================================
flagwar_ai.go - Team objectives, combat and movement
===========================================================================
*/
package action

import (
	"math"
	"math/rand/v2"

	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// The objective is sampled under the match lock. Movement, combat and revival
// run after releasing it, using the same division-first order as a player.
type flagWarGoal struct {
	at            simulation.Spawn
	attack, touch uint32
}

/*
================
flagWarPoint
================
*/
func flagWarPoint(x, z float64) simulation.Spawn {
	return simulation.Spawn{RegionID: flagWarArenaRegionID, X: x, Z: z}
}

// Dungeon coordinates use ten units per metre. Mirror the east camp across the centre.
const (
	flagWarMidX              = 960
	flagWarExitX             = 1760
	flagWarDoorX             = 1300
	flagWarInsideX           = 1500
	flagWarRoomZ             = 200
	flagWarDoorZ             = 20
	flagWarPassageZ          = -340
	flagWarRoomEdgeZ         = -200
	flagWarTurnZ             = flagWarPassageZ + 7
	flagWarAlignZ            = flagWarPassageZ + 40
	flagWarExitTolerance     = 15
	flagWarEntryTolerance    = 10
	flagWarRoomEntryZ        = 160
	flagWarOpenRoomZ         = 100
	flagWarAggroRadius       = 300
	flagWarPoleAlarmRadius   = 100
	flagWarSectorRadius      = 240
	flagWarEscortRadius      = 35
	flagWarWaypointTolerance = 9
	flagWarRallySpread       = 5
	flagWarDirections        = 8
)

/*
================
flagWarSideX
================
*/
func flagWarSideX(side int, x float64) float64 {
	if side == 0 {
		return x
	}
	return 2*flagWarMidX - x
}

const flagWarDefenseRadius = 250 // 25 metres in arena coordinates.

/*
================
flagWarGuardPost
================
*/
func flagWarGuardPost(side, post int) simulation.Spawn {
	offsets := [...][2]float64{{110, 0}, {230, -60}, {10, -50}, {210, 90}, {120, -145}, {105, 145}, {10, 160}, {10, 55}}
	offset := offsets[post%len(offsets)]
	pole := flagWarPoleSpawns[side+1]
	if side == 0 {
		offset[0] = -offset[0]
	}
	return flagWarPoint(pole.X+offset[0], pole.Z+offset[1])
}

/*
================
flagWarCampPost

Spread the opening monster hunt across the whole room.
================
*/
func flagWarCampPost(side, post int) simulation.Spawn {
	posts := [...][2]float64{{1470, 275}, {1300, 50}, {1570, 155}, {1180, 200}, {1410, 120}, {1120, 340}, {1530, 365}, {1300, 240}}
	xy := posts[post%len(posts)]
	if side == 1 {
		xy[0] = flagWarSideX(side, xy[0])
	}
	return flagWarPoint(xy[0], xy[1])
}

/*
================
flagWarRally

Assemble on our side of the central passage, clear of the doorway.
================
*/
func flagWarRally(side int) simulation.Spawn {
	return flagWarPoint([2]float64{1040, 880}[side], -340)
}

const flagWarRallyRadius = 60 // 6 metres

/*
================
rallyRetakes

Release a whole group from one position snapshot. Keep the decision until
death or a change of objective so the first runners don't strand the rest.
Caller holds m.mu.
================
*/
func (m *flagWarMatch) rallyRetakes(alive map[int64]bool) {
	var count [2]int
	var waiting [2][]*flagWarBot
	for _, id := range m.order {
		p := m.participants[id]
		b, side := p.bot, p.team
		if !m.poles[2-side] || !alive[id] || !p.entered || !p.hasPose {
			if b != nil {
				b.retaking = false
			}
			continue
		}
		if b != nil && (b.retaking || b.dead || b.waypoint < 4) {
			continue
		}
		if simulation.WorldDistance2D(p.lastSpawn, flagWarRally(side)) > flagWarRallyRadius {
			continue
		}
		count[side]++
		if b != nil {
			waiting[side] = append(waiting[side], b)
		}
	}
	for side, bots := range waiting {
		if count[side] < 3 {
			continue
		}
		for _, b := range bots {
			b.retaking = true
			b.progress = flagWarProgress{}
		}
	}
}

/*
================
botGoal

Follow the turns of the two L-shaped exits, never a straight line through a wall.
================
*/
func (m *flagWarMatch) botGoal(p *flagWarParticipant, attackable map[int64]bool) flagWarGoal {
	b, side, at := p.bot, p.team, p.lastSpawn
	id := p.registrant.CharacterID
	for _, ch := range m.channels {
		if ch != nil && ch.characterID == id {
			return flagWarGoal{}
		}
	}
	exit := flagWarSideX(side, flagWarExitX) + b.lane
	defending := m.poles[side+1]
	post := flagWarCampPost(side, b.post)
	if defending {
		post = flagWarGuardPost(side, b.post)
	}
	// Clear the narrow exit before fanning out into the room.
	path := [...]simulation.Spawn{flagWarPoint(exit, 0), flagWarPoint(exit, flagWarRoomZ+b.lane), flagWarPoint(flagWarSideX(side, flagWarInsideX), flagWarRoomZ+b.lane), post}
	if p.camp.Z > flagWarOpenRoomZ {
		b.waypoint = len(path)
	}
	for b.waypoint < len(path) {
		goal := path[b.waypoint]
		if simulation.WorldDistance2D(at, goal) > flagWarWaypointTolerance {
			return flagWarGoal{at: goal}
		}
		b.waypoint++
	}
	if !m.keyTaken[side].Load() {
		if key := m.objects[flagWarObjectGID(flagWarSlotKey0+side)]; key != nil && key.live {
			return flagWarGoal{at: key.spawn, touch: key.gid}
		}
		return flagWarGoal{}
	}
	gathering := m.poles[2-side] && !b.retaking
	if m.carrierID != id {
		if target := m.nearbyOpponent(p, attackable, post, gathering, defending); target.attack != 0 {
			return target
		}
	}
	// Carry home, recover a dropped flag, escort the carrier or contest a pole.
	goal := flagWarGoal{at: flagWarPoleSpawns[0], touch: flagWarObjectGID(flagWarSlotPole0)}
	switch {
	case m.carrierID == id:
		goal = flagWarGoal{at: flagWarPoleSpawns[side+1], touch: flagWarObjectGID(flagWarSlotPole0 + side + 1)}
	case m.flagLive:
		goal = flagWarGoal{at: m.flagSpawn, touch: flagWarObjectGID(flagWarSlotFlag)}
	case m.carrierID != 0:
		carrier := m.participants[m.carrierID]
		goal = flagWarGoal{at: carrier.lastSpawn}
		if carrier.team == side && goal.at.Z > flagWarOpenRoomZ {
			// Screen the carrier from different sides in the open room.
			angle := float64(b.post) * 2 * math.Pi / flagWarDirections
			goal.at.X += flagWarEscortRadius * math.Cos(angle)
			goal.at.Z += flagWarEscortRadius * math.Sin(angle)
		}
	case gathering:
		goal = flagWarGoal{at: flagWarRally(side)}
		goal.at.X += b.lane * flagWarRallySpread
	case m.poles[2-side]:
		goal = flagWarGoal{at: flagWarPoleSpawns[2-side], touch: flagWarObjectGID(flagWarSlotPole0 + 2 - side)}
	case m.poles[side+1]:
		goal = flagWarGoal{at: post}
	}
	return m.corridor(at, goal, b.lane)
}

/*
================
nearbyOpponent
================
*/
func (m *flagWarMatch) nearbyOpponent(p *flagWarParticipant, attackable map[int64]bool, post simulation.Spawn, gathering, defending bool) flagWarGoal {
	side, at := p.team, p.lastSpawn
	distance := float64(flagWarAggroRadius)
	var target flagWarGoal
	for _, other := range m.order {
		q := m.participants[other]
		if q.team == side || !q.entered || !attackable[other] || !q.hasPose {
			continue
		}
		// Fight at the rally point without chasing enemies into their base.
		if gathering && simulation.WorldDistance2D(flagWarRally(side), q.lastSpawn) > flagWarRallyRadius {
			continue
		}
		// A defender covers its own sector. Only a threat at the pole
		// calls everyone back, so a single player cannot pull the team
		// down the tunnel.
		if defending && !flagWarInSector(side, post, q.lastSpawn) {
			continue
		}
		d := simulation.WorldDistance2D(at, q.lastSpawn)
		if d < distance {
			distance, target = d, flagWarGoal{attack: q.registrant.Gid, at: q.lastSpawn}
		}
	}
	return target
}

/*
================
flagWarInSector
================
*/
func flagWarInSector(side int, post, enemy simulation.Spawn) bool {
	radius := simulation.WorldDistance2D(flagWarPoleSpawns[side+1], enemy)
	return radius <= flagWarDefenseRadius && (radius <= flagWarPoleAlarmRadius || simulation.WorldDistance2D(post, enemy) <= flagWarSectorRadius)
}

/*
================
corridor

Each camp opens onto the shared passage through its own keyed door.
================
*/
func (m *flagWarMatch) corridor(at simulation.Spawn, goal flagWarGoal, lane float64) flagWarGoal {
	room := func(x float64) int {
		if x > flagWarMidX {
			return 0
		}
		return 1
	}
	from, to := room(at.X), room(goal.at.X)
	// Stay on the doorway axis until clear of the tunnel walls.
	if at.Z >= 0 && goal.at.Z > flagWarRoomEdgeZ && from == to {
		return goal
	}
	doors := [2]float64{flagWarDoorX + lane, flagWarSideX(1, flagWarDoorX) + lane}
	if at.Z > flagWarTurnZ && (goal.at.Z <= flagWarRoomEdgeZ || from != to) {
		x := doors[from]
		if math.Abs(at.X-x) > flagWarExitTolerance && at.Z > 0 {
			return flagWarGoal{at: flagWarPoint(x, flagWarDoorZ)}
		}
		return flagWarGoal{at: flagWarPoint(x, flagWarPassageZ)}
	}
	if goal.at.Z > flagWarRoomEdgeZ {
		x := doors[to]
		if !m.keyTaken[to].Load() {
			return flagWarGoal{at: flagWarPoint(x, flagWarPassageZ)}
		}
		if at.Z < flagWarAlignZ && math.Abs(at.X-x) > flagWarEntryTolerance {
			return flagWarGoal{at: flagWarPoint(x, flagWarPassageZ)}
		}
		if at.Z < 0 && goal.at.Z >= 0 {
			return flagWarGoal{at: flagWarPoint(x, flagWarRoomEntryZ)}
		}
	}
	return goal
}

/*
================
flagWarMonsterGoal

Fight the nearest living camp monster. Bots do not know which monster holds the key.
================
*/
func (rt *Runtime) flagWarMonsterGoal(m *flagWarMatch, p *flagWarParticipant, now int64, guarding bool) flagWarGoal {
	var goal flagWarGoal
	distance := math.MaxFloat64
	for _, gid := range m.monsters[p.team] {
		hp, found := rt.Monsters.CurrentHP(m.division, gid)
		if !found || hp <= 0 {
			continue
		}
		mover, ok := rt.Monsters.Mover(m.division, gid)
		if !ok {
			continue
		}
		pose := mover.LivePoseAt(now, nil)
		at := flagWarPoint(pose.X, pose.Z)
		if guarding && (simulation.WorldDistance2D(at, flagWarPoleSpawns[p.team+1]) > flagWarDefenseRadius || simulation.WorldDistance2D(at, flagWarGuardPost(p.team, p.bot.post)) > 150) {
			continue
		}
		d := simulation.WorldDistance2D(p.lastSpawn, at)
		// Stick with a living target unless another is appreciably closer.
		if gid == p.bot.target {
			d -= 40
		}
		if d < distance {
			distance, goal = d, flagWarGoal{at: at, attack: gid}
		}
	}
	return goal
}

/*
================
patrolGoal

Use a stable destination between patrols so the bot can finish each walk.
Stay inside the assigned sector and away from the narrow exit.
================
*/
func (b *flagWarBot) patrolGoal(side int, now int64) flagWarGoal {
	const (
		patrolDelayMs  = 4500
		patrolJitterMs = 8000
		patrolStep     = 28
		roomMinX       = 320
		roomMaxX       = 2*flagWarMidX - roomMinX
	)
	post := flagWarGuardPost(side, b.post)
	if now < b.patrolAt {
		return flagWarGoal{at: b.patrol}
	}
	b.patrolAt = now + patrolDelayMs + rand.Int64N(patrolJitterMs)
	b.patrol = post
	if rand.IntN(3) != 0 {
		angle := rand.Float64() * 2 * math.Pi
		candidate := flagWarPoint(post.X+patrolStep*math.Cos(angle), post.Z+patrolStep*math.Sin(angle))
		if candidate.X >= roomMinX && candidate.X <= roomMaxX && simulation.WorldDistance2D(candidate, flagWarPoleSpawns[side+1]) <= flagWarDefenseRadius {
			b.patrol = candidate
		}
	}
	return flagWarGoal{at: b.patrol}
}

/*
================
runFlagWarBots
================
*/
func (rt *Runtime) runFlagWarBots(m *flagWarMatch, now int64) []simulation.DivisionFrames {
	if len(m.bots) == 0 || now < m.nextAI || m.closeMs != 0 || now >= m.endsMs {
		return nil
	}
	m.nextAI = now + 400
	alive := make(map[int64]bool, len(m.order))
	attackable := make(map[int64]bool, len(m.order))
	for _, id := range m.order {
		p := m.participants[id]
		actor := rt.findCharacter(m.division, p.registrant.Name)
		rt.deps.Read(m.division, func() {
			alive[id] = enterworld.CharacterAlive(actor)
			attackable[id] = alive[id] && (actor.NativeBodyStatus < mercenaryBodyProtectedFirst || actor.NativeBodyStatus > mercenaryBodyProtectedLast)
		})
	}
	m.mu.Lock()
	m.rallyRetakes(alive)
	m.mu.Unlock()
	var out []simulation.DivisionFrames
	for _, c := range m.bots {
		out = rt.tickFlagWarBot(out, m, c, alive[c.ID], attackable, now)
	}
	return out
}

/*
================
tickFlagWarBot
================
*/
func (rt *Runtime) tickFlagWarBot(out []simulation.DivisionFrames, m *flagWarMatch, c *enterworld.Character, alive bool, attackable map[int64]bool, now int64) []simulation.DivisionFrames {
	p := m.participants[c.ID]
	b := p.bot
	if !alive {
		if !b.dead {
			b.dead = true
			unlock := rt.lockDivision(m.division)
			rt.flagWarRebirthRequest(m.division, c)
			unlock()
		}
		return out
	}
	if b.dead {
		b.dead = false
		b.progress = flagWarProgress{}
		// Rejoin the route from the team spawn, even after dying in the corridor.
		b.waypoint = 0
		b.lane = rand.Float64()*16 - 8
		b.target, b.retry = 0, 0
		const (
			reviveDelayMs  = 600
			reviveJitterMs = 1500
		)
		b.ready = now + reviveDelayMs + rand.Int64N(reviveJitterMs)
		b.patrolAt = 0
		b.aura.next, b.speedAt = 0, 0
	}
	if rt.ServerActorNeedsCure(m.division, c.Name) {
		out = flagWarCastFrames(out, m.division, p.registrant.Gid, rt.ServerActorUseItem(m.division, c.Name, caravanai.UniversalPillItem))
	}
	if now >= b.speedAt {
		const speedCheckMs = 2000
		b.speedAt = now + speedCheckMs
		if !rt.ServerActorMovementBuff(m.division, c.Name) {
			out = flagWarCastFrames(out, m.division, p.registrant.Gid, rt.ServerActorUseItem(m.division, c.Name, "ITEM_MALL_MOVE_SPEED_UP_100"))
		}
	}
	hp, maxHP, mp, maxMP := rt.GameplayVitals(m.division, c)
	if hp > 0 && hp*5 <= maxHP*4 {
		out = flagWarCastFrames(out, m.division, p.registrant.Gid, rt.ServerActorUseItem(m.division, c.Name, "ITEM_ETC_HP_POTION_05"))
	}
	if maxMP > 0 && mp*5 <= maxMP*4 {
		out = flagWarCastFrames(out, m.division, p.registrant.Gid, rt.ServerActorUseItem(m.division, c.Name, "ITEM_ETC_MP_POTION_05"))
	}
	if rt.ServerActorCasting(m.division, c.Name) {
		b.progress = flagWarProgress{}
		return out
	}
	if b.aura.id != 0 && now >= b.aura.next && m.canBuff(c.ID) {
		if result, cast := rt.flagWarCast(m, c, b, 0, 0, now); cast {
			out = flagWarCastFrames(out, m.division, p.registrant.Gid, result)
			return out
		}
	}
	if now < b.ready {
		return out
	}
	m.mu.Lock()
	goal := m.botGoal(p, attackable)
	camp := !m.keyTaken[p.team].Load() && b.waypoint >= 4 && goal.touch == 0
	guarding := m.poles[p.team+1] && b.waypoint >= 4 && goal.attack == 0 && goal.touch == 0 && goal.at == flagWarGuardPost(p.team, b.post)
	m.mu.Unlock()
	if camp || guarding {
		goal = rt.flagWarMonsterGoal(m, p, now, guarding)
		if guarding && goal.attack == 0 {
			goal = b.patrolGoal(p.team, now)
		}
	}
	var stalled bool
	goal, stalled = b.progress.check(p.lastSpawn, goal, now)
	if stalled {
		unlock := rt.lockDivision(m.division)
		rt.ClearCombatIntent(m.division, c.Name)
		b.target, b.retry = 0, 0
		b.progress.via = rt.flagWarDetour(m, c, goal.at, b.progress.attempts, now)
		unlock()
		if b.progress.via.RegionID != 0 {
			goal = flagWarGoal{at: b.progress.via}
		}
	}
	if goal.attack != 0 {
		result, cast := rt.flagWarCast(m, c, b, goal.attack, simulation.WorldDistance2D(p.lastSpawn, goal.at), now)
		if !cast {
			return out
		}
		if flagWarCastStarted(result) {
			b.progress = flagWarProgress{}
		}
		return flagWarCastFrames(out, m.division, p.registrant.Gid, result)
	}
	if goal.at.RegionID == 0 {
		return out
	}
	unlock := rt.lockDivision(m.division)
	if b.target != 0 {
		rt.ClearCombatIntent(m.division, c.Name)
		b.target = 0
	}
	if simulation.WorldDistance2D(p.lastSpawn, goal.at) < 6 {
		if goal.touch != 0 {
			rt.flagWarSelect(m.division, c, goal.touch)
		}
	} else if ack := rt.flagWarWalk(m, c, goal.at, now); len(ack) > 0 {
		out = append(out, simulation.DivisionFrames{DivisionID: m.division, SourceGID: p.registrant.Gid, Frames: []simulation.Frame{{Opcode: simulation.OpMovementAck, Payload: ack}}})
	}
	unlock()
	return out
}

/*
================
canBuff
================
*/
func (m *flagWarMatch) canBuff(id int64) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, ch := range m.channels {
		if ch != nil && ch.characterID == id {
			return false
		}
	}
	return m.carrierID != id
}

/*
================
flagWarWalk

flagWarWalk commits a normal interpolated walk on the arena navigation mesh.
================
*/
func (rt *Runtime) flagWarWalk(m *flagWarMatch, c *enterworld.Character, at simulation.Spawn, now int64) []byte {
	key := simulation.WorldKey(m.division, c.Name)
	world := rt.liveWorld(key, c, now)
	if world.MovingAt(now) && simulation.WorldDistance2D(world.Spawn, at) < 4 && simulation.WorldDistance2D(world.LiveSpawnAt(now), at) > 6 {
		return nil
	}
	from, owner := rt.liveNav(key, c, now)
	goal, walk, err := rt.admitGroundWalk(c.Name, from, owner, at)
	if err != nil {
		return nil
	}
	var ack []byte
	rt.deps.MutateDeferred(c, "ctf bot walk", func() {
		state := rt.Worlds.Update(key, func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
			request := simulation.MovementRequest{Mode: simulation.MovementAckDestinationMode, RegionID: goal.RegionID, X: goal.X, Y: goal.Y, Z: goal.Z}
			result := simulation.ApplyMove(w, enterworld.ObjectIDForCharacter(c), request, simulation.RunMode, now)
			if result.LiveBefore == from {
				w.CommitWalk(walk.Spans, walk.Rest)
			}
			ack = result.AckPayload
		})
		writeBackWorld(c, state)
	})
	return ack
}

/*
================
flagWarPressAccepted
================
*/
func flagWarPressAccepted(r OpResult) bool {
	if r.DiagnosticRefusal != "" || (len(r.Frames) == 0 && len(r.Broadcast) == 0 && len(r.Around) == 0 && len(r.Recipients) == 0) {
		return false
	}
	for _, f := range r.Frames {
		if f.Opcode == wire.OpSkillCastResult && len(f.Payload) > 0 && f.Payload[0] == 2 {
			return false
		}
	}
	return true
}

/*
================
flagWarCast

Bots use the normal press, pursuit, cooldown and damage paths. A failed
skill (out of mana, equipment, etc.) can still fall back to a basic attack.
================
*/
func (rt *Runtime) flagWarCast(m *flagWarMatch, c *enterworld.Character, b *flagWarBot, attack uint32, distance float64, now int64) (OpResult, bool) {
	if attack == 0 {
		aura := &b.aura
		if aura.id == 0 || now < aura.next {
			return OpResult{}, false
		}
		aura.next = now + 1500
		if b.partyAura && len(rt.auraParty(m.division, c)) < 2 {
			return OpResult{}, false
		}
		for _, effect := range rt.effects.Snapshot(m.division, c.Name) {
			if effect.SkillID == aura.id && !effect.StopRequested {
				return OpResult{}, false
			}
		}
		result := rt.HandleTargetInteract(m.division, c, (wire.SkillAction{ActionId: aura.id}).Encode())
		aura.next = now + 3000
		if flagWarPressAccepted(result) {
			aura.next = now + max(aura.cooldown, 10000)
		}
		return result, true
	}
	if b.target == attack && now < b.retry {
		return OpResult{}, false
	}
	b.target = attack
	var recovering bool
	var mp int64
	rt.deps.Read(m.division, func() { recovering = now < c.SkillActionRecoveryUntilMs; mp = enterworld.CurrentMP(c) })
	if recovering {
		return OpResult{}, false
	}
	var buff OpResult
	imbue := b.imbue
	for i := range b.attacks {
		idx := (b.nextAttack + i) % len(b.attacks)
		spell := &b.attacks[idx]
		if spell.id == 0 || now < spell.next {
			continue
		}
		// Only a committed cast starts reuse. A pursuit or a refused press
		// must not put a skill on cooldown.
		row, ok := rt.deps.SkillData().SkillByID(spell.id)
		if !ok || int64(row.Consumption.MP) > mp {
			continue
		}
		// A caster-centred explosion cannot pursue a distant target.
		if !row.TargetRequired && distance > float64(row.OffensiveArea.Radius) {
			continue
		}
		rt.deps.Read(m.division, func() {
			spell.next = skillCooldownDeadline(c, row)
		})
		if now < spell.next {
			continue
		}
		before, result := rt.ServerActorAttack(m.division, c, spell.id, attack, imbue, now)
		if imbue != 0 {
			buff = before
			imbue = 0
		}
		if !flagWarPressAccepted(result) {
			spell.next = now + 800
			continue
		}
		b.nextAttack = (idx + 1) % len(b.attacks)
		b.retry = now + 400
		return mergeOpResults(result, buff), true
	}
	b.retry = now + 800
	result := rt.HandleTargetInteract(m.division, c, (wire.BasicAttackEngage{TargetGid: attack}).Encode())
	return mergeOpResults(result, buff), true
}

/*
================
flagWarCastFrames
================
*/
func flagWarCastFrames(out []simulation.DivisionFrames, division string, gid uint32, result OpResult) []simulation.DivisionFrames {
	batch := simulation.DivisionFrames{DivisionID: division, SourceGID: gid}
	for _, f := range result.Broadcast {
		batch.Frames = append(batch.Frames, simulationFrame(f))
	}
	if len(batch.Frames) > 0 {
		out = append(out, batch)
	}
	out = append(out, observedDivisionFrames(division, result.Around)...)
	return append(out, recipientDivisionFrames(division, result.Recipients)...)
}

/*
================
flagWarCastStarted
================
*/
func flagWarCastStarted(result OpResult) bool {
	for _, f := range result.Frames {
		if f.Opcode == wire.OpSkillCastResult && len(f.Payload) > 1 && f.Payload[0] == 1 {
			return true
		}
	}
	return false
}
