/*
===========================================================================

agentapi.go - private character selection and control HTTP surface

===========================================================================
*/
// Package agentapi owns one GameWorld process's private character-select
// control surface. The global Agent authenticates accounts, owns the title
// server list, and proxies authenticated requests here. This package never
// opens a login path or chooses a shard.
//
// Response shapes are 1:1 with the client's recovered native folds
// (sub_72c0e0_CPSCharacterCreate_OnClickOk / CPSCharacterSelect_OnStartClicked / authClient
// types) - the client is the surviving contract, and its error codes map
// through the native agent-error table (data_cc9e5c).
package agentapi

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"opensro.online/server/internal/releaseprotocol"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/world/worldarea"
	"opensro.online/server/internal/platform/pacer"
	"opensro.online/server/internal/platform/readiness"
	"opensro.online/server/internal/security/auth"
)

// Env configuration (documented in the operator's deployment guide).
const (
	// EnvAddr overrides the listen address. The default is the retired
	// Node launcher's address, so the client needs no configuration
	// change.
	EnvAddr     = "SRO_AGENT_API_ADDR"
	DefaultAddr = "127.0.0.1:8787"
	// DefaultAgentBaseURL is the dev heartbeat and Agent discovery origin
	// when SRO_AGENT_URL is unset on a GameWorld worker.
	DefaultAgentBaseURL = "http://127.0.0.1:8787"

	// EnvAllowedOrigins is a comma-separated allowlist of browser origins
	// permitted to call this loopback API. Wildcards and opaque "null"
	// origins are deliberately unsupported.
	EnvAllowedOrigins = "SRO_AGENT_ALLOWED_ORIGINS"

	// EnvMarksDir points at the guild-crest art directory GET /marks/
	// serves .crb blobs from (the native MarkFTP host role: the client
	// composes "http://" + MarkFTPAddr + MarkFTPPath + filename from its
	// client option parser @0x725669 / data_cec1d4 and downloads crests at
	// runtime - NO crest art ships in the Media PK2). Unset, the GameWorld
	// keeps its crests in "marks" inside the shard's authority directory
	// (sro-gameworld crestMarksDir, #3454); an api Config with an empty
	// MarksDir answers 404 for everything - a missing crest draws nothing
	// on the client, which is native-correct.
	EnvMarksDir = "SRO_AGENT_MARKS_DIR"

	// EnvBenchmarkFixtureControl enables the authenticated deterministic
	// character-spawn reset used by repository performance fixtures. It is
	// deliberately off unless the deployment explicitly enables it; the
	// Nomad development job does so only on its loopback network.
	EnvBenchmarkFixtureControl = "SRO_BENCHMARK_FIXTURE_CONTROL"

	// EnvMaintenanceMessage names the maintenance refusals (the gate's
	// world-entry refusal here, the Agent's not-operating refusals in
	// internal/agent/server). Port-only, not native (the original has no
	// self-explaining maintenance refusal): off answers SHARD_OFFLINE, a
	// code no client maps, so players keep the player-visible behaviour
	// shipped today even though the wire code differs from the
	// MAINTENANCE the gate answered before this switch existed; on
	// answers MAINTENANCE so the client can explain the refusal.
	EnvMaintenanceMessage = "SRO_MAINTENANCE_MESSAGE"

	// EnvComingSoonShards lists announced-but-unopened shards on the
	// title server list (internal/agent/server). Port-only, not native
	// (the original lists only shards that exist to enter): off is the
	// native list, where a shard the operator has not opened is not a
	// row at all; on, a disabled catalog shard also lists, marked coming
	// soon and carrying no transport URL, so it can be shown but never
	// entered (#3925).
	EnvComingSoonShards = "SRO_COMING_SOON_SHARDS"
)

/*
================
MaintenanceMessageFromEnv

The switch as both the Agent and the GameWorld read it. The job passes the
shard setting's own "on"/"off"; "1" and "true" stay on as well, because a
job file from before this reader rendered "1", and a jobs-only revert
must keep meaning what it meant.
================
*/
func MaintenanceMessageFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvMaintenanceMessage))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
ComingSoonShardsFromEnv

The EnvComingSoonShards switch as the Agent reads it.
================
*/
func ComingSoonShardsFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvComingSoonShards))) {
	case "on", "1", "true":
		return true
	}
	return false
}

// Native agent error codes (the client's data_cc9e5c table; see
// client 72C0E0's recovered mapping). Only the codes this surface emits.
const (
	// Port-only roster diagnostics. Older clients show the generic refusal.
	errDeleteInPlay      = 0x70
	errDeleteGroup       = 0x71
	errDeleteStorage     = 0x72
	errCodeServerConnect = 0x02 // generic "cannot reach" shape

	errCodeInvalidChargen  = 0x03 // UIO_SMERR_INVALID_CHARGEN_INFO
	errCodeInvalidName     = 0x0c // UIO_MSG_ERROR_CHARACTER_NAME_STRING
	errCodeUnknownID       = 0x10 // UIO_MSG_ERROR_ID
	errCodeNameOverlap     = 0x11 // UIO_MSG_ERROR_OVERLAP
	errCodeCreateFailed    = 0x06 // UIO_SMERR_FAILED_TO_CREATE_CHARACTER
	selectStartReqOpcode   = 0x7426
	selectStartRespOpcode  = 0xb426
	nextSceneMission       = "mission"
	createdAtTimeFormatISO = "2006-01-02T15:04:05.000Z"
)

// enterWorldTokenTTL bounds a minted EnterWorld bind token. The client
// fetches a FRESH division+character-bound token immediately before every
// 0x0006 frame (boot bind, lazy replay, reconnect re-entry), so the TTL only needs to cover the
// mint->bind latency plus clock skew — short on purpose, a leaked token
// is a bind ticket.
const enterWorldTokenTTL = time.Minute

// transportAdmissionTokenTTL is the pre-session HELLO admission-ticket lifetime.
// It is minted immediately before connection establishment and consumed once.
const transportAdmissionTokenTTL = time.Minute

var defaultAllowedOrigins = []string{
	"http://127.0.0.1:5180",
	"http://localhost:5180",
	"http://127.0.0.1:4180",
	"http://localhost:4180",
	"http://127.0.0.1:5174",
	"http://localhost:5174",
	"http://127.0.0.1:4173",
	"http://localhost:4173",
	"http://127.0.0.1:8787",
	"http://localhost:8787",
}

/*
================
DefaultAllowedOrigins

Loopback browser origins permitted when SRO_AGENT_ALLOWED_ORIGINS is unset.
Shared by agentapi and cmd/services/sro-agent so CORS defaults cannot drift.
================
*/
func DefaultAllowedOrigins() []string {
	return append([]string(nil), defaultAllowedOrigins...)
}

// Config wires the API to the authority store.
/*
================
Config
================
*/
type Config struct {
	Store *store.Store
	// CharacterPresentation projects persisted creation provenance into the
	// one canonical identity/loadout contract returned by character-list and
	// create/delete responses.
	CharacterPresentation CharacterPresentationProjector
	// CharacterCreationValid is the gameplay-owned validator for authored
	// model, weapon and protector combinations. The API only decodes requests.
	CharacterCreationValid CharacterCreationValidator
	// CharacterNameAllowed applies the gameplay-owned immutable name filter.
	// Creation and its pre-check require the same rule before admission.
	CharacterNameAllowed CharacterNameValidator
	// AuthoredAreas is the immutable game-area identity/access catalogue.
	// Browsers may request a server-owned slug but never coordinates or an
	// access grade.
	AuthoredAreas *worldarea.Catalog
	// AllowedOrigins is the exact browser-origin allowlist. nil selects
	// defaultAllowedOrigins; an explicit list replaces the defaults.
	AllowedOrigins []string
	// MarksDir is the guild-crest art directory /marks/ serves from;
	// empty = no art hosted, every crest answers 404 (see EnvMarksDir).
	MarksDir string
	// Crests resolves uploaded crests by their native name for
	// /marks/ (the game world's crest store, #2282); nil keeps
	// /marks/ a host-art passthrough only.
	Crests CrestResolver
	// BenchmarkFixtureControl registers the development-only deterministic
	// fixture reset authority. Production deployments must leave it false.
	BenchmarkFixtureControl bool
	// Skill reads a skill row's group, rank and requirements for the fixture
	// loadout; nil refuses any loadout that names skills.
	Skill SkillResolver
	// WeaponEquipper builds a fixture loadout's weapon row after the game's
	// equip gate; nil refuses any loadout that names a weapon.
	WeaponEquipper WeaponEquipper
	// LevelCap is the game's level cap (progression.LevelCap), the bound of a
	// fixture loadout's level; 0 refuses every loadout.
	LevelCap int64
	// OldestProtocol is the oldest release protocol this shard's browser
	// routes serve (releaseprotocol.RequireFrom); 0 is releaseprotocol.Oldest.
	// A shard whose switches make an older tab's ordinary play fail sets it
	// later (sro-gameworld: SRO_BATTLE_ARENA serves only 26, #3910).
	OldestProtocol int
	// ReportProof authenticates a single report on an attached transport.
	ReportProof func(account, shard, digest, proof string) (string, bool)
	// CharacterInPlay reports whether the character is bound to a live
	// game session (the Hub's exclusive-bind view). nil = no live-session
	// view (tests). A retail client cannot compose a delete for a
	// character it is playing, so the guard refuses instead of kicking.
	CharacterInPlay func(divisionID, characterName string) bool
	// AcquireCharacterControl serializes an authenticated host-side mutation
	// against gameplay binding. Production wires a generation-checked Hub
	// lease; nil falls back to CharacterInPlay for isolated API tests.
	AcquireCharacterControl func(divisionID, characterName string) (release func(), acquired bool)
	// EnterWorldAuthSecret is generated in memory by this GameWorld and
	// shared only with its transport verifier.
	EnterWorldAuthSecret []byte
	// ShardID is the sole shard owned by this GameWorld.
	ShardID string
	// AgentSessionVerifier holds Agent's public signing keys only.
	AgentSessionVerifier *auth.AgentSessionVerifier
	// PrivateNetwork permits the control listener to bind outside loopback.
	// The caller must place it on a private network; bearer sessions and
	// control credentials are plaintext inside that boundary.
	PrivateNetwork bool
	Readiness      *readiness.Gate
	Now            func() time.Time
	// MaintenanceGatePath is the maintenance release gate (EnvMaintenanceGate,
	// maintenance_gate.go); empty means no gate.
	MaintenanceGatePath string
	// MaintenanceMessage names the gate's world-entry refusal MAINTENANCE
	// instead of SHARD_OFFLINE (EnvMaintenanceMessage). Port-only, not
	// native: see the EnvMaintenanceMessage comment.
	MaintenanceMessage bool
	// JobSuitHidesArmor and MoonlitThiefSuit are the shard's port-only
	// suit-look rules (enterworld deps, from SRO_JOB_SUIT_HIDES_ARMOR and
	// SRO_MOONLIT_THIEF_SUIT). The world entry publishes them already; the
	// roster publishes them too so the character-select dock dresses a
	// character exactly as the world does (#4128). False is native.
	JobSuitHidesArmor bool
	MoonlitThiefSuit  bool
	// FellowRiding is the shard's later-native (v1.696) SRO_FELLOW_RIDING
	// rule (#4796), published with the suit rules so the roster admits a
	// Fellow ride exactly as the world does. False is native.
	FellowRiding bool
	// AlchemyBox is the shard's later-native (v1.696) SRO_ALCHEMY_BOX
	// rule (#3915), published with the suit rules so the roster draws
	// the tabbed Alchemy box exactly as the world does. False is native.
	AlchemyBox bool
}

// API serves the agent HTTP surface.
/*
================
API
================
*/
type API struct {
	history                 http.Handler
	economy                 http.Handler
	economyPath             string
	settings                http.Handler
	settingsPath            string
	chatLog                 http.Handler
	chatLogPath             string
	census                  http.Handler
	censusPath              string
	operator                http.Handler
	notices                 *noticePublisher
	observatory             *observatoryReader
	monsterQuery            MonsterPositionQuery
	followFixture           FollowFixtureControl
	passiveCritical         PassiveCriticalReader
	store                   *store.Store
	characterPresentation   CharacterPresentationProjector
	characterCreationValid  CharacterCreationValidator
	characterNameAllowed    CharacterNameValidator
	authoredAreas           *worldarea.Catalog
	marksDir                string // "" = no crest art hosted
	crests                  CrestResolver
	benchmarkFixtureControl bool
	skill                   SkillResolver
	weaponEquipper          WeaponEquipper
	levelCap                int64
	oldestProtocol          int
	reportProof             func(account, shard, digest, proof string) (string, bool)
	characterInPlay         func(divisionID, characterName string) bool
	acquireCharacterControl func(divisionID, characterName string) (release func(), acquired bool)
	enterWorldAuthSecret    []byte
	workerShardID           string
	agentSessionVerifier    *auth.AgentSessionVerifier
	readiness               *readiness.Gate
	privateNetwork          bool
	now                     func() time.Time
	maintenanceGatePath     string
	maintenanceMessage      bool
	jobSuitHidesArmor       bool
	moonlitThiefSuit        bool
	fellowRiding            bool
	alchemyBox              bool

	allowedOrigins map[string]struct{}
	listener       httpLifecycle
	revocations    accountRevoker

	// transportTickets and enterWorldTickets pace the two ticket mints
	// per account (ticket_pace.go).
	transportTickets  *pacer.Keyed
	enterWorldTickets *pacer.Keyed
	// tickets counts what the pacers decided (ticket_pace.go noteTicket).
	tickets ticketTally
}

// New builds the API. A configured accounts file that fails to load is a
// boot refusal (a silent fall-back to open login would be a security
// downgrade wearing a helpful face).
/*
================
New
================
*/
func New(config Config) (*API, error) {
	if config.Store == nil {
		return nil, fmt.Errorf("agentapi: authority store is required")
	}
	if config.CharacterPresentation == nil {
		return nil, fmt.Errorf("agentapi: character presentation projector is required")
	}
	if config.CharacterCreationValid == nil {
		return nil, fmt.Errorf("agentapi: character creation validator is required")
	}
	if config.CharacterNameAllowed == nil {
		return nil, fmt.Errorf("agentapi: character name validator is required")
	}
	if config.ShardID == "" {
		return nil, fmt.Errorf("agentapi: GameWorld shard id is required")
	}
	if config.Readiness == nil {
		return nil, fmt.Errorf("agentapi: readiness gate is required")
	}
	if config.AgentSessionVerifier == nil {
		return nil, fmt.Errorf("agentapi: Agent session verifier is required")
	}
	if err := auth.ValidateSecret(config.EnterWorldAuthSecret); err != nil {
		return nil, fmt.Errorf("agentapi: EnterWorld process key: %w", err)
	}
	now := config.Now
	if now == nil {
		now = time.Now
	}
	allowedOrigins, err := buildAllowedOriginSet(config.AllowedOrigins)
	if err != nil {
		return nil, fmt.Errorf("agentapi: allowed origins: %w", err)
	}
	var revocationPath string
	if dir := config.Store.Dir(); dir != "" {
		revocationPath = filepath.Join(dir, revocationFloorFileName)
	}
	api := &API{
		store:                   config.Store,
		characterPresentation:   config.CharacterPresentation,
		characterCreationValid:  config.CharacterCreationValid,
		characterNameAllowed:    config.CharacterNameAllowed,
		authoredAreas:           config.AuthoredAreas,
		marksDir:                config.MarksDir,
		crests:                  config.Crests,
		benchmarkFixtureControl: config.BenchmarkFixtureControl,
		skill:                   config.Skill,
		weaponEquipper:          config.WeaponEquipper,
		levelCap:                config.LevelCap,
		oldestProtocol:          config.OldestProtocol,
		reportProof:             config.ReportProof,
		characterInPlay:         config.CharacterInPlay,
		acquireCharacterControl: config.AcquireCharacterControl,
		enterWorldAuthSecret:    append([]byte(nil), config.EnterWorldAuthSecret...),
		workerShardID:           config.ShardID,
		agentSessionVerifier:    config.AgentSessionVerifier,
		readiness:               config.Readiness,
		privateNetwork:          config.PrivateNetwork,
		now:                     now,
		maintenanceGatePath:     config.MaintenanceGatePath,
		maintenanceMessage:      config.MaintenanceMessage,
		jobSuitHidesArmor:       config.JobSuitHidesArmor,
		moonlitThiefSuit:        config.MoonlitThiefSuit,
		fellowRiding:            config.FellowRiding,
		alchemyBox:              config.AlchemyBox,
		allowedOrigins:          allowedOrigins,
		revocations:             newAccountRevoker(),
	}
	// The pacers read the API's clock through api.now, so a clock the
	// tests install later paces them too.
	api.transportTickets, api.enterWorldTickets = newTicketPacers(func() time.Time { return api.now() })
	if err := api.revocations.bindPath(revocationPath); err != nil {
		return nil, fmt.Errorf("agentapi: account revocations: %w", err)
	}
	log.Infof(
		"agentapi: GameWorld control surface for shard %q; title login is owned by Agent",
		config.ShardID,
	)
	log.Infof("agentapi: browser origins allowed: %s (override with %s)", strings.Join(sortedOriginNames(allowedOrigins), ", "), EnvAllowedOrigins)
	if api.marksDir != "" {
		log.Infof("agentapi: serving guild-crest art (/marks/) from %s", api.marksDir)
	} else {
		log.Infof("agentapi: no guild-crest art directory (set %s to host .crb marks); /marks/ answers 404", EnvMarksDir)
	}
	log.Infof("agentapi: EnterWorld token mint enabled (POST /auth/enterworld-token, ttl %s)", enterWorldTokenTTL)
	log.Infof("agentapi: transport admission mint enabled (POST /auth/transport-token, ttl %s)", transportAdmissionTokenTTL)
	if api.benchmarkFixtureControl {
		log.Infof("agentapi: deterministic benchmark fixture control enabled at %s", BenchmarkFixtureResetPath)
	}
	if api.maintenanceMessage {
		log.Infof("agentapi: maintenance gate refusal code is MAINTENANCE (%s on); off answers SHARD_OFFLINE", EnvMaintenanceMessage)
	}
	return api, nil
}

/*
================
buildAllowedOriginSet
================
*/
func buildAllowedOriginSet(configured []string) (map[string]struct{}, error) {
	origins := configured
	if origins == nil {
		origins = defaultAllowedOrigins
	}
	out := make(map[string]struct{}, len(origins))
	for _, raw := range origins {
		origin := strings.TrimSuffix(strings.TrimSpace(raw), "/")
		parsed, err := url.Parse(origin)
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") ||
			parsed.Host == "" || parsed.User != nil || parsed.Path != "" ||
			parsed.RawQuery != "" || parsed.Fragment != "" {
			return nil, fmt.Errorf("invalid origin %q (want scheme://host[:port])", raw)
		}
		if origin == "null" || origin == "*" {
			return nil, fmt.Errorf("unsafe origin %q is not supported", raw)
		}
		out[origin] = struct{}{}
	}
	return out, nil
}

/*
================
sortedOriginNames
================
*/
func sortedOriginNames(origins map[string]struct{}) []string {
	names := make([]string, 0, len(origins))
	for origin := range origins {
		names = append(names, origin)
	}
	sort.Strings(names)
	return names
}

// Handler builds the HTTP mux with CORS (the browser client is a
// different origin in every deployment shape).
/*
================
Handler
================
*/
func (api *API) Handler() http.Handler {
	mux := http.NewServeMux()
	if api.history != nil {
		mux.Handle("/internal/operations/history", api.history)
	}
	if api.economy != nil {
		mux.Handle(api.economyPath, api.economy)
	}
	if api.chatLog != nil {
		mux.Handle(api.chatLogPath, api.chatLog)
	}
	if api.census != nil {
		mux.Handle(api.censusPath, api.census)
		mux.Handle(api.censusPath+"/", api.census)
	}
	if api.settings != nil {
		mux.Handle(api.settingsPath, api.settings)
		mux.Handle(api.settingsPath+"/", api.settings)
	}
	if api.operator != nil {
		mux.Handle("/internal/operations/player", api.requireRunning(api.operator))
	}
	if api.notices != nil {
		mux.Handle(NoticePath, api.requireRunning(http.HandlerFunc(api.handleNotice)))
	}
	if api.reportProof != nil {
		mux.Handle(ReportProofPath, api.requireRunning(http.HandlerFunc(api.acceptReportProof)))
	}
	mux.HandleFunc(AccountRevokePath, api.handleAccountRevoke)
	if api.observatory != nil {
		mux.Handle(ObservatoryPath, api.requireRunning(http.HandlerFunc(api.handleObservatory)))
	}
	if api.monsterQuery != nil {
		mux.Handle(MonsterQueryPath, api.requireRunning(http.HandlerFunc(api.handleMonsterQuery)))
	}
	mux.HandleFunc(readiness.PathHealth, readiness.HealthHandler)
	mux.HandleFunc(readiness.PathReady, api.handleReady)
	mux.Handle(
		"/character/list",
		api.requireRunning(
			api.browserSession(http.HandlerFunc(api.handleCharacterList)),
		),
	)
	mux.Handle(
		"/character/name-overlap",
		api.requireRunning(
			api.browserSession(http.HandlerFunc(api.handleNameOverlap)),
		),
	)
	mux.Handle(
		"/character/create",
		api.requireRunning(
			api.browserSession(http.HandlerFunc(api.handleCharacterCreate)),
		),
	)
	mux.Handle(
		"/character/delete-action",
		api.requireRunning(
			api.browserSession(http.HandlerFunc(api.handleDeleteAction)),
		),
	)
	mux.Handle(
		"/character/enter-area",
		api.requireRunning(
			api.browserSession(http.HandlerFunc(api.handleCharacterEnterArea)),
		),
	)
	mux.Handle(
		"/character/leave-area",
		api.requireRunning(
			api.browserSession(http.HandlerFunc(api.handleCharacterLeaveArea)),
		),
	)
	if api.benchmarkFixtureControl {
		if api.passiveCritical != nil {
			mux.Handle(PassiveCriticalFixturePath, api.requireRunning(api.browserSession(http.HandlerFunc(api.handlePassiveCriticalFixture))))
		}
		if api.followFixture != nil {
			mux.Handle(FollowFixturePath, api.requireRunning(api.browserSession(http.HandlerFunc(api.handleFollowFixture))))
		}
		mux.Handle(
			BenchmarkFixtureResetPath,
			api.requireRunning(
				api.browserSession(http.HandlerFunc(api.handleBenchmarkFixtureReset)),
			),
		)
	}
	mux.Handle(
		"/agent/packet",
		api.requireRunning(
			api.browserSession(http.HandlerFunc(api.handleAgentPacket)),
		),
	)
	mux.Handle(
		"/auth/enterworld-token",
		api.requireRunning(
			api.browserSession(http.HandlerFunc(api.handleEnterWorldToken)),
		),
	)
	mux.Handle(
		"/auth/transport-token",
		api.requireRunning(
			api.browserSession(http.HandlerFunc(api.handleTransportAdmissionToken)),
		),
	)
	mux.HandleFunc("/marks/", api.handleGuildMark)
	return api.corsMiddleware(mux)
}

/*
================
handleReady
================
*/
func (api *API) handleReady(w http.ResponseWriter, r *http.Request) {
	digest, err := api.agentSessionVerifier.Digest()
	if err != nil {
		http.Error(
			w,
			"session verification keys unavailable",
			http.StatusServiceUnavailable,
		)
		return
	}
	w.Header().Set("X-SRO-Session-Keyring", digest)
	api.readiness.ReadyHandler(w, r)
}

// guildMarkNamePattern pins the ONLY filename shapes the client ever
// composes for crest art (client 833D40: "G%u_%u_%u.crb" @0x833e42 for the
// guild crest, "A%u_%u_%u.crb" client @0x833e75 for the alliance crest; %u caps
// at 10 decimal digits for a u32). Anything else is not a crest request
// and answers 404 - which also makes path traversal unexpressable.
var guildMarkNamePattern = regexp.MustCompile(`^[GA][0-9]{1,10}_[0-9]{1,10}_[0-9]{1,10}\.crb$`)

// Guild crests are tiny native image blobs. A generous hard ceiling prevents
// a host-supplied file from turning one public GET into an unbounded
// allocation or transfer.
const maxGuildMarkBytes int64 = 1 << 20

/*
================
CrestResolver

One uploaded crest's payload by its native name's parts: the game
world's crest store (#2282). Only the standing revision resolves,
and the bytes are the store's canonical re-encode - never bytes the
request could name. hash is the payload's content address, served
as the cache validator.
================
*/
type CrestResolver interface {
	ServeCrest(kind string, id int64, revision uint32) (payload []byte, hash string, ok bool)
}

/*
================
uploadedCrest

The uploaded crest behind one native name, or nothing. The name's
shape is already pinned by guildMarkNamePattern; the ids still
parse defensively, and the leading segment (the client's session
crest prefix) is a shard breadcrumb the per-shard store does not
key on.
================
*/
func uploadedCrest(resolver CrestResolver, name string) ([]byte, string, bool) {
	kind := "guild"
	if name[0] == 'A' {
		kind = "union"
	}
	parts := strings.Split(strings.TrimSuffix(name, ".crb"), "_")
	if len(parts) != 3 {
		return nil, "", false
	}
	id, errID := strconv.ParseUint(parts[1], 10, 32)
	revision, errRevision := strconv.ParseUint(parts[2], 10, 32)
	if errID != nil || errRevision != nil {
		return nil, "", false
	}
	return resolver.ServeCrest(kind, int64(id), uint32(revision))
}

// handleGuildMark serves one guild-crest .crb blob by its native
// filename (the client's CGuildCrestManager_BuildCrestUrl loader consumes the bytes and
// caches them locally as .rd under the client's 0xcbc340 cache root). An
// uploaded crest (#2282) resolves through the game world's crest
// index first: only the standing revision is hosted, as canonical
// re-encoded bytes under the owner's rules. Anything else falls to
// the marks directory as a raw passthrough of host-supplied art, no
// transformation: no directory or no file is an honest 404 and the
// client draws nothing for that crest.
/*
================
handleGuildMark
================
*/
func (api *API) handleGuildMark(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/marks/")
	if !guildMarkNamePattern.MatchString(name) {
		http.NotFound(w, r)
		return
	}
	// The name's revision must be the standing one; the bytes then
	// come from the store, built from server-side state alone.
	if api.crests != nil {
		if payload, hash, ok := uploadedCrest(api.crests, name); ok {
			etag := `"` + hash + `"`
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			// The native filename includes the revision. Replacing
			// art requires a new revision, so warm browser sessions
			// can reuse it without another transfer.
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			w.Header().Set("ETag", etag)
			if r.Header.Get("If-None-Match") == etag {
				w.WriteHeader(http.StatusNotModified)
				return
			}
			_, _ = w.Write(payload)
			return
		}
	}
	if api.marksDir == "" {
		http.NotFound(w, r)
		return
	}
	path := filepath.Join(api.marksDir, name)
	pathInfo, err := os.Lstat(path)
	if err != nil || !pathInfo.Mode().IsRegular() || pathInfo.Size() > maxGuildMarkBytes {
		http.NotFound(w, r)
		return
	}
	file, err := os.Open(path)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()
	openInfo, err := file.Stat()
	if err != nil || !openInfo.Mode().IsRegular() ||
		openInfo.Size() > maxGuildMarkBytes || !os.SameFile(pathInfo, openInfo) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// Native filename includes the revision. Replacing art requires a new
	// revision, so warm browser sessions can reuse it without another transfer.
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	http.ServeContent(w, r, name, openInfo.ModTime(), file)
}

// maxBodyBytes caps every POST body. The largest legitimate request is a
// character create (a few hundred bytes); 64 KiB is generous headroom and
// still makes memory exhaustion through this surface impossible.
const maxBodyBytes = 64 << 10

// refusedOrigins holds every browser origin RefuseOrigin has logged, so a
// tab retrying against a wrong allowlist logs once, not every request.
var refusedOrigins sync.Map

/*
================
RefuseOrigin

Answers a browser origin outside the allowlist with 403, naming the origin
and the setting that admits it, and logs the first refusal of each origin
with the list in force. The answer used to be a bare "origin not allowed"
the browser never shows: a bench bundle on a port the local runner had not
admitted failed at world entry as "Session HTTP request rejected", with
nothing in the Agent's log (2026-12-08).
================
*/
func RefuseOrigin(w http.ResponseWriter, origin string, allowed []string) {
	if _, seen := refusedOrigins.LoadOrStore(origin, struct{}{}); !seen {
		sort.Strings(allowed)
		log.WithFields(log.Fields{"origin": origin, "allowed": strings.Join(allowed, ",")}).
			Warnf("agent: browser origin refused; admit it in %s", EnvAllowedOrigins)
	}
	http.Error(w, fmt.Sprintf("origin not allowed: %s is not in %s", origin, EnvAllowedOrigins), http.StatusForbidden)
}

// corsMiddleware rejects browser origins outside the exact configured
// allowlist before they can reach a handler. Originless callers (native
// tools, curl, same-machine probes) remain usable; bearer authentication
// independently guards every private route.
/*
================
corsMiddleware
================
*/
func (api *API) corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		origin := strings.TrimSuffix(strings.TrimSpace(r.Header.Get("Origin")), "/")
		if origin != "" {
			if _, allowed := api.allowedOrigins[origin]; !allowed {
				RefuseOrigin(w, origin, OriginKeys(api.allowedOrigins))
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Add("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, "+releaseprotocol.Header)
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if r.Body != nil {
			r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
		}
		next.ServeHTTP(w, r)
	})
}

/*
================
browserSession

A browser route: it answers only the release protocols this shard
serves (releaseprotocol.RequireFrom its OldestProtocol), then requires an
authenticated session. The enter-world and transport tokens ride it, so a
tab the shard no longer serves reloads before it reaches the game.
================
*/
func (api *API) browserSession(next http.Handler) http.Handler {
	return releaseprotocol.RequireFrom(api.oldestProtocol, api.requireSession(next))
}

/*
================
requireSession
================
*/
func (api *API) requireSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		const prefix = "Bearer "
		authorization := r.Header.Get("Authorization")
		token := strings.TrimSpace(strings.TrimPrefix(authorization, prefix))
		claims, err := api.agentSessionVerifier.Verify(token, api.now())
		if !strings.HasPrefix(authorization, prefix) ||
			err != nil ||
			claims.ShardID != api.workerShardID ||
			!api.sessionAllowed(claims) {
			w.Header().Set("WWW-Authenticate", "Bearer")
			writeJSON(w, http.StatusUnauthorized, map[string]interface{}{
				"ok": false, "code": "UNAUTHORIZED",
			})
			return
		}
		identity := sessionIdentity{
			accountID: claims.AccountID,
			shardID:   api.workerShardID,
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(
			r.Context(),
			sessionIdentityContextKey{},
			identity,
		)))
	})
}

/*
================
requireRunning
================
*/
func (api *API) requireRunning(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !api.readiness.Ready() {
			code, message := api.readiness.Refusal("GameWorld")
			w.Header().Set("Retry-After", strconv.Itoa(readiness.RetryAfterSeconds))
			writeJSON(w, http.StatusServiceUnavailable, map[string]any{
				"ok":         false,
				"code":       code,
				"message":    message,
				"retryAfter": readiness.RetryAfterSeconds,
			})
			return
		}
		next.ServeHTTP(w, r)
	})
}

/*
================
sessionIdentityContextKey
================
*/
type sessionIdentityContextKey struct{}

/*
================
sessionIdentity
================
*/
type sessionIdentity struct {
	accountID string
	shardID   string
}

/*
================
requestIdentity
================
*/
func requestIdentity(r *http.Request) sessionIdentity {
	identity, _ := r.Context().Value(sessionIdentityContextKey{}).(sessionIdentity)
	return identity
}

/*
================
requestAccountID
================
*/
func requestAccountID(r *http.Request) string {
	return requestIdentity(r).accountID
}

/*
================
requestShardID
================
*/
func requestShardID(r *http.Request) string {
	return requestIdentity(r).shardID
}

/*
================
writeJSON
================
*/
func writeJSON(w http.ResponseWriter, status int, body interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(body); err != nil {
		log.Warnf("agentapi: encoding response: %v", err)
	}
}

/*
================
decodeJSONRequest
================
*/
func decodeJSONRequest(body io.Reader, destination interface{}) error {
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(destination); err != nil {
		return err
	}
	var trailing interface{}
	if err := decoder.Decode(&trailing); err != io.EOF {
		if err == nil {
			return fmt.Errorf("multiple JSON values")
		}
		return fmt.Errorf("trailing JSON: %w", err)
	}
	return nil
}

/*
================
OriginKeys

An allowlist's origins, for the refusal's log line.
================
*/
func OriginKeys[V any](origins map[string]V) []string {
	keys := make([]string, 0, len(origins))
	for origin := range origins {
		keys = append(keys, origin)
	}
	return keys
}
