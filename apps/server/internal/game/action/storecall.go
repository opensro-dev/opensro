/*
===========================================================================

storecall.go - the store page's questions to the shard's own program

Port-only, custom (SRO_STORE_URL, off by default; game/storecall). The request
is JSON on a control frame: {"id": <the page's number>, "body": <any JSON>}.
The body goes to the program unread, with the session character's own account
beside it, never one the browser names.

The program can take a minute, so no request waits for it: the handler starts
the question and returns, and the answer is pushed under the same number. One
question per account runs at a time, and maxStoreCalls in all; one more
answers "busy" at once.

===========================================================================
*/
package action

import (
	"bytes"
	"context"
	"encoding/json"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/storecall"
	"opensro.online/server/internal/transport"
)

// opStoreCall carries both the request and its pushed answer.
const opStoreCall uint16 = 26

const (
	storeCallVersion = 1
	// maxStoreCallBytes bounds a request.
	maxStoreCallBytes = 1024
	// maxStoreCalls is how many questions run at once on the shard.
	maxStoreCalls = 32

	storeCallBusy        = "busy"
	storeCallUnavailable = "unavailable"
)

/*
================
StoreCaller

The shard's program (game/storecall.Client).
================
*/
type StoreCaller interface {
	Call(ctx context.Context, account string, question json.RawMessage) (json.RawMessage, error)
}

/*
================
storeCallRequest
================
*/
type storeCallRequest struct {
	ID   uint32          `json:"id"`
	Body json.RawMessage `json:"body"`
}

/*
================
storeCallAnswer
================
*/
type storeCallAnswer struct {
	Version int             `json:"version"`
	ID      uint32          `json:"id"`
	Error   string          `json:"error,omitempty"`
	Body    json.RawMessage `json:"body,omitempty"`
}

/*
================
registerStoreCall
================
*/
func (rt *Runtime) registerStoreCall(hub *transport.Hub) {
	hub.Handle(opStoreCall, rt.hubHandler(hub, rt.HandleStoreCall))
}

/*
================
HandleStoreCall

Admits the question and asks it beside the game: no lock is held, and the
answer finds the character's session when it comes, or nobody.
================
*/
func (rt *Runtime) HandleStoreCall(division string, character *enterworld.Character, payload []byte) OpResult {
	request, ok := decodeStoreCall(payload)
	if !ok || character == nil || character.AccountID == "" || rt.PushCharacterFrames == nil {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	account, name := character.AccountID, character.Name
	if rt.StoreCaller == nil {
		return OpResult{Frames: []wire.Frame{storeCallFrame(storeCallAnswer{ID: request.ID, Error: storeCallUnavailable})}}
	}
	if !rt.takeStoreCall(account) {
		return OpResult{Frames: []wire.Frame{storeCallFrame(storeCallAnswer{ID: request.ID, Error: storeCallBusy})}}
	}
	go func() {
		defer rt.storeCalls.Delete(account)
		defer rt.storeCallCount.Add(-1)
		ctx, cancel := context.WithTimeout(context.Background(), storecall.Timeout)
		defer cancel()
		answer := rt.askStore(ctx, account, request)
		if rt.accountHolds(division, name, account) {
			rt.PushCharacterFrames(division, name, []wire.Frame{storeCallFrame(answer)})
		}
	}()
	return OpResult{}
}

/*
================
accountHolds

Whether the character of that name is still the account's: a name can change
hands while its question runs, and the answer is for its player alone.
================
*/
func (rt *Runtime) accountHolds(division, name, account string) bool {
	holds := false
	rt.deps.Read(division, func() {
		holder := rt.findCharacter(division, name)
		holds = holder != nil && holder.AccountID == account
	})
	return holds
}

/*
================
decodeStoreCall
================
*/
func decodeStoreCall(payload []byte) (storeCallRequest, bool) {
	var request storeCallRequest
	if len(payload) == 0 || len(payload) > maxStoreCallBytes {
		return request, false
	}
	decoder := json.NewDecoder(bytes.NewReader(payload))
	decoder.DisallowUnknownFields()
	err := decoder.Decode(&request)
	return request, err == nil && len(request.Body) > 0
}

/*
================
takeStoreCall

Claims the account's one question and a place among the shard's.
================
*/
func (rt *Runtime) takeStoreCall(account string) bool {
	if _, running := rt.storeCalls.LoadOrStore(account, true); running {
		return false
	}
	if rt.storeCallCount.Add(1) > maxStoreCalls {
		rt.storeCallCount.Add(-1)
		rt.storeCalls.Delete(account)
		return false
	}
	return true
}

/*
================
askStore
================
*/
func (rt *Runtime) askStore(ctx context.Context, account string, request storeCallRequest) storeCallAnswer {
	body, err := rt.StoreCaller.Call(ctx, account, request.Body)
	if err != nil {
		log.WithError(err).WithField("account", account).Warn("store call: no answer for the player")
		return storeCallAnswer{ID: request.ID, Error: storeCallUnavailable}
	}
	return storeCallAnswer{ID: request.ID, Body: body}
}

/*
================
storeCallFrame

The body is valid JSON (storecall.Client), so an answer always encodes.
================
*/
func storeCallFrame(answer storeCallAnswer) wire.Frame {
	answer.Version = storeCallVersion
	payload, _ := json.Marshal(answer)
	return wire.Frame{Opcode: opStoreCall, Payload: payload}
}
