/*
===========================================================================

operator_remove_test.go - removals use the authenticated, durable operation lane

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

/*
================
TestPlayerOperationsRemoveItemDispatch
================
*/
func TestPlayerOperationsRemoveItemDispatch(t *testing.T) {
	audit := filepath.Join(t.TempDir(), "audit.jsonl")
	var got PlayerOperation
	config := PlayerOperations{Token: strings.Repeat("k", 32), AuditPath: audit,
		Read:   func(string) (any, error) { return map[string]any{"name": "Probe"}, nil },
		Rescue: func(PlayerOperation) (any, error) { t.Fatal("removal dispatched to rescue"); return nil, nil },
		RemoveItem: func(request PlayerOperation) (any, error) {
			got = request
			return map[string]bool{"ok": true}, nil
		},
	}
	api := &API{}
	if err := api.InstallPlayerOperations(config); err != nil {
		t.Fatal(err)
	}
	operation := PlayerOperation{ID: "unique-remove-request-1234", Operator: "operator", Character: "Probe",
		Reason: "Clear the stuck bound item", Action: "remove-item", Slot: 20}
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
		{Action: "remove-item", Town: 2, Slot: 20},
		{Action: "remove-item", Slot: 20, Items: []OperatorItemGrant{{Codename: "ITEM", Count: 1}}},
		{Action: "remove-item", Slot: 300},
		{Action: "rescue", Slot: 20},
		{Action: "grant-items", Slot: 20, Items: []OperatorItemGrant{{Codename: "ITEM", Count: 1}}},
	} {
		invalid.ID, invalid.Operator, invalid.Character, invalid.Reason = operation.ID, operation.Operator, operation.Character, operation.Reason
		if code := send(invalid); code != 400 {
			t.Fatalf("invalid removal admitted: %+v -> %d", invalid, code)
		}
	}
	if code := send(operation); code != 200 || got.Slot != 20 || got.Action != "remove-item" {
		t.Fatalf("removal %d / %+v", code, got)
	}
}
