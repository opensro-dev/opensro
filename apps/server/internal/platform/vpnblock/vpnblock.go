/*
===========================================================================

vpnblock.go - the VPN and proxy address lists (port-only, not native)

Refuses logins and game connections from addresses on operator-supplied
lists: VPN exit servers (Mullvad publishes its own), Tor exits, hosting
ranges. The original game has no such rule, so it ships off:
SRO_VPN_BLOCK unset or "off" is the native posture. "log" names every
listed address it sees and refuses nothing, so an operator can measure
what a list would catch before arming it; "on" refuses. The Agent
(login) and the GameWorld (HELLO) each build one List from the same
environment.

A list file holds one IP address or CIDR range per line; "#" starts a
comment. An allow file has the same shape and wins over every block
list, for a real player behind a listed address. The files are read
again every ReloadInterval, so a refreshed download needs no restart; a
reload that fails keeps the lists it had.

The package is a leaf: it imports nothing from the module, and the
transport never imports it - the composition hands the transport
List.Refuses as a plain function.

===========================================================================
*/
package vpnblock

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"net/netip"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	log "github.com/sirupsen/logrus"
)

// The environment the Agent and the GameWorld read alike.
const (
	// EnvMode is the switch: off (or unset), log, or on.
	EnvMode = "SRO_VPN_BLOCK"
	// EnvLists names the block list files, separated by the operating
	// system's path list separator (":" on Linux, ";" on Windows).
	EnvLists = "SRO_VPN_BLOCK_LISTS"
	// EnvAllow names the optional allow list files, separated the same way.
	EnvAllow = "SRO_VPN_BLOCK_ALLOW"
)

// ReloadInterval is how often Run reads the files again. Published VPN
// lists change over days; ten minutes keeps a refreshed download live
// soon after the operator's cron job writes it, for a few file reads.
const ReloadInterval = 10 * time.Minute

// logRepeat paces the "listed address" line per address: a player
// retrying a refused login, or a log-mode player reconnecting, names
// their address once per window instead of once per attempt.
const logRepeat = 10 * time.Minute

// maxLoggedAddresses bounds the pacing memory. Past it the memory is
// forgotten whole: at worst an address is named again early.
const maxLoggedAddresses = 4096

/*
================
Mode
================
*/
type Mode int

const (
	// ModeOff consults nothing: the native posture.
	ModeOff Mode = iota
	// ModeLog names listed addresses and refuses nothing.
	ModeLog
	// ModeOn refuses listed addresses.
	ModeOn
)

/*
================
Mode.String
================
*/
func (mode Mode) String() string {
	switch mode {
	case ModeLog:
		return "log"
	case ModeOn:
		return "on"
	}
	return "off"
}

/*
================
Config

What one List reads. Lists must name at least one file when Mode is not
ModeOff. Now is the clock for log pacing; nil is time.Now.
================
*/
type Config struct {
	Mode  Mode
	Lists []string
	Allow []string
	Now   func() time.Time
}

/*
================
ConfigFromEnv

The environment's Config. An unrecognised SRO_VPN_BLOCK value is an
error, not "off": an operator who typed "yes" believes the block is
armed, and a refused start says otherwise at once, where a silent off
would let every VPN through unnoticed.
================
*/
func ConfigFromEnv(getenv func(string) string) (Config, error) {
	var config Config
	switch strings.ToLower(strings.TrimSpace(getenv(EnvMode))) {
	case "", "off", "0", "false":
		return config, nil
	case "log":
		config.Mode = ModeLog
	case "on", "1", "true":
		config.Mode = ModeOn
	default:
		return config, fmt.Errorf("vpnblock: %s=%q is not off, log or on", EnvMode, getenv(EnvMode))
	}
	config.Lists = splitPaths(getenv(EnvLists))
	config.Allow = splitPaths(getenv(EnvAllow))
	if len(config.Lists) == 0 {
		return config, fmt.Errorf("vpnblock: %s=%s needs at least one list file in %s", EnvMode, config.Mode, EnvLists)
	}
	return config, nil
}

/*
================
splitPaths
================
*/
func splitPaths(raw string) []string {
	var paths []string
	for _, path := range filepath.SplitList(raw) {
		if path = strings.TrimSpace(path); path != "" {
			paths = append(paths, path)
		}
	}
	return paths
}

//============================================================================

/*
================
addrRange

One inclusive address range. Both ends are the same family; IPv4 is
held unmapped, so 4-in-6 forms of one address compare equal.
================
*/
type addrRange struct {
	first netip.Addr
	last  netip.Addr
}

/*
================
rangeSet

Sorted, merged, non-overlapping ranges, searched by binary search: a
datacenter list runs to tens of thousands of ranges, and every login
and HELLO asks it once.
================
*/
type rangeSet []addrRange

/*
================
rangeSet.contains
================
*/
func (set rangeSet) contains(addr netip.Addr) bool {
	// The first range starting past addr; the one before it is the only
	// candidate. netip orders IPv4 before IPv6, so a family never
	// matches the other's ranges.
	index := sort.Search(len(set), func(i int) bool { return set[i].first.Compare(addr) > 0 })
	if index == 0 {
		return false
	}
	return set[index-1].last.Compare(addr) >= 0
}

/*
================
prefixRange
================
*/
func prefixRange(prefix netip.Prefix) addrRange {
	first := prefix.Masked().Addr()
	bytes := first.As16()
	bits := prefix.Bits()
	if first.Is4() {
		bits += 96
	}
	for i := bits; i < 128; i++ {
		bytes[i/8] |= 0x80 >> (i % 8)
	}
	last := netip.AddrFrom16(bytes)
	if first.Is4() {
		last = last.Unmap()
	}
	return addrRange{first: first, last: last}
}

/*
================
mergeRanges

Sorts the ranges and joins the ones that overlap or touch, so contains
needs to look at one range only.
================
*/
func mergeRanges(ranges []addrRange) rangeSet {
	sort.Slice(ranges, func(i, j int) bool { return ranges[i].first.Compare(ranges[j].first) < 0 })
	merged := make(rangeSet, 0, len(ranges))
	for _, next := range ranges {
		if len(merged) > 0 {
			current := &merged[len(merged)-1]
			// The end's successor is invalid at a family's top address,
			// and a range never runs on into the other family.
			touches := next.first.Compare(current.last) <= 0 ||
				(current.last.Next().IsValid() && next.first == current.last.Next())
			if next.first.Is4() == current.first.Is4() && touches {
				if next.last.Compare(current.last) > 0 {
					current.last = next.last
				}
				continue
			}
		}
		merged = append(merged, next)
	}
	return merged
}

/*
================
parseEntry

One list line: an address or a CIDR range, IPv4-mapped forms unmapped.
================
*/
func parseEntry(text string) (netip.Prefix, error) {
	if strings.Contains(text, "/") {
		prefix, err := netip.ParsePrefix(text)
		if err != nil {
			return netip.Prefix{}, err
		}
		addr := prefix.Addr()
		if addr.Is4In6() && prefix.Bits() >= 96 {
			return netip.PrefixFrom(addr.Unmap(), prefix.Bits()-96), nil
		}
		return prefix, nil
	}
	addr, err := netip.ParseAddr(text)
	if err != nil {
		return netip.Prefix{}, err
	}
	addr = addr.Unmap()
	return netip.PrefixFrom(addr, addr.BitLen()), nil
}

/*
================
readRanges

Every range in the named files. A missing or unreadable file is an
error; a line that is neither an address nor a range is skipped and
counted, because downloaded lists carry the odd header or stray word,
and one bad line must not drop the whole list.
================
*/
func readRanges(paths []string) ([]addrRange, error) {
	var ranges []addrRange
	for _, path := range paths {
		file, err := os.Open(path)
		if err != nil {
			return nil, fmt.Errorf("vpnblock: %w", err)
		}
		skipped, firstSkipped := 0, 0
		scanner := bufio.NewScanner(file)
		for line := 1; scanner.Scan(); line++ {
			text, _, _ := strings.Cut(scanner.Text(), "#")
			text = strings.TrimSpace(text)
			if text == "" {
				continue
			}
			prefix, err := parseEntry(text)
			if err != nil {
				if skipped == 0 {
					firstSkipped = line
				}
				skipped++
				continue
			}
			ranges = append(ranges, prefixRange(prefix))
		}
		err = scanner.Err()
		file.Close()
		if err != nil {
			return nil, fmt.Errorf("vpnblock: reading %s: %w", path, err)
		}
		if skipped > 0 {
			log.WithFields(log.Fields{"file": path, "skipped": skipped, "firstLine": firstSkipped}).
				Warn("vpnblock: skipped lines that are not an address or range")
		}
	}
	return ranges, nil
}

//============================================================================

/*
================
List

The loaded lists and the mode that says what a match does. A nil *List
refuses nothing, so the off posture needs no special case at the call
sites. Safe for concurrent use: Refuses reads under the read lock,
Reload swaps both sets at once.
================
*/
type List struct {
	config Config

	mu      sync.RWMutex
	blocked rangeSet
	allowed rangeSet

	logMu  sync.Mutex
	logged map[netip.Addr]time.Time
}

/*
================
Load

Builds the List for config and reads its files. ModeOff returns nil: no
files are read and nothing is refused. A file that cannot be read is an
error here, at start, where the operator sees it.
================
*/
func Load(config Config) (*List, error) {
	if config.Mode == ModeOff {
		return nil, nil
	}
	if len(config.Lists) == 0 {
		return nil, errors.New("vpnblock: no block list files")
	}
	if config.Now == nil {
		config.Now = time.Now
	}
	list := &List{config: config, logged: make(map[netip.Addr]time.Time)}
	if err := list.Reload(); err != nil {
		return nil, err
	}
	return list, nil
}

/*
================
List.Mode
================
*/
func (list *List) Mode() Mode {
	if list == nil {
		return ModeOff
	}
	return list.config.Mode
}

/*
================
List.Counts

How many merged ranges each set holds, for the start-up log line.
================
*/
func (list *List) Counts() (blocked, allowed int) {
	if list == nil {
		return 0, 0
	}
	list.mu.RLock()
	defer list.mu.RUnlock()
	return len(list.blocked), len(list.allowed)
}

/*
================
List.Reload

Reads every file again and swaps the sets in only when all of them read:
a half-written download keeps the previous lists rather than opening
the gate.
================
*/
func (list *List) Reload() error {
	blocked, err := readRanges(list.config.Lists)
	if err != nil {
		return err
	}
	allowed, err := readRanges(list.config.Allow)
	if err != nil {
		return err
	}
	blockedSet, allowedSet := mergeRanges(blocked), mergeRanges(allowed)
	list.mu.Lock()
	list.blocked, list.allowed = blockedSet, allowedSet
	list.mu.Unlock()
	return nil
}

/*
================
List.Run

Reloads on every tick until ctx ends; the caller owns the ticker (the
GameWorld's certificate watch is driven the same way). A failed reload
is logged and the old lists stay.
================
*/
func (list *List) Run(ctx context.Context, ticks <-chan time.Time) {
	if list == nil {
		return
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticks:
			if err := list.Reload(); err != nil {
				log.WithError(err).Warn("vpnblock: reload failed; keeping the previous lists")
			}
		}
	}
}

/*
================
List.Refuses

Whether a connection from address must be refused. address is a bare IP
or "host:port"; anything unparseable is never refused here - the
address came from the transport or the edge, not the player, and a
malformed one is not evidence of a VPN. A listed address is logged in
both log and on modes; only ModeOn refuses it.
================
*/
func (list *List) Refuses(address string) bool {
	if list == nil {
		return false
	}
	addr, ok := parseAddress(address)
	if !ok {
		return false
	}
	list.mu.RLock()
	listed := list.blocked.contains(addr) && !list.allowed.contains(addr)
	list.mu.RUnlock()
	if !listed {
		return false
	}
	list.logListed(addr)
	return list.config.Mode == ModeOn
}

/*
================
parseAddress
================
*/
func parseAddress(address string) (netip.Addr, bool) {
	address = strings.TrimSpace(address)
	if addrPort, err := netip.ParseAddrPort(address); err == nil {
		return addrPort.Addr().Unmap(), true
	}
	addr, err := netip.ParseAddr(address)
	if err != nil {
		return netip.Addr{}, false
	}
	return addr.Unmap(), true
}

/*
================
List.logListed

One line per listed address per logRepeat. In log mode this line is the
whole feature: it is how the operator learns what arming would refuse.
================
*/
func (list *List) logListed(addr netip.Addr) {
	now := list.config.Now()
	list.logMu.Lock()
	last, seen := list.logged[addr]
	if seen && now.Sub(last) < logRepeat {
		list.logMu.Unlock()
		return
	}
	if len(list.logged) >= maxLoggedAddresses {
		list.logged = make(map[netip.Addr]time.Time)
	}
	list.logged[addr] = now
	list.logMu.Unlock()
	message := "vpnblock: refused a listed address"
	if list.config.Mode == ModeLog {
		message = "vpnblock: a listed address connected (log mode, not refused)"
	}
	log.WithFields(log.Fields{"address": addr.String(), "mode": list.config.Mode.String()}).Warn(message)
}
