/*
===========================================================================

storagetakeall.go - Withdraw All / Deposit All buttons for an open warehouse

Port-only, custom (SRO_STORAGE_TAKE_ALL, off by default). With the flag
on, the GameWorld publishes the rule at world entry and the client puts
two buttons beside an open warehouse's (personal or guild) own sort
button: Withdraw All empties it into the bag, Deposit All empties the
bag into it. The button only plans: it sends ordinary storage moves
(0x706D types 0x02/0x03) one at a time, picking each destination the
way a quick companion transfer does (storage-transfer.ts), and the
server validates each exactly as it does a drag, so this rule adds no
server path. Deposit All into the guild warehouse asks first, naming the
guild and the item count. Off, the default here, is native: no buttons.

===========================================================================
*/
package action

import (
	"os"
	"strings"
)

// EnvStorageTakeAll turns the warehouse Withdraw All / Deposit All buttons on ("on", "1", "true").
const EnvStorageTakeAll = "SRO_STORAGE_TAKE_ALL"

/*
================
StorageTakeAllFromEnv
================
*/
func StorageTakeAllFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvStorageTakeAll))) {
	case "on", "1", "true":
		return true
	}
	return false
}
