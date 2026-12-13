package transport

import "testing"

func TestReportProofRequiresLiveMatchingWorldAndIsSingleUse(t *testing.T) {
	const digest = "f16d05ec6b29248d2c61adb1e9263f78e4f7bace1b955014a2d17872cfe4064d"
	const proof = "42.1.fef777584abe60c1b8078e52805ef3ad12e637bfb05c11504efecf2b26235d77"
	h := &Hub{}
	var key [ResumeTokenLen]byte
	for i := range key {
		key[i] = byte(i)
	}
	s := &Session{hub: h, ID: 42, resumeToken: key}
	h.sessions = map[uint64]*Session{42: s}
	s.BindAdmissionIdentity("player", "alpha")
	s.player.divisionID, s.player.characterName = "alpha", "Cleric"
	assert := func(account, shard, hash, input string, want bool) {
		t.Helper()
		name, ok := h.AcceptReport(account, shard, hash, input)
		if ok != want || ok && name != "Cleric" {
			t.Fatalf("got %q %v want admitted=%v", name, ok, want)
		}
	}
	s.attached = true
	assert("player", "alpha", digest, proof, false)
	s.player.worldReady = true
	s.attached = false
	assert("player", "alpha", digest, proof, false)
	s.attached = true
	assert("other", "alpha", digest, proof, false)
	assert("player", "other", digest, proof, false)
	assert("player", "alpha", "0"+digest[1:], proof, false)
	assert("player", "alpha", digest, proof+"a", false)
	assert("player", "alpha", digest, proof, true)
	assert("player", "alpha", digest, proof, false)
}
