/*
===========================================================================
jobtransport.go - port-only movement settings for player cargo vehicles

Scale the shared reference table and its summon copies exactly once at
boot. A band-2 transport belongs to one family. Scripted caravan movement
uses the route instead.
===========================================================================
*/
package enterworld

import (
	"fmt"
	"opensro.online/server/internal/game/tunables"
)

const EnvJobTransportSpeed = "SRO_JOB_TRANSPORT_SPEED"

type TransportSpeed struct{ Job, Mall float64 }

/*
================
TransportSpeedFromEnv
================
*/
func TransportSpeedFromEnv() (TransportSpeed, error) {
	job, err := tunables.FromEnv(tunables.JobTransportSpeed)
	if err != nil {
		return TransportSpeed{}, err
	}
	mall, err := tunables.FromEnv(tunables.MallTransportSpeed)
	if err != nil {
		return TransportSpeed{}, err
	}
	return TransportSpeed{Job: job.Number, Mall: mall.Number}, nil
}

/*
================
scaleTransport
================
*/
func (speed TransportSpeed) scaleTransport(ref *CharacterRef) bool {
	if ref == nil || ref.TidWord&tidKindMask != tidKindCOS || ref.TidWord>>11 != transportBand {
		return false
	}
	factor := speed.Job
	if isMallTransport(ref) {
		factor = speed.Mall
	}
	if ref.transportClassRun == 0 {
		ref.transportClassRun = ref.RunSpeed
	}
	ref.WalkSpeed *= float32(factor)
	ref.RunSpeed *= float32(factor)
	return factor != 1
}

/*
================
ApplyTransportSpeed
================
*/
func (t *TextdataItems) ApplyTransportSpeed(speed TransportSpeed) (int, error) {
	if speed.Job == 1 && speed.Mall == 1 {
		return 0, nil
	}
	t.once.Do(t.load)
	if t.archive != nil {
		return 0, fmt.Errorf("transport speed: references are already archived")
	}
	t.ownRows()
	scaled := 0
	for _, ref := range t.charactersByCodename {
		if speed.scaleTransport(ref) {
			scaled++
		}
	}
	for i := range t.summonableCharacters {
		speed.scaleTransport(&t.summonableCharacters[i])
	}
	return scaled, nil
}
