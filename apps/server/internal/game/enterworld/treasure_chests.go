/*
===========================================================================

treasure_chests.go - the boot's Treasure Rush chest references

Port-only, custom (SRO_SERVER_MISSIONS, Treasure Rush). While the switch
is on and the operator file names a Treasure Rush, the boot builds its
three chest references (monster/treasure_chest.go) with that event's
HP, model, size and ring. Off, or with no such event, the template is
the native one: no chest reference exists.

===========================================================================
*/
package enterworld

import (
	"errors"
	"io/fs"
	"os"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/treasurerush"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
appendTreasureChests

A file that is missing or does not parse builds nothing and does not
stop the boot, as the engine's own load does not (the engine then
refuses the event: its chests have no references behind them). Neither
does a model the template does not hold.
================
*/
func appendTreasureChests(template monster.Template) monster.Template {
	if !servermission.Enabled(os.Getenv(servermission.EnvEnabled)) {
		return template
	}
	data, err := os.ReadFile(servermission.File())
	if errors.Is(err, fs.ErrNotExist) {
		return template
	}
	var specs []monster.TreasureChestSpec
	if err == nil {
		specs, err = treasurerush.BootChests(data)
	}
	if err != nil {
		log.WithError(err).Error("bootstrap: no Treasure Rush chest references; the server missions file does not load")
		return template
	}
	if len(specs) == 0 {
		return template
	}
	out, err := monster.AppendTreasureChests(template, specs)
	if err != nil {
		log.WithError(err).Error("bootstrap: no Treasure Rush chest references")
		return template
	}
	log.Infof("bootstrap: %d Treasure Rush chest references (%s, port-only, custom)", len(specs), servermission.EnvEnabled)
	return out
}
