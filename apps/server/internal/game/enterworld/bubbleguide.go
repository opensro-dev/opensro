package enterworld

import (
	"encoding/binary"
	"fmt"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/transport"
)

// OpcodeBubbleGuideAck is the C->S beginner-bubble seen-state ack
// (#5735 slice 2). The payload is EXACTLY [u64le seenMask], 8 bytes:
// bit i records "the bubble for guide event article i+1 was shown".
// 0x7FDE is the next free value in the port-only 0x7FDx ask band
// (0x7FD2/7/8/A/B/C/D are taken); the opcode, the 64-bit width and the
// bootstrap key below are port carriers — no native wire is claimed
// for them. The state rides Mission.BubbleGuideStateMask (schema 76),
// a SECOND guide plane: the event-popup mask
// (Mission.EventGuideStateMask, 0x707B) is never reused for it. Like
// the 0x707B lane the handler pushes NO reply frame — the mask
// persists onto the character record and becomes visible on the next
// enter-world bootstrap (blob key bubbleGuideStateMask).
const OpcodeBubbleGuideAck uint16 = 0x7FDE

// HandleBubbleGuideAck applies the exact u64le payload to the mission
// record through the character mutation door. Extra mission fields
// (the event-popup mask included) survive the copy-then-swap; the
// mask is accepted verbatim (last write wins, no OR-merge);
// malformed payloads change nothing.
func HandleBubbleGuideAck(deps *Deps, character *Character, payload []byte, now time.Time) (uint64, error) {
	if character == nil {
		return 0, fmt.Errorf("bootstrap: bubbleGuideAck with no character")
	}
	if len(payload) != 8 {
		return 0, fmt.Errorf("bootstrap: bubbleGuideAck payload %d bytes, want exactly 8", len(payload))
	}
	mask := binary.LittleEndian.Uint64(payload)

	deps.Mutate(character, "bubbleguide-mask", func() {
		// Copy-then-swap like the 0x707B lane: aliases of the old
		// mission record (character snapshots) stay unchanged. The
		// domain publication lock nests inside the store door and
		// stays a leaf.
		domain.MutateMission(character, func(current *domain.MissionRuntime) domain.MissionRuntime {
			next := domain.MissionRuntime{}
			if current != nil {
				next = *current
			}
			mask64 := int64(mask)
			next.BubbleGuideStateMask = &mask64
			next.BubbleGuideStateMaskUpdatedAt = now.UTC().Format(EventGuideTimestampLayout)
			return next
		})
	})
	return mask, nil
}

// RegisterBubbleGuideAck registers the 0x7FDE handler: resolve the bound
// character through the session identity keys (never the client-supplied
// name), apply the mask, push nothing. Unbound sessions and malformed
// payloads drop the frame with a log line, mirroring the 0x707B lane's
// silent-refusal posture; evicted sessions never reach here (the Hub
// dispatch drops game frames for lame ducks).
func RegisterBubbleGuideAck(hub *transport.Hub, deps *Deps) {
	hub.Handle(OpcodeBubbleGuideAck, func(s *transport.Session, _ uint16, payload []byte) {
		character, _, bound := SessionCharacter(deps.Characters, s)
		if !bound {
			log.Debug("bootstrap: 0x7FDE before enter-world bind ignored")
			return
		}
		mask, err := HandleBubbleGuideAck(deps, character, payload, time.Now())
		if err != nil {
			log.Debugf("bootstrap: 0x7FDE refused for %s: %v", character.Name, err)
			return
		}
		log.Debugf("bootstrap: bubble-guide mask for %s = 0x%016X", character.Name, mask)
	})
}
