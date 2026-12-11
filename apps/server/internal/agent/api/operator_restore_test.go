/*
===========================================================================

operator_restore_test.go - a restore carries its item row on the
authenticated, durable operation lane

===========================================================================
*/
package agentapi

import (
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

// restoreRow is an item row as the item row ledger keeps it.
const restoreRow = `{"slot":13,"refObjId":42373,"codename":"ITEM_CH_RING_10_A_RARE","plus":10}`

/*
================
TestPlayerOperationsRestoreItemDispatch

restore-item needs a row and dispatches it as sent; a row on any other
action, or extra fields, is refused before anything runs.
================
*/
func TestPlayerOperationsRestoreItemDispatch(t *testing.T) {
	audit := filepath.Join(t.TempDir(), "audit.jsonl")
	var got PlayerOperation
	config := PlayerOperations{Token: strings.Repeat("k", 32), AuditPath: audit,
		Read:   func(string) (any, error) { return map[string]any{"name": "Probe"}, nil },
		Rescue: func(PlayerOperation) (any, error) { t.Fatal("restore dispatched to rescue"); return nil, nil },
		RestoreItem: func(request PlayerOperation) (any, error) {
			got = request
			return map[string]bool{"ok": true}, nil
		},
	}
	api := &API{}
	if err := api.InstallPlayerOperations(config); err != nil {
		t.Fatal(err)
	}
	operation := PlayerOperation{ID: "unique-restore-request-1234", Operator: "operator", Character: "Probe",
		Reason: "Give back the sold ring", Action: "restore-item", Row: json.RawMessage(restoreRow)}
	send := func(operation PlayerOperation) int {
		body, err := json.Marshal(operation)
		if err != nil {
			t.Fatal(err)
		}
		request := httptest.NewRequest("POST", "http://127.0.0.1:8791/internal/operations/player", strings.NewReader(string(body)))
		request.RemoteAddr = "127.0.0.1:1234"
		request.Header.Set("X-SRO-Local-Diagnostics", "1")
		request.Header.Set("Authorization", "Bearer "+config.Token)
		response := httptest.NewRecorder()
		api.operator.ServeHTTP(response, request)
		return response.Code
	}
	for _, invalid := range []PlayerOperation{
		{Action: "restore-item"},
		{Action: "restore-item", Row: json.RawMessage(restoreRow), Town: 2},
		{Action: "restore-item", Row: json.RawMessage(restoreRow), Items: []OperatorItemGrant{{Codename: "ITEM", Count: 1}}},
		{Action: "rescue", Row: json.RawMessage(restoreRow)},
		{Action: "grant-items", Row: json.RawMessage(restoreRow), Items: []OperatorItemGrant{{Codename: "ITEM", Count: 1}}},
	} {
		invalid.ID, invalid.Operator, invalid.Character, invalid.Reason = operation.ID, operation.Operator, operation.Character, operation.Reason
		if code := send(invalid); code != 400 {
			t.Fatalf("invalid restore admitted: %+v -> %d", invalid, code)
		}
	}
	if code := send(operation); code != 200 || got.Action != "restore-item" || string(got.Row) != restoreRow {
		t.Fatalf("restore %d / %+v", code, got)
	}
}
