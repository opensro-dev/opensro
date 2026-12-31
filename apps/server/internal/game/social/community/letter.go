package community

import (
	"fmt"
	"strings"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/restriction"
	"opensro.online/server/internal/transport"
)

// The letter (memo) lane: 0x7261 send, 0x73F2 read-fetch, 0x70CC delete
// over the authority store's memos table (enterworld.LetterStore). All
// wire layouts are pinned from the client folds cited in wire.go. A send
// refusal the sender's client cannot gate itself (unknown or
// delete-pending receiver, full mailbox, generic delivery failure) is
// answered with the 0xB261 result-2 code the client's category-0x14
// notice table prints; refusals the client's own composer already
// reports before the wire (empty fields, edit caps, the job-alias lead)
// stay silent.
//
// Index contract: the u8 wire index is the mailbox slice position. The
// seed (0xB3CD), the live push (0x3F9A case 8, a tail append on both
// sides), the read answer and the delete ack all keep the server list
// and the client's ced160+0x24c list aligned move for move, so the index
// never needs a stable id column.

// PackLetterReceiveTime composes the packed receive-time dword the
// client's CIFLetterSlot_SetRecord decode reads (record +0x3c): bits 0..5 the
// two-digit year, 6..9 the month, 10..14 the day, 15..19 the hour,
// 20..25 the minute. The year field is 6 bits, so years past 2063 alias
// - exactly what the native field does; the client renders it %0.2d.
func PackLetterReceiveTime(t time.Time) uint32 {
	year := uint32(t.Year()%100) & 0x3f
	month := uint32(t.Month()) & 0xf
	day := uint32(t.Day()) & 0x1f
	hour := uint32(t.Hour()) & 0x1f
	minute := uint32(t.Minute()) & 0x3f
	return year | month<<6 | day<<10 | hour<<15 | minute<<20
}

// letterJobAliasLead is the job-alias lead character the client's own
// composer blocks before the wire (client NetClient_Send7261
// against L"*"): a frame carrying it bypassed the client gate and
// is refused.
const letterJobAliasLead = "*"

// LetterSendOutcome is one handled 0x7261 request. AckPayload is the
// 0xB261 body for the SENDER - the result-1 ack on delivery, or the
// result-2 refusal body when the refusal is the sender's to see;
// RecipientPushPayload is the 0x3F9A case-8 body for the RECIPIENT's
// live session when one exists (the hub adapter resolves it - never
// inside the store door). A refusal the client's own composer already
// reports leaves AckPayload nil and the wire silent.
type LetterSendOutcome struct {
	AckPayload           []byte
	RecipientName        string
	RecipientPushPayload []byte
	Refusal              string
}

func refusedLetterSend(reason string) LetterSendOutcome {
	return LetterSendOutcome{Refusal: reason}
}

// refusedLetterSendAnswered is a refusal the sender's client cannot
// gate itself: the reason stays in Refusal for the log, and AckPayload
// carries the 0xB261 result-2 body naming the client's notice row.
func refusedLetterSendAnswered(reason string, code uint8) LetterSendOutcome {
	outcome := refusedLetterSend(reason)
	outcome.AckPayload = EncodeLetterSendRefusalB261(code)
	return outcome
}

// HandleLetterSend applies one decoded 0x7261 request: resolve the
// receiver character through the store (never a session), append the
// letter to THEIR mailbox through the letter door, and ack the sender
// with the pinned 0xB261 success byte. Refusals mirror the client's own
// gates (empty fields, the 0xc/0x100 edit caps, the job-alias lead) and
// stay silent; the server-side truths the client cannot know (unknown
// receiver, delete-pending receiver, the mailbox cap, a failed
// delivery) are answered with their 0xB261 result-2 codes instead.
func HandleLetterSend(deps Dependencies, divisionID string, sender *enterworld.Character, payload []byte, now time.Time) LetterSendOutcome {
	if sender == nil {
		return refusedLetterSend("characterNotFound")
	}
	letters := deps.LetterAuthority()
	if letters == nil {
		return refusedLetterSend("no letter store wired")
	}
	request, err := DecodeLetterSendRequest(payload)
	if err != nil {
		return refusedLetterSend(err.Error())
	}
	if request.Receiver == "" {
		return refusedLetterSend("receiver is empty")
	}
	if request.Body == "" {
		return refusedLetterSend("body is empty")
	}
	if strings.HasPrefix(request.Receiver, letterJobAliasLead) {
		// The client's own composer never puts a job-alias receiver on
		// the wire (UIIT_MSG_MEMO_NOTUSE_JOB); reaching here is a bypass.
		return refusedLetterSend("job-alias receiver bypassed the client gate")
	}
	if len(request.Receiver) > LetterReceiverMaxBytes {
		return refusedLetterSend(fmt.Sprintf("receiver %d bytes exceeds the client edit cap %d", len(request.Receiver), LetterReceiverMaxBytes))
	}
	if len(request.Body) > LetterBodyMaxBytes {
		return refusedLetterSend(fmt.Sprintf("body %d bytes exceeds the client edit cap %d", len(request.Body), LetterBodyMaxBytes))
	}

	var receiver *enterworld.Character
	for _, candidate := range deps.CharactersForDivision(divisionID) {
		if candidate != nil && strings.EqualFold(candidate.Name, request.Receiver) {
			receiver = candidate
			break
		}
	}
	if receiver == nil {
		return refusedLetterSendAnswered(fmt.Sprintf("receiver %q not found in division %s", request.Receiver, divisionID), LetterSendRefusalUnknownUser)
	}
	var senderSnapshot, receiverSnapshot *enterworld.Character
	deps.Read(divisionID, func() {
		senderSnapshot = sender.Snapshot()
		receiverSnapshot = receiver.Snapshot()
	})
	if senderSnapshot == nil || senderSnapshot.DeletePending {
		// Inference: the client's letter rows give a delete-pending
		// SENDER no code of its own (the composer is his own client);
		// the generic send-error row carries the refusal.
		return refusedLetterSendAnswered("deletePending", LetterSendRefusalSendError)
	}
	if receiverSnapshot == nil || receiverSnapshot.DeletePending {
		// A delete-pending receiver is indistinguishable from an
		// unknown one on the sender's side of the wire: the
		// unknown-user row answers both.
		return refusedLetterSendAnswered(fmt.Sprintf("receiver %q is delete-pending", receiver.Name), LetterSendRefusalUnknownUser)
	}

	letter := enterworld.LetterRecord{
		Sender:            sender.Name,
		SenderModelRefID:  deps.CharacterModelRef(senderSnapshot),
		PackedReceiveTime: PackLetterReceiveTime(now),
		ReadFlag:          0,
		Body:              request.Body,
	}
	switch letters.DeliverLetter(
		divisionID,
		sender.ID,
		receiver.ID,
		LetterMailboxMaxCount,
		letter,
	) {
	case enterworld.LetterDeliveryDone:
	case enterworld.LetterDeliveryMailboxFull:
		return refusedLetterSendAnswered(fmt.Sprintf(
			"delivery to %q refused: mailbox full", receiver.Name,
		), LetterSendRefusalMailboxFull)
	default:
		return refusedLetterSendAnswered(fmt.Sprintf(
			"delivery to %q refused inside the authority door (character unavailable)",
			receiver.Name,
		), LetterSendRefusalSendError)
	}
	outcome := LetterSendOutcome{}
	outcome.AckPayload = EncodeLetterSendAckB261()
	outcome.RecipientName = receiver.Name
	outcome.RecipientPushPayload = EncodeLetterReceivedEvent3F9A(letter.Sender, letter.SenderModelRefID, letter.PackedReceiveTime)
	return outcome
}

// LetterAnswerOutcome is one handled 0x73F2 or 0x70CC request: the
// pinned result-1 answer body, or a refusal - silent for a read, answered
// with result 2 for a delete.
type LetterAnswerOutcome struct {
	AnswerPayload []byte
	Refusal       string
}

func refusedLetterAnswer(reason string) LetterAnswerOutcome {
	return LetterAnswerOutcome{Refusal: reason}
}

// HandleLetterReadFetch applies one decoded 0x73F2 request: answer the
// 0xB3F2 result-1 body for the index-th letter and flip the persisted
// read flag when it was unread - the same 0-check the client's own
// CharacterDependentData_StoreLetterBodyAndMarkRead store performs on
// its side of the flip.
func HandleLetterReadFetch(deps Dependencies, divisionID string, character *enterworld.Character, payload []byte) LetterAnswerOutcome {
	if character == nil {
		return refusedLetterAnswer("characterNotFound")
	}
	letters := deps.LetterAuthority()
	if letters == nil {
		return refusedLetterAnswer("no letter store wired")
	}
	index, err := DecodeLetterIndexRequest(payload)
	if err != nil {
		return refusedLetterAnswer(err.Error())
	}
	outcome := LetterAnswerOutcome{}
	updated := letters.UpdateMailbox(divisionID, character.ID, "letter-read", func(mailbox []enterworld.LetterRecord) ([]enterworld.LetterRecord, bool) {
		if int(index) >= len(mailbox) {
			outcome.Refusal = fmt.Sprintf("index %d out of range (%d letter(s))", index, len(mailbox))
			return mailbox, false
		}
		changed := mailbox[index].ReadFlag == 0
		if mailbox[index].ReadFlag == 0 {
			mailbox[index].ReadFlag = 1
		}
		outcome.AnswerPayload = EncodeLetterReadBodyB3F2(index, mailbox[index].Body)
		return mailbox, changed
	})
	if !updated && outcome.AnswerPayload == nil && outcome.Refusal == "" {
		outcome.Refusal = "character unavailable inside the mailbox authority door"
	}
	return outcome
}

/*
================
refusedLetterDelete
================
*/
func refusedLetterDelete(reason string) LetterAnswerOutcome {
	return LetterAnswerOutcome{Refusal: reason, AnswerPayload: EncodeLetterDeleteRefusalB0CC()}
}

/*
================
HandleLetterDelete

Applies one decoded 0x70CC request: removes the index-th letter from the
persisted mailbox and answers the pinned 0xB0CC result-1 ack. The client
erases at the same index, so the two lists stay aligned.

Every request is answered, a refused one with result 2: the client holds
its next index until it knows whether this delete moved the list.
================
*/
func HandleLetterDelete(deps Dependencies, divisionID string, character *enterworld.Character, payload []byte) LetterAnswerOutcome {
	if character == nil {
		return refusedLetterDelete("characterNotFound")
	}
	letters := deps.LetterAuthority()
	if letters == nil {
		return refusedLetterDelete("no letter store wired")
	}
	index, err := DecodeLetterIndexRequest(payload)
	if err != nil {
		return refusedLetterDelete(err.Error())
	}
	refusal := "the mailbox authority door refused the change"
	updated := letters.UpdateMailbox(divisionID, character.ID, "letter-delete", func(mailbox []enterworld.LetterRecord) ([]enterworld.LetterRecord, bool) {
		if int(index) >= len(mailbox) {
			refusal = fmt.Sprintf("index %d out of range (%d letter(s))", index, len(mailbox))
			return mailbox, false
		}
		next := make([]enterworld.LetterRecord, 0, len(mailbox)-1)
		next = append(next, mailbox[:index]...)
		next = append(next, mailbox[index+1:]...)
		return next, true
	})
	if !updated {
		return refusedLetterDelete(refusal)
	}
	return LetterAnswerOutcome{AnswerPayload: EncodeLetterDeleteAckB0CC(index)}
}

// MailboxListEntries projects a persisted mailbox onto the 0xB3CD
// result-1 rows (the body stays server-side until a 0x73F2 fetch).
func MailboxListEntries(mailbox []enterworld.LetterRecord) []LetterListEntry {
	out := make([]LetterListEntry, 0, len(mailbox))
	for _, letter := range mailbox {
		out = append(out, LetterListEntry{
			Sender:            letter.Sender,
			SenderModelRefID:  letter.SenderModelRefID,
			PackedReceiveTime: letter.PackedReceiveTime,
			ReadFlag:          letter.ReadFlag,
		})
	}
	return out
}

// RegisterLetter wires the letter lane onto the hub: 0x7261 send, 0x73F2
// read-fetch, 0x70CC delete (replacing their silent-refuse stubs). Wired
// from wiring.go with the SAME deps pointer every other lane retains.
// A refusal logs its reason; a send refusal the sender's client cannot
// gate itself also answers its pinned 0xB261 result-2 body, a refused
// delete answers 0xB0CC result 2, the rest stay silent. Success answers with the pinned 0xB261/0xB3F2/0xB0CC
// result-1 bodies. The
// send handler additionally pushes the pinned 0x3F9A case-8 event to the
// RECIPIENT's live session when presence resolves one - AFTER the mailbox
// door returned (never inside the store lock), in the order the letters
// were stored (mailroom.go); an offline recipient is served by their next
// enter-world's 0xB3CD seed.
func RegisterLetter(hub *transport.Hub, deps Dependencies, presence Presence) *Mailroom {
	room := &Mailroom{deps: deps, presence: presence}
	hub.Handle(OpLetterSendRequest, func(s *transport.Session, opcode uint16, payload []byte) {
		sender, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("community: 0x%04X from unbound session %d discarded", opcode, s.ID)
			return
		}
		// A chat-blocked sender's letter dies here after the restriction
		// notice: the native letter gate drops it before the mailbox.
		if restriction.Report(s, transport.CommandRestrictionChat) {
			return
		}
		room.mu.Lock()
		defer room.mu.Unlock()
		outcome := HandleLetterSend(deps, divisionID, sender, payload, time.Now())
		if outcome.Refusal != "" {
			if outcome.AckPayload != nil {
				_ = s.Send(OpLetterSendAckAnswer, outcome.AckPayload)
			}
			log.Debugf("community: 0x7261 (letter-send) refused for %s: %s", sender.Name, outcome.Refusal)
			return
		}
		_ = s.Send(OpLetterSendAckAnswer, outcome.AckPayload)
		room.notify(divisionID, outcome.RecipientName, outcome.RecipientPushPayload)
		log.Debugf("community: letter from %s delivered to %s's mailbox", sender.Name, outcome.RecipientName)
	})
	hub.Handle(OpGroupLetterSendRequest, func(s *transport.Session, opcode uint16, payload []byte) {
		sender, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("community: 0x%04X from unbound session %d discarded", opcode, s.ID)
			return
		}
		// The group letter takes the same chat gate as the single
		// letter: a chat-blocked sender's request dies here after
		// the restriction notice.
		if restriction.Report(s, transport.CommandRestrictionChat) {
			return
		}
		room.mu.Lock()
		defer room.mu.Unlock()
		outcome := HandleGroupLetterSend(deps, divisionID, sender, payload, time.Now())
		if outcome.Refusal != "" {
			if outcome.AckPayload != nil {
				_ = s.Send(OpGroupLetterSendAnswer, outcome.AckPayload)
			}
			log.Debugf("community: 0x7600 (group-letter-send) refused for %s: %s", sender.Name, outcome.Refusal)
			return
		}
		_ = s.Send(OpGroupLetterSendAnswer, outcome.AckPayload)
		for _, delivery := range outcome.Deliveries {
			room.notify(divisionID, delivery.RecipientName, delivery.PushPayload)
		}
		log.Debugf("community: group letter from %s delivered to %d mailbox(es)", sender.Name, len(outcome.Deliveries))
	})
	hub.Handle(OpLetterReadFetchRequest, func(s *transport.Session, opcode uint16, payload []byte) {
		character, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("community: 0x%04X from unbound session %d discarded", opcode, s.ID)
			return
		}
		outcome := HandleLetterReadFetch(deps, divisionID, character, payload)
		if outcome.Refusal != "" {
			log.Debugf("community: 0x73F2 (letter-read-fetch) refused for %s: %s", character.Name, outcome.Refusal)
			return
		}
		_ = s.Send(OpLetterReadBodyAnswer, outcome.AnswerPayload)
	})
	hub.Handle(OpLetterDeleteRequest, func(s *transport.Session, opcode uint16, payload []byte) {
		character, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("community: 0x%04X from unbound session %d discarded", opcode, s.ID)
			return
		}
		outcome := HandleLetterDelete(deps, divisionID, character, payload)
		if outcome.Refusal != "" {
			log.Debugf("community: 0x70CC (letter-delete) refused for %s: %s", character.Name, outcome.Refusal)
		}
		_ = s.Send(OpLetterDeleteAckAnswer, outcome.AnswerPayload)
	})
	return room
}
