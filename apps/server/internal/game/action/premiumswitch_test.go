/*
===========================================================================

premiumswitch_test.go - a switch-over leaves no part of the old package

BR-261211-1020-88A4: a Premium Plus used over a running premium package
kept the old package's limited uses, booth and quest limit for their
whole term, so the player ran two packages' extras at once.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// The shipped premium package and the scroll slots the tests use.
const (
	switchPlusCodename   = "ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS"
	switchTicketCodename = "ITEM_MALL_GOLD_TIME_SERVICE_TICKET_4W"
	switchPackageSlot    = 40
	switchSecondSlot     = 42
)

/*
================
assertOnlyPackageWorks

Every composite job is the kept package's; none of the replaced one's.
================
*/
func assertOnlyPackageWorks(t *testing.T, c *enterworld.Character, replaced, kept uint32) {
	t.Helper()
	for _, job := range c.CompositeJobs {
		if job.PackageRefObjID == replaced {
			t.Fatalf("the replaced package's %s work is still running: %+v", job.Kind, job)
		}
		if kept != 0 && job.PackageRefObjID != kept {
			t.Fatalf("composite job of package %d, want only %d's", job.PackageRefObjID, kept)
		}
	}
}

/*
================
countJobEnds

How many count-job ends a use sent for package.
================
*/
func countJobEnds(frames []wire.Frame, pkg *enterworld.ItemRef) int {
	ends := 0
	for _, frame := range frames {
		if frame.Opcode == wire.OpCountJobEnd && len(frame.Payload) >= 4 &&
			uint32(frame.Payload[0])|uint32(frame.Payload[1])<<8|uint32(frame.Payload[2])<<16|uint32(frame.Payload[3])<<24 == pkg.RefObjID {
			ends++
		}
	}
	return ends
}

/*
================
limitedUses

The count-job rows a package's works put on the board.
================
*/
func limitedUses(c *enterworld.Character, pkg *enterworld.ItemRef) int {
	uses := 0
	for _, job := range c.CompositeJobs {
		if job.PackageRefObjID == pkg.RefObjID && job.Kind == domain.CompositeUsedItemLimit {
			uses++
		}
	}
	return uses
}

/*
================
TestPremiumPlusOverAPackageRetiresTheOldPackage

The shipped Gold Time package runs; a Premium Plus switches over. The
old package's works all leave, each limited use with a count-job end,
and only the Plus's works run.
================
*/
func TestPremiumPlusOverAPackageRetiresTheOldPackage(t *testing.T) {
	rt, c, clock, pack := goldTimeRuntime(t)
	rt.PremiumUpgrade = true
	plus, found := rt.deps.ItemReferences().ItemRefByCodename(switchPlusCodename)
	if !found {
		t.Fatal("shipped Premium Plus package missing")
	}
	holdPackage(c, switchSecondSlot, plus)
	if out := rt.HandleItemUse(testDivision, c, premiumUsePayload(switchPackageSlot, pack)); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("Gold Time package = %+v / %q", out.Frames, out.DiagnosticRefusal)
	}
	uses := limitedUses(c, pack)
	if uses == 0 {
		t.Fatal("the Gold Time package raised no limited use")
	}
	clock.Advance(time.Hour)
	out := rt.HandleItemUse(testDivision, c, premiumUsePayload(switchSecondSlot, plus))
	if out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("Premium Plus = %+v / %q", out.Frames, out.DiagnosticRefusal)
	}
	assertOnlyPackageWorks(t, c, pack.RefObjID, plus.RefObjID)
	if got := countJobEnds(out.Frames, pack); got != uses {
		t.Fatalf("count-job ends for the old package = %d, want %d", got, uses)
	}
}

/*
================
TestPremiumTicketOverAPackageRetiresTheOldPackage

The same through the plain ticket path: a 4-week Gold Time ticket
switches over the running package, and the package's works leave.
================
*/
func TestPremiumTicketOverAPackageRetiresTheOldPackage(t *testing.T) {
	rt, c, clock, pack := goldTimeRuntime(t)
	rt.PremiumUpgrade = true
	ticket, found := rt.deps.ItemReferences().ItemRefByCodename(switchTicketCodename)
	if !found {
		t.Fatal("shipped 4-week Gold Time ticket missing")
	}
	holdTicket(c, switchSecondSlot, ticket)
	if out := rt.HandleItemUse(testDivision, c, premiumUsePayload(switchPackageSlot, pack)); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("Gold Time package = %+v / %q", out.Frames, out.DiagnosticRefusal)
	}
	clock.Advance(time.Hour)
	if out := useTicket(t, rt, c, switchSecondSlot, ticket); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("4-week ticket = %+v / %q", out.Frames, out.DiagnosticRefusal)
	}
	assertOnlyPackageWorks(t, c, pack.RefObjID, 0)
	if len(c.CompositeJobs) != 0 {
		t.Fatalf("works after the ticket = %+v, want none", c.CompositeJobs)
	}
}
