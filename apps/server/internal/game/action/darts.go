package action

import (
	"encoding/hex"
	"encoding/json"
	"log"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"

	"opensro.online/server/internal/game/world/simulation"
)

// One shared board on each floor with a target. Owned by the division lock.
const (
	dartHost byte = 0xe3
	dartJoin byte = 0xe4
)
const (
	dartSolo byte = 0xe6 + iota
	dartInvite
	dartAccept
	dartDecline
	dartLeave
	dartThrow
)
const dartOpcode = 0x3fee
const dartLegStart = 501

type dartPlayer struct {
	GID    uint32
	Name   string
	Seated bool `json:"Seated,omitempty"`
}
type dartRecord struct {
	Name               string
	Best, Wins, Losses int
	Finished, Secret   bool
}
type dartHit struct {
	X, Y   float64
	Points int
	Label  string
}
type dartRound struct {
	Players            []dartPlayer
	Scores             [2]int
	Legs               [2]int
	LegWon             bool
	Turn, Count, Visit int
	Hits               []dartHit
	Serial             int64
	Thrower            uint32
	Result             string
	due, ready         int64
}
type dartInviteRow struct {
	From, To uint32
	expires  int64
}
type dartOpening struct {
	host    dartPlayer
	expires int64
}
type dartState struct {
	Room      int
	Deadline  int64 `json:"Deadline,omitempty"`
	People    []dartPlayer
	Game      *dartRound
	Invite    *dartInviteRow
	Host      *dartPlayer
	Solo, Pvp []dartRecord
	Mine      dartRecord
}
type dartHall struct {
	openings [2]*dartOpening
	games    [2]*dartRound
	invites  [2]*dartInviteRow
	rooms    map[uint32]int
	people   map[uint32]dartPlayer
	ids      map[uint32]int64
	records  map[int64]dartRecord
	file     string
	sent     map[int64]string
	serial   int64
}

func newHall(division string) *dartHall {
	h := &dartHall{records: map[int64]dartRecord{}, sent: map[int64]string{}}
	if root := os.Getenv("SRO_LOCAL_STATE_ROOT"); root != "" {
		h.file = filepath.Join(root, "black-gull-"+hex.EncodeToString([]byte(division))+".json")
		if b, err := os.ReadFile(h.file); err == nil {
			var rows map[int64]dartRecord
			if json.Unmarshal(b, &rows) == nil && rows != nil {
				h.records = rows
			} else {
				log.Print("invalid Black Gull scores, keeping original file")
				h.file = ""
			}
		} else if !os.IsNotExist(err) {
			log.Print(err)
			h.file = ""
		}
	}
	return h
}
func (h *dartHall) save() {
	if h.file == "" {
		return
	}
	b, err := json.Marshal(h.records)
	if err == nil {
		err = os.MkdirAll(filepath.Dir(h.file), 0700)
	}
	if err == nil {
		err = os.WriteFile(h.file+".tmp", b, 0600)
	}
	if err == nil {
		err = os.Rename(h.file+".tmp", h.file)
	}
	if err != nil {
		log.Printf("saving Black Gull scores: %v", err)
	}
}
func dartScore(data uint32) dartHit {
	x, y := float64(int16(data))/10000, float64(int16(data>>16))/10000
	hit := dartHit{X: x, Y: y}
	r := math.Hypot(x, y) * 170
	switch {
	case r > 170:
		hit.Label = "Miss"
	case r <= 6.35:
		hit.Points = 50
		hit.Label = "Bull"
	case r <= 15.9:
		hit.Points = 25
		hit.Label = "25"
	default:
		sector := [20]int{20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5}
		n := sector[(int(math.Floor(math.Atan2(x, -y)*10/math.Pi+.5))+20)%20]
		hit.Points = n
		if r >= 162 {
			hit.Points *= 2
			hit.Label = "D"
		} else if r >= 99 && r <= 107 {
			hit.Points *= 3
			hit.Label = "T"
		}
		hit.Label += strconv.Itoa(n)
	}
	return hit
}
func (h *dartHall) win(g *dartRound, winner int, reason string, now int64) {
	for i, p := range g.Players {
		id := h.ids[p.GID]
		r := h.records[id]
		r.Name = p.Name
		if i == winner {
			r.Wins++
		} else {
			r.Losses++
		}
		h.records[id] = r
	}
	g.Result = g.Players[winner].Name + " wins" + reason
	g.due = now + 12000
	h.save()
}
func (h *dartHall) leave(room int, gid uint32, now int64) {
	if open := h.openings[room]; open != nil && open.host.GID == gid {
		h.openings[room] = nil
	}
	// Ending a run also withdraws consent to any outstanding challenge.
	if v := h.invites[room]; v != nil && (v.From == gid || v.To == gid) {
		h.invites[room] = nil
	}
	g := h.games[room]
	if g == nil || g.Result != "" {
		return
	}
	for i, p := range g.Players {
		if p.GID != gid {
			continue
		}
		if len(g.Players) == 2 && g.Count > 0 {
			h.win(g, 1-i, " by forfeit", now)
		} else {
			h.games[room] = nil
		}
		return
	}
}
func (h *dartHall) duel(room int, first, second dartPlayer, now int64) {
	h.games[room] = &dartRound{Players: []dartPlayer{first, second}, Scores: [2]int{dartLegStart, dartLegStart}, due: now + 90000}
	h.invites[room] = nil
	h.openings[room] = nil
}
func (h *dartHall) command(gid uint32, kind byte, data uint32, now int64) {
	room, ok := h.rooms[gid]
	if !ok || h.people[gid].Seated {
		return
	}
	g, v, p := h.games[room], h.invites[room], h.people[gid]
	// Like opting into free PvP, the host advertises willingness to play.
	// A join names the host the visitor actually saw on this board.
	if open := h.openings[room]; open != nil {
		if now >= open.expires {
			h.openings[room] = nil
		} else {
			switch kind {
			case dartJoin:
				if gid != data && data == open.host.GID {
					h.duel(room, open.host, p, now)
				}
			case dartLeave:
				h.leave(room, gid, now)
			}
			return
		}
	}
	free := g == nil || g.Result != ""
	switch kind {
	case dartHost:
		if free && v == nil && data == 0 {
			h.games[room] = nil
			h.openings[room] = &dartOpening{host: p, expires: now + 60000}
		}
	case dartSolo:
		if free && v == nil {
			h.games[room] = &dartRound{Players: []dartPlayer{p}, due: now + 90000}
		}
	case dartInvite:
		if rival, ok := h.people[data]; ok && !rival.Seated && gid != data && h.rooms[data] == room && v == nil && (free || len(g.Players) == 1 && (g.Players[0].GID == data || g.Players[0].GID == gid)) {
			h.invites[room] = &dartInviteRow{gid, data, now + 30000}
		}
	case dartDecline:
		if v != nil && (v.To == gid || v.From == gid) {
			h.invites[room] = nil
		}
	case dartAccept:
		if v != nil && v.To == gid && v.From == data && v.expires > now {
			h.duel(room, h.people[v.From], p, now)
		}
	case dartLeave:
		h.leave(room, gid, now)
	case dartThrow:
		if free || g.Players[g.Turn].GID != gid || now < g.ready || now >= g.due {
			return
		}
		if g.LegWon || len(g.Hits) == 3 || g.Thrower != gid || g.Visit < 0 {
			g.LegWon = false
			g.Hits = nil
			g.Visit = 0
		}
		hit := dartScore(data)
		g.Hits = append(g.Hits, hit)
		g.Visit += hit.Points
		h.serial++
		g.Serial = h.serial
		g.Thrower = gid
		g.Count++
		g.ready = now + 1200
		g.due = now + 90000
		id := h.ids[gid]
		r := h.records[id]
		r.Name = p.Name
		solo := len(g.Players) == 1
		win, bust := false, false
		if solo {
			g.Scores[0] += hit.Points
		} else {
			left := g.Scores[g.Turn] - hit.Points
			win = left == 0 && (hit.Label == "Bull" || hit.Label[0] == 'D')
			bust = left < 2 && !win
			if bust {
				g.Scores[g.Turn] += g.Visit - hit.Points
				g.Visit = -1
			} else {
				g.Scores[g.Turn] = left
			}
		}
		if len(g.Hits) == 3 && g.Visit == 69 && !r.Secret {
			r.Secret = true
			h.records[id] = r
			h.save()
		}
		if solo && g.Count == 20 {
			if !r.Finished || g.Scores[0] > r.Best {
				r.Best = g.Scores[0]
				r.Finished = true
				h.records[id] = r
				h.save()
			}
			g.Result = p.Name + " · " + strconv.Itoa(g.Scores[0]) + " in 20 darts"
			g.due = now + 12000
		} else if win {
			g.Legs[g.Turn]++
			if g.Legs[g.Turn] == 2 {
				h.win(g, g.Turn, " 2-"+strconv.Itoa(g.Legs[1-g.Turn]), now)
			} else {
				// Keep the checkout visible until the next accepted dart, even
				// when the winner is also due to open the next leg.
				g.LegWon = true
				g.Scores = [2]int{dartLegStart, dartLegStart}
				g.Turn = (g.Legs[0] + g.Legs[1]) % 2
				g.ready = now + 2200
			}
		} else if !solo && (bust || len(g.Hits) == 3) {
			g.Turn = 1 - g.Turn
			g.ready = now + 2200
		}
	}
}

func (h *dartHall) boards() (solo, pvp []dartRecord) {
	for _, r := range h.records {
		public := dartRecord{Name: r.Name, Best: r.Best, Wins: r.Wins, Losses: r.Losses}
		if r.Finished {
			solo = append(solo, public)
		}
		if r.Wins+r.Losses > 0 {
			pvp = append(pvp, public)
		}
	}
	sort.Slice(solo, func(i, j int) bool {
		a, b := solo[i], solo[j]
		if a.Best != b.Best {
			return a.Best > b.Best
		}
		return a.Name < b.Name
	})
	sort.Slice(pvp, func(i, j int) bool {
		a, b := pvp[i], pvp[j]
		if a.Wins != b.Wins {
			return a.Wins > b.Wins
		}
		if a.Losses != b.Losses {
			return a.Losses < b.Losses
		}
		return a.Name < b.Name
	})
	return solo[:min(len(solo), 10)], pvp[:min(len(pvp), 10)]
}
func (h *dartHall) publish(division string, now int64, rooms map[uint32]int, people map[uint32]dartPlayer, ids map[uint32]int64) (out []simulation.DivisionFrames) {
	for i, g := range h.games {
		present := func(id uint32) bool {
			person, ok := people[id]
			return ok && !person.Seated && rooms[id] == i && ids[id] == h.ids[id]
		}
		if open := h.openings[i]; open != nil && (now >= open.expires || !present(open.host.GID)) {
			h.openings[i] = nil
		}
		if v := h.invites[i]; v != nil && (now >= v.expires || !present(v.From) || !present(v.To)) {
			h.invites[i] = nil
		}
		if g == nil {
			continue
		}
		if g.Result != "" {
			if now >= g.due {
				h.games[i] = nil
			}
			continue
		}
		if !present(g.Players[0].GID) && (len(g.Players) == 1 || !present(g.Players[1].GID)) {
			h.games[i] = nil
			continue
		}
		// Resolve departures before the turn clock. Otherwise a disconnected
		// opponent can win on the deadline depending on their seat.
		if !present(g.Players[0].GID) {
			h.leave(i, g.Players[0].GID, now)
		} else if len(g.Players) == 2 && !present(g.Players[1].GID) {
			h.leave(i, g.Players[1].GID, now)
		} else if now >= g.due {
			h.leave(i, g.Players[g.Turn].GID, now)
		}
	}
	h.people, h.rooms, h.ids = people, rooms, ids
	send := func(id int64, b []byte) {
		out = append(out, simulation.DivisionFrames{DivisionID: division, OnlyCharacterID: id, Frames: []simulation.Frame{{Opcode: dartOpcode, Payload: b}}})
	}
	next := map[int64]string{}
	if len(rooms) > 0 {
		solo, pvp := h.boards()
		var players [2][]dartPlayer
		for gid, i := range rooms {
			players[i] = append(players[i], people[gid])
		}
		for i := range players {
			sort.Slice(players[i], func(a, b int) bool { return players[i][a].GID < players[i][b].GID })
		}
		for gid, i := range rooms {
			id := ids[gid]
			state := dartState{Room: i, People: players[i], Game: h.games[i], Invite: h.invites[i], Solo: solo, Pvp: pvp, Mine: h.records[id]}
			if open := h.openings[i]; open != nil {
				state.Host = &open.host
				state.Deadline = open.expires
			} else if v := state.Invite; v != nil && (v.From == gid || v.To == gid) {
				state.Deadline = v.expires
			} else if g := state.Game; g != nil && g.Result == "" {
				state.Deadline = g.due
			}
			b, err := json.Marshal(state)
			if err != nil {
				continue
			}
			next[id] = string(b)
			if next[id] != h.sent[id] {
				send(id, b)
			}
		}
	}
	for id := range h.sent {
		if _, ok := next[id]; !ok {
			send(id, []byte("null"))
		}
	}
	h.sent = next
	return
}
