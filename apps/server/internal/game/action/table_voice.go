// Port-only, custom. SRO_FERRY_BOATS tavern, protected by the division lock.
package action

import (
	"encoding/binary"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	voiceReport  = 0xe1
	voiceOpcode  = 0x3fea
	voiceSamples = 1024 // 64 ms of 16 kHz, logarithmic 8-bit mono
)

type tableVoice map[uint32]*talker
type talker struct {
	sender     patron
	next, last int64
	blocks     [][]byte
}

func voiceTable(seat int) int {
	if seat >= 22 && seat <= 29 {
		return 11
	}
	if seat < 0 || seat >= 22 {
		return -1
	}
	return seat / 2
}

// Allow a short burst for network jitter, never accumulate delayed speech.
func (v *tableVoice) enqueue(p patron, audio []byte, now int64) {
	if len(audio) != voiceSamples || voiceTable(p.seat) < 0 {
		return
	}
	if *v == nil {
		*v = make(tableVoice)
	}
	s := (*v)[p.gid]
	if s == nil || s.sender != p {
		s = &talker{sender: p}
		(*v)[p.gid] = s
	}
	if s.next > now+192 || len(s.blocks) >= 5 {
		return
	}
	s.next = max(now, s.next) + 64
	s.last = now
	b := make([]byte, 5+voiceSamples)
	binary.LittleEndian.PutUint32(b, p.gid)
	b[4] = byte(voiceTable(p.seat))
	copy(b[5:], audio)
	s.blocks = append(s.blocks, b)
}

// Re-check both ends on publication. No proximity broadcast, echo or history.
func (v tableVoice) flush(division string, now int64, diners map[uint32]patron) (out []simulation.DivisionFrames) {
	for gid, s := range v {
		if diners[gid] != s.sender || now-s.last > 320 {
			delete(v, gid)
			continue
		}
		if len(s.blocks) == 0 {
			continue
		}
		frames := make([]simulation.Frame, len(s.blocks))
		for i, b := range s.blocks {
			frames[i] = simulation.Frame{Opcode: voiceOpcode, Payload: b}
		}
		s.blocks = nil
		for _, p := range diners {
			if p.id != s.sender.id && voiceTable(p.seat) == voiceTable(s.sender.seat) {
				out = append(out, simulation.DivisionFrames{DivisionID: division, OnlyCharacterID: p.id, Frames: frames})
			}
		}
	}
	return
}
