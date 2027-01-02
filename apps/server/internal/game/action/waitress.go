package action

import (
	"encoding/json"
	"math"

	"opensro.online/server/internal/game/world/simulation"
	"slices"
)

// Owned by the division lock. Only the server chooses seats, travel times,
// turn ownership and when a single-item inventory transaction may settle.
const serviceReport = 0xe5
const serviceOpcode = 0x3fed

type patron struct {
	gid  uint32
	id   int64
	seat int
}
type serviceKey [5]float64 // seconds, local X/Z, floor, heading
type waitressTrip struct {
	GID        uint32
	Seat, Slot int
	Stage      string
	Keys       []serviceKey
	Start, Due int64
}
type tableLine struct {
	waiting []patron
	active  patron
	trip    *waitressTrip
	idle    int64
	version uint64
	sent    map[int64]uint64
	last    int64
}

func (s *tableLine) position(gid uint32) int {
	n := 1
	if s.active.gid != 0 {
		if s.active.gid == gid {
			return 1
		}
		n++
	}
	for _, p := range s.waiting {
		if p.gid == gid {
			return n
		}
		n++
	}
	return 0
}
func (s *tableLine) command(p patron, data uint32, now int64) {
	if data == 1 {
		s.cancel(p.gid, now)
		return
	}
	if p.seat < 0 {
		return
	}
	if data == 0 {
		if s.position(p.gid) == 0 {
			s.waiting = append(s.waiting, p)
			s.version++
		}
		return
	}
	if data < 2 || data > 5 || s.active != p || s.trip == nil || s.trip.Stage != "menu" || now >= s.trip.Due {
		return
	}
	s.trip.Slot = int(data - 2)
	path := simulation.ServicePath(p.seat)
	slices.Reverse(path)
	s.travel("pickup", now, s.lastKey(), path, 1800)
}
func (s *tableLine) lastKey() serviceKey { return s.trip.Keys[len(s.trip.Keys)-1] }
func (s *tableLine) travel(stage string, now int64, k serviceKey, path []simulation.ServicePoint, pause int64) {
	k[0] = 0
	keys := []serviceKey{k}
	for _, p := range path {
		dx, dz, dy := p[0]-k[1], p[1]-k[2], p[2]-k[3]
		dist := math.Sqrt(dx*dx + dz*dz + dy*dy)
		if dist < .001 {
			continue
		}
		delta := math.Atan2(dx, dz) - k[4]
		turn := math.Atan2(math.Sin(delta), math.Cos(delta))
		if math.Abs(turn) > .001 {
			k[0] += math.Abs(turn) * .12
			k[4] += turn
			keys = append(keys, k)
		}
		k[0] += dist / 7
		k[1], k[2], k[3] = p[0], p[1], p[2]
		keys = append(keys, k)
	}
	t := s.trip
	t.Keys, t.Start, t.Stage, t.Due = keys, now, stage, now+int64(math.Ceil(k[0]*1000))+pause
	s.version++
}

// The ambient tray circuit uses the same key times as tavern-crowd.ts.
func idleKey(ms int64) serviceKey {
	t := float64(ms%32000) / 1000
	route := [][4]float64{{0, -23, -19, 2}, {1, -23, -19, 2}, {1.8, -23, -19, 0}, {2.6, -23, -16, 0}, {3, -23, -16, 1}, {8, -1, -16, 1}, {8.4, -1, -16, 0}, {9, -1, -13.75, 0}, {12, -1, -13.75, 0}, {12.6, -1, -16, 0}, {13, -1, -16, -1}, {21, -30, -16, -1}, {21.4, -30, -16, 0}, {22, -30, -13.75, 0}, {25, -30, -13.75, 0}, {25.6, -30, -16, 0}, {26, -30, -16, 1}, {28, -23, -16, 1}, {28.4, -23, -16, 2}, {29.2, -23, -19, 2}, {32, -23, -19, 2}}
	a := route[0]
	for _, b := range route[1:] {
		if b[0] > t {
			f := (t - a[0]) / (b[0] - a[0])
			return serviceKey{0, a[1] + (b[1]-a[1])*f, a[2] + (b[2]-a[2])*f, 230, (a[3] + (b[3]-a[3])*f*f*(3-2*f)) * math.Pi / 2}
		}
		a = b
	}
	return serviceKey{}
}
func (s *tableLine) cancel(gid uint32, now int64) {
	for i, p := range s.waiting {
		if p.gid == gid {
			s.waiting = slices.Delete(s.waiting, i, i+1)
			s.version++
			return
		}
	}
	if s.active.gid != gid || s.trip == nil {
		return
	}
	// Retrace only the part already walked, even halfway up the stairs.
	t := s.trip
	if t.Stage != "call" && t.Stage != "pickup" && t.Stage != "return" {
		s.finish(now)
		return
	}
	age := float64(now-t.Start) / 1000
	k := t.Keys[0]
	var path []simulation.ServicePoint
	for _, b := range t.Keys[1:] {
		path = append(path, simulation.ServicePoint{k[1], k[2], k[3]})
		if age < b[0] {
			f := max(0, (age-k[0])/(b[0]-k[0]))
			for j := 1; j < 5; j++ {
				k[j] += (b[j] - k[j]) * f
			}
			break
		}
		k = b
	}
	slices.Reverse(path)
	if t.Stage == "pickup" {
		path = nil
		for _, b := range t.Keys {
			if b[0] > age {
				path = append(path, simulation.ServicePoint{b[1], b[2], b[3]})
			}
		}
	}
	x := k[1]
	if len(path) > 0 {
		x = path[len(path)-1][0]
	}
	path = append(path, simulation.ServicePoint{x, -16, 230}, simulation.ServicePoint{-23, -16, 230}, simulation.ServicePoint{-23, -19, 230})
	s.active = patron{}
	s.travel("leave", now, k, path, 0)
}
func (s *tableLine) hold(stage string, now, ms int64) {
	k := s.lastKey()
	k[0] = 0
	s.trip.Stage, s.trip.Start, s.trip.Due, s.trip.Keys = stage, now, now+ms, []serviceKey{k}
	s.version++
}
func (s *tableLine) step(now int64, seated map[uint32]patron) {
	for i := len(s.waiting) - 1; i >= 0; i-- {
		p := s.waiting[i]
		if seated[p.gid] != p {
			s.cancel(p.gid, now)
		}
	}
	if p := s.active; p.gid != 0 && seated[p.gid] != p {
		s.cancel(p.gid, now)
	}
	if t := s.trip; t != nil && now >= t.Due {
		switch t.Stage {
		case "call":
			s.hold("menu", now, 30000)
		case "pickup":
			s.travel("return", now, s.lastKey(), simulation.ServicePath(t.Seat), 1250)
		case "return":
			s.hold("pay", now, 10000)
		case "pay":
			s.hold("failed", now, 2500)
		case "leave":
			s.trip = nil
			s.idle = now
			s.version++
		default:
			s.finish(now)
		}
	}
	if s.trip == nil && len(s.waiting) > 0 {
		p := s.waiting[0]
		s.waiting = s.waiting[1:]
		s.active = p
		s.trip = &waitressTrip{GID: p.gid, Seat: p.seat, Slot: -1}
		k := idleKey(now - s.idle)
		path := simulation.ServicePath(p.seat)
		path[1][0] = k[1]
		s.travel("call", now, k, path[1:], 0)
	}
}
func (s *tableLine) finish(now int64) {
	path := simulation.ServicePath(s.active.seat)
	slices.Reverse(path)
	path = append(path[:len(path)-1], simulation.ServicePoint{-23, -16, 230}, simulation.ServicePoint{-23, -19, 230})
	s.active = patron{}
	s.travel("leave", now, s.lastKey(), path, 0)
}
func (s *tableLine) publish(division string, now int64, viewers map[uint32]int64, seated map[uint32]patron) (out []simulation.DivisionFrames) {
	s.step(now, seated)
	if s.sent == nil {
		s.sent = map[int64]uint64{}
	}
	emit := func(id int64, b []byte) {
		out = append(out, simulation.DivisionFrames{DivisionID: division, OnlyCharacterID: id, Frames: []simulation.Frame{{Opcode: serviceOpcode, Payload: b}}})
	}
	next := map[int64]uint64{}
	refresh := now-s.last >= 3000
	if refresh {
		s.last = now
	}
	for gid, id := range viewers {
		next[id] = s.version
		if v, ok := s.sent[id]; ok && v == s.version && !refresh {
			continue
		}
		b, err := json.Marshal(struct {
			Now, Idle int64
			Position  int
			Trip      *waitressTrip
		}{now, s.idle, s.position(gid), s.trip})
		if err == nil {
			emit(id, b)
		}
	}
	for id := range s.sent {
		if _, ok := next[id]; !ok {
			emit(id, []byte("null"))
		}
	}
	s.sent = next
	return
}
