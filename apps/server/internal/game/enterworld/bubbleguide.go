/*
===========================================================================

bubbleguide.go - the beginner bubble's seen-article ack (0x7FDE)

Port-only lane (#5735 slice 2): the client reports which guide event
articles' bubbles it has shown, and the server keeps that mask on the
character so the next enter-world bootstrap can send it back.

===========================================================================
*/

package enterworld

import (
	"encoding/binary"
	"fmt"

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
// for them. The state rides the top-level Character.BubbleGuideStateMask
// (schema 74), a SECOND guide plane: the event-popup mask
// (Mission.EventGuideStateMask, 0x707B) is never reused for it. Like
// the 0x707B lane the handler pushes NO reply frame — the mask
// persists onto the character record and becomes visible on the next
// enter-world bootstrap (blob key bubbleGuideStateMask).
const OpcodeBubbleGuideAck uint16 = 0x7FDE

// bubbleGuideAckBytes is the ack's exact payload size: one u64le mask.
const bubbleGuideAckBytes = 8

// bubbleGuideArticleCount is the number of event articles the shipped
// guide holds (gameguidedata.txt, the slice-1 check on #5810): the mask
// keeps only these bits, so a stray or hostile client cannot store a
// value the browser's JSON number would read back wrong (2^53).
const bubbleGuideArticleCount = 21

// bubbleGuideArticleBits masks a mask down to the guide's articles.
const bubbleGuideArticleBits uint64 = 1<<bubbleGuideArticleCount - 1

/*
================
HandleBubbleGuideAck

Applies the exact u64le payload to Character.BubbleGuideStateMask
through the character mutation door, keeping only the guide's article
bits. The mask is accepted as sent otherwise (last write wins, no
OR-merge); malformed payloads change nothing.
================
*/
func HandleBubbleGuideAck(deps *Deps, character *Character, payload []byte) (uint64, error) {
	if character == nil {
		return 0, fmt.Errorf("bootstrap: bubbleGuideAck with no character")
	}
	if len(payload) != bubbleGuideAckBytes {
		return 0, fmt.Errorf("bootstrap: bubbleGuideAck payload %d bytes, want exactly %d", len(payload), bubbleGuideAckBytes)
	}
	mask := binary.LittleEndian.Uint64(payload) & bubbleGuideArticleBits
	deps.Mutate(character, "bubbleguide-mask", func() {
		domain.SetBubbleGuideStateMask(character, mask)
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
		mask, err := HandleBubbleGuideAck(deps, character, payload)
		if err != nil {
			log.Debugf("bootstrap: 0x7FDE refused for %s: %v", character.Name, err)
			return
		}
		log.Debugf("bootstrap: bubble-guide mask for %s = 0x%016X", character.Name, mask)
	})
}
