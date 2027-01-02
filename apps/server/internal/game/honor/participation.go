/*
===========================================================================

participation.go - observe uncapped Activity Honor sources

===========================================================================
*/
package honor

import "opensro.online/server/internal/domain"

const (
	SourceCaravan = "contested-caravan"
	SourceDuel    = "queue-duel"
)

/*
================
participation
================
*/
func participation(source string) string {
	switch source {
	case SourceCaravan:
		return "Caravan"
	case SourceDuel:
		return "PvP queue"
	case SourceAcademy:
		return "Academy student"
	}
	return ""
}

// The F10 progress counters use the same award ledger as the wallet.
func (e *Engine) DailyProgress(c *domain.Character) []int64 {
	if c == nil {
		return nil
	}
	from, to := EarnDayWindow(e.deps.Now().UnixMilli())
	earned, err := e.deps.Store.HonorEarnedBySource(e.deps.Division, c.ID, from, to)
	if err != nil {
		return nil
	}
	return []int64{totalEarned(earned), earned[SourceCaravan], earned[SourceDuel]}
}
