package caravanai

const (
	dialogueGapMs         = 10_000
	repeatedDialogueGapMs = 60_000
)

// Reserve only a line we will actually publish. Decisions can return early
// while reinforcing or casting, and silent ticks must not reset the clock.
func (unit *AgentUnit) claimDialogue(line string, nowMs int64) bool {
	gap := int64(dialogueGapMs)
	if line == unit.LastSpokenLine {
		gap = repeatedDialogueGapMs
	}
	if line == "" || (unit.LastSpokenLine != "" && nowMs-unit.LastSpokeAtMs < gap) {
		return false
	}
	unit.LastSpokenLine, unit.LastSpokeAtMs = line, nowMs
	return true
}
