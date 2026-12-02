# Job War Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the Job War Behemoth caravan event (scheduled, rewarded, persistent) behind `SRO_JOB_WAR`, porting the POC's validated mechanics.

**Architecture:** Pure rules in `internal/game/jobwar` (config, schedule, routes, the run's phase machine, the participation ledger, reward computation, the goods marker), a SQLite ledger in `internal/platform/jobwar`, the POC actor in the monster simulation, guarded seams in `internal/game/action`, thin wiring in `cmd/services/sro-gameworld`.

**Tech Stack:** Go (server), SQLite (the `platform/jobhonor` pattern), TypeScript (client-next), the repo's `pnpm task` gates.

**Spec:** `docs/features/JOB_WAR.md`

## Global Constraints

- Flag `SRO_JOB_WAR`, off by default; off is native: no ref row, no hook, no tick, no opcode handler. Code marked "port-only, not native".
- Never change native jobbing, players' transports (HP, scale, cargo, sale) or Job Honor's own rules.
- id Software style: file and function banners, named constants, few parameters (AGENTS.md).
- Source: the POC is commit `8d8cda210` on `spike/caravan-poc` (worktree `C:\Users\cedri\Dev\dev-opensro\opensro-caravan-poc`; files `*caravan_event*`, the `caravan-route` tool, `apps/client-next/.../caravan-event.ts`). Read it, never modify it.
- Do not carry the POC's PR #4216 commit (`movement.ts`, `movement-position-resync.test.mjs`, the `core.ts` hunk).
- Run Go tests from `apps/server`: `go test ./internal/game/jobwar/ -run <Test> -count=1`. Before each commit of server code: `pnpm task check:server:changed`. Client: `pnpm --filter @sro/client-next verify:quick` and `node tools/run-tests.mjs <test>` from `apps/client-next`; `pnpm task check:format`.
- Commit per task on `feature/jobwar` (owner approved 2026-11-24). Never push.
- Radius default 600 world units; thresholds 11/14 min; kills cap 5, victim cooldown 300 s; thief load stars 5, cap 2, sale window 60 min; teleport cooldown 60 s; load defaults 10 % / 30 s / 3 heaps / 8 max / 20 qty / 45 s; speed 35; ferry wait 20 s, grace 60 s; arrival 60 s; flush 30 s.

## Review Focus

- A restart during a run: on boot the open run settles with what was acquired, no Behemoth respawns (Task 10 test `TestJobWarBootSettlesOpenRun`).
- A pending reward when the player logs in on another character of the same account: only the earning character is paid, once (Task 9 test `TestJobWarPendingPaidOnceToEarner`).
- Gold at the character's ceiling: gold credited up to the ceiling, the rest dropped and logged, job EXP and honor still paid (Task 9 test `TestJobWarPayCapsGold`).
- A route that can never finish (the actor cannot spawn after a ferry): the run interrupts after `maxRunFactor` (builder's call: 2) x the route's estimated duration and settles (Task 5 test `TestRunInterruptsPastMaxDuration`).
- A GM `start` or `reload` while a run is live, or an invalid file on reload: refused, the live run and config untouched (Task 3 `TestParseConfigRefusesWholeFile`, Task 10 `TestJobWarGMStartRefusedWhileLive`).

---

### Task 0: Snapshot the POC (done)

- [x] POC committed on `spike/caravan-poc` as `8d8cda210` (2026-11-24). Port from that commit (`git show 8d8cda210:<path>`); the recorded route is the ignored file `C:\Users\cedri\Dev\dev-opensro\opensro-caravan-poc\temp\caravan-route.json`.

### Task 1: The event actor in the simulation

**Files:**
- Create: `apps/server/internal/game/world/monster/jobwar.go` (port of POC `monster/caravan_event.go`), `apps/server/internal/game/world/simulation/jobwar_actor.go` (port of POC `simulation/caravan_event.go`), `apps/server/internal/game/world/simulation/jobwar_actor_test.go`
- Modify (port the POC hunks, renamed): `monster/jobmonster.go`, `monster/textdata.go`, `simulation/monsterinterest.go`, `monsterstate.go`, `monsterstate_abnormal.go`, `monsterstate_damage.go`, `monsterstate_impact.go`, `monsterstate_mover.go`, `monsterhostility.go`, `gmmonster.go`, `enterworld/monsterobjectlist.go`, `enterworld/devdeps.go`, `action/skillrelations.go`, `action/areacandidates.go`

**Interfaces:**
- Produces (monster): `const EnvJobWar = "SRO_JOB_WAR"`; `func JobWarEnabled() bool`; `func AppendJobWarActor(refs ...)` (POC `AppendCaravanEvent` signature); `RefObj.EventActor bool` replaces the POC's `TrainingDummy` + `CaravanTransport` pair: every POC `CaravanTransport` check reads `EventActor`; `JobWarActorRef uint32 = 22476`.
- Produces (simulation, on `*MonsterState`): `SpawnJobWar(division string, at Spawn) (uint32, bool)`, `MoveJobWar(gid uint32, to Spawn, speed float64) MoveResult` (POC `MoveCaravanEvent` with speed as argument), `JobWarHP(gid uint32) (uint32, uint32, bool)` (current, max), `HealJobWar(gid uint32)`, `DespawnJobWar(gid uint32)`, `SetJobWarDamagePercent(uint32)`, `SetJobWarImmune(bool)`, `SetJobWarAttackerWindow(ms int64)`, `SetJobWarMinContribution(permille uint32)`, `SetJobWarArea(bool)`, `SetJobWarAccountOf(func(gid uint32) (string, bool))`, `JobWarAttackers() int`, `ResetJobWarAttackers()`, `const JobWarHPFloor = 1`.
- Change from the POC: the group counts distinct **accounts** (`accountOf`, unknown gid keys by gid), each counted only when its damage inside the window reaches `minContribution` permille of max HP. `accountOf` must not take a division lock (it is called under `MonsterState.mu`).

- [ ] **Step 1: Port the POC simulation tests renamed** (`TestJobWarHitFloorHealDespawn`, `TestJobWarScaledHitReachesTheFloor`, `TestJobWarTakesNoStatus`, `TestJobWarGroupScale`, `TestJobWarIgnoresItsAttackers`, `TestJobWarRefusesGMSpawns`, `TestJobWarAreaSwitch`, `TestJobWarSpawnPayload`, `TestJobWarWalksAcrossARegionWithNoViewer`) and the POC enterworld/action admission tests, plus:

```go
func TestJobWarGroupCountsAccounts(t *testing.T) {
	// gids 11 and 12 map to account "a", 13 to "b"; each hits above the contribution
	// within the window: JobWarAttackers() == 2.
}
func TestJobWarGroupNeedsContribution(t *testing.T) {
	// SetJobWarMinContribution(50) (5 %): an account whose window damage is 4 % of max HP
	// does not count: JobWarAttackers() == 1 with one contributor and one below.
}
func TestJobWarOffAddsNoRef(t *testing.T) {
	// with SRO_JOB_WAR unset, AppendJobWarActor leaves the ref table unchanged (no 22476 EventActor row).
}
func TestJobWarDebitOnlyTouchesEventActor(t *testing.T) {
	// an ordinary monster under the same switches (damage 10 %, immune on) loses the full hit.
}
```

- [ ] **Step 2:** Run `go test ./internal/game/world/... ./internal/game/enterworld/ ./internal/game/action/ -run 'JobWar' -count=1`: FAIL (undefined).
- [ ] **Step 3:** Port the POC code under the new names; add the account grouping and contribution.
- [ ] **Step 4:** Rerun Step 2: PASS. Run `pnpm task check:server:changed`: PASS.
- [ ] **Step 5:** Commit `feat(server): job war event actor in the monster simulation (port-only)`.

### Task 2: Applied damage on the hit result (D11)

**Files:** locate where the hit result's damage number is encoded (start from `monsterstate_impact.go` `applied` and its caller in `internal/game/action`); test next to it.

**Interfaces:** Consumes Task 1's debit. Produces nothing new; the number shown equals `applied` for `EventActor` only.

- [ ] **Step 1: Failing test** `TestJobWarHitShowsAppliedDamage`: a 10 000 hit on the event actor at `damagePct` 10, alone, shows 1 000 in the encoded hit result; while immune it shows 0; the same hit on an ordinary monster shows 10 000.
- [ ] **Step 2:** Run it: FAIL (shows 10 000).
- [ ] **Step 3:** Carry the applied debit to the encoder for `EventActor` refs only, the smallest change on that path.
- [ ] **Step 4:** Run it plus `pnpm task check:server:changed`: PASS.
- [ ] **Step 5:** Commit `feat(server): job war shows the Behemoth's applied damage`.

### Task 3: Config and goods marker

**Files:** Create `apps/server/internal/game/jobwar/config.go`, `marker.go`, `config_test.go`, `marker_test.go`, `apps/server/internal/game/jobwar/testdata/jobwar.json` (the spec's example with non-zero rewards).

**Interfaces:**
- Produces: `type Reward struct{ Gold, JobExp, Honor int64 }`; `type Rewards struct{ HunterBase, HunterBonus, HunterKill, ThiefKill, ThiefLoad Reward }`; `type RouteConfig struct{ File string; Speed float64; FerryWaitS, FerryGraceS, ArrivalS, HunterBaseMinutes, HunterBonusMinutes int }`; `type LoadConfig struct{ DamagePct, GroupWindowS, MinContributionPct, Heaps, HeapsMax, GoodsQty, CooldownS, MaxLoadsPerRun int; Area bool; Goods []string }`; `type Slot struct{ At time.Duration; Days []time.Weekday; Route string }` (nil Days = daily); `type Config struct{ Schedule []Slot; AnnounceMinutes []int; Radius float64; Routes map[string]RouteConfig; Load LoadConfig; TeleportCooldownS int; KillCap, KillVictimCooldownS int; LoadStars, LoadCap, SaleWindowMinutes int; DailyGoldCap int64; Rewards Rewards }`; `func ParseConfig(data []byte, goodsKnown func(codename string) bool) (Config, error)`; `func Defaults() Config` (the Global Constraints values, rewards zero); `const MarkerPrefix`; `func Marker(runID string) string`; `func ParseMarker(owner string) (runID string, ok bool)`.
- JSON keys are exactly the spec's example; unknown keys refuse; every int has a range (refuse out of range).

- [ ] **Step 1: Failing tests:**

```go
func TestParseConfigExample(t *testing.T)            // testdata parses; Routes["donwhang-hotan"].HunterBaseMinutes == 11, Radius == 600, LoadCap == 2
func TestParseConfigRefusesWholeFile(t *testing.T)    // one unknown goods codename, one unknown key, bonus < base minutes, radius 0: each refuses with an error naming the field
func TestParseConfigDefaults(t *testing.T)            // "{}" plus one route gives Defaults() values
func TestMarkerRoundTrip(t *testing.T)                // ParseMarker(Marker("20261124-2000-donwhang-hotan")) == that id, ok
func TestMarkerNeverAnAlias(t *testing.T)             // every alias the job-alias validator accepts (table from its charset) fails ParseMarker; Marker(id) fails the validator
```

- [ ] **Step 2:** Run `go test ./internal/game/jobwar/ -count=1`: FAIL.
- [ ] **Step 3:** Implement. For `TestMarkerNeverAnAlias`, find the job alias validator (`rg -n "Alias" internal/game --path-separator //`) and call it; if none constrains the charset, add a reservation refusing the prefix at alias creation behind `JobWarEnabled()` and test it there.
- [ ] **Step 4:** Rerun: PASS.
- [ ] **Step 5:** Commit `feat(server): job war config file and goods marker`.

### Task 4: Routes and schedule

**Files:** Create `jobwar/route.go`, `jobwar/schedule.go`, tests; move the waypoint type out of `cmd/tools/caravan-route/main.go` into `route.go` and port the tool as `apps/server/cmd/tools/jobwar-route/main.go` using it; add `apps/server/data/jobwar/routes/donwhang-hotan.json` (the user's recorded route, POC `temp/caravan-route.json`) and `apps/server/data/jobwar/jobwar.json` (defaults, schedule empty). Confirm the data directory convention with `rg -n "SRO_EVENT_BOT_FILE" --path-separator //` first and follow it.

**Interfaces:**
- Produces: `type Waypoint struct{ Name string; Region uint16; X, Y, Z float32; Ferry bool }`; `func ParseRoute(data []byte) ([]Waypoint, error)` (POC rules: at least 2 points, a ferry flag never on the last); `func EstimateDuration(wps []Waypoint, speed float64, ferryWaitS int) time.Duration`; `type Occurrence struct{ Slot Slot; Start time.Time }`; `func NextOccurrence(cfg Config, now time.Time, loc *time.Location) (Occurrence, bool)` built on `world/schedule.Window`; `func CheckOverlap(cfg Config, durations map[string]time.Duration) error`.

- [ ] **Step 1: Failing tests:** `TestParseRouteDonwhangHotan` (the shipped file parses, 88 waypoints, exactly one ferry); `TestEstimateDurationDonwhangHotan` (between 18 and 21 min at speed 35); `TestNextOccurrenceDailyAndWeekday` (20:00 daily at 19:59 gives today 20:00, at 20:01 tomorrow; a Saturday-only slot on Thursday gives Saturday); `TestCheckOverlap` (20:00 and 20:10 on a 19-min route refuse; 20:00 and 20:30 pass).
- [ ] **Step 2:** Run: FAIL.  **Step 3:** Implement.  **Step 4:** Run: PASS; `go run ./cmd/tools/jobwar-route -h` prints usage.
- [ ] **Step 5:** Commit `feat(server): job war route library and schedule`.

### Task 5: The run's phase machine

**Files:** Create `jobwar/run.go`, `jobwar/run_test.go` (port of the POC controller's walk, ferry, load cycle and end-of-road decisions, without I/O).

**Interfaces:**
- Consumes: Tasks 3-4 types.
- Produces: `type Phase uint8` (`PhaseAnnounced`, `PhaseRoad`, `PhaseFerry`, `PhaseArrived`, `PhaseDone`); `type Actor interface{ Spawn(at Waypoint) (uint32, bool); Move(gid uint32, to Waypoint, speed float64) (arrived, blocked bool); HP(gid uint32) (cur, max uint32, ok bool); Heal(gid uint32); SetImmune(on bool); Attackers() int; Despawn(gid uint32) }`; `type EventKind uint8` (`EventAnnounce`, `EventDeparted`, `EventFerry`, `EventLoad`, `EventArrived`, `EventEnded`, `EventInterrupted`); `type Event struct{ Kind EventKind; Minutes, Heaps int; At Waypoint }`; `type Run struct{ ID, Route string; Phase Phase; Pose Waypoint; Loads int; ... }`; `func NewRun(occ Occurrence, route []Waypoint, rc RouteConfig, lc LoadConfig, announce []int) *Run`; `func (r *Run) Tick(nowMs int64, a Actor) []Event`; `func (r *Run) Interrupt(a Actor) []Event`; `func RunID(occ Occurrence) string` (`YYYYMMDD-HHMM-<route>`).
- Rules from the POC: skip a waypoint after 3 blocked legs, never a ferry dock or the last; failed spawn retries every 2 s; heaps = `min(Heaps + n - 1, HeapsMax)`; after a load heal + immune `CooldownS`; arrived = immune, no loads, despawn after `ArrivalS`; interrupt after `maxRunFactor` (2) x the estimate.

- [ ] **Step 1: Failing tests** with a fake actor and clock: `TestRunAnnouncesThenDeparts` (events at -10/-5/-1 min then `EventDeparted`); `TestRunLoadAtFloor` (HP 1 with 5 attackers, heaps 3, max 8 gives `EventLoad{Heaps: 7}`, then Heal + immune, no load during cooldown); `TestRunLoadCapsPerRun` (`MaxLoadsPerRun` 2: the third floor drops nothing and heals); `TestRunFerryRespawnsKeepingHP`; `TestRunSkipsAfterThreeBlocks` (dock never skipped); `TestRunArrivalImmuneThenDespawn`; `TestRunInterruptsPastMaxDuration`; `TestRunInterruptDespawns`.
- [ ] **Step 2:** FAIL.  **Step 3:** Implement.  **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): job war run phases, walker and load cycle`.

### Task 6: The participation ledger

**Files:** Create `jobwar/ledger.go`, `jobwar/ledger_test.go`.

**Interfaces:**
- Produces: `type Role uint8` (`RoleNone`, `RoleHunter`, `RoleThief`); `type Sample struct{ CharID int64; Gid uint32; Account string; Role Role; Alive, OpenWorld bool; Dist float64 }`; `type Notice struct{ CharID int64; Text string }`; `func NewLedger(runID string, cfg Config, rc RouteConfig) *Ledger`; `func (l *Ledger) Sample(nowMs, stepMs int64, samples []Sample, ferryGrace bool) []Notice` (engages and adds presence for hunters in radius, or in ferry grace if in radius at boarding); `func (l *Ledger) Engage(s Sample) bool` (false: the account already earns with another character or role; first refusal per character returns a notice); `type Kill struct{ Killer, Victim Sample }`; `func (l *Ledger) CreditKill(k Kill, nowMs int64) (count int, credited bool)`; `func (l *Ledger) OpenLoad(s Sample, stars uint8, qty int)`; `func (l *Ledger) SoldMarked(s Sample, qty int, afterArrivalMs int64) (bonus bool)`; `func (l *Ledger) AccountOf(gid uint32) (string, bool)` (concurrency-safe, read by the simulation); `func (l *Ledger) Snapshot() ([]byte, error)`; `func RestoreLedger(data []byte, cfg Config, rc RouteConfig) (*Ledger, error)`.

- [ ] **Step 1: Failing tests:** `TestPresenceCumulative` (in, out, in: 11 min cumulated crosses base, notice once); `TestPresencePausedWhenDeadOrAway`; `TestPresenceFerryGrace`; `TestOneRoleOneCharacterPerAccount` (hunter A1 engaged; thief A2 and hunter A3 of the same account refused, notice once each); `TestTraderNeverEngages`; `TestSuitSwapStopsEarning` (acquired base kept); `TestKillRules` (opposite suits only, victim in radius, same account refused, pair cooldown 300 s, cap 5, killer must be earning); `TestThiefLoadBonus` (5-star load of 120 sold in two parts gives one bonus at completion; a 4-star none; third 5-star load refused by cap 2; sale after the window none); `TestLedgerSnapshotRoundTrip`.
- [ ] **Step 2:** FAIL.  **Step 3:** Implement.  **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): job war participation ledger`.

### Task 7: Reward computation

**Files:** Create `jobwar/rewards.go`, `jobwar/rewards_test.go`.

**Interfaces:**
- Produces: `type PayoutKind string` (`"hunter-base"`, `"hunter-bonus"`, `"hunter-kill"`, `"thief-kill"`, `"thief-load"`); `type Payout struct{ RunID string; CharID int64; Account string; Role Role; Kind PayoutKind; Seq int; Reward Reward }`; `func Settle(l *Ledger, rw Rewards) []Payout` (one row per acquired item; kills one row each, `Seq` 1..n); `func LoadPayout(l *Ledger, s Sample, seq int, rw Rewards) Payout`.

- [ ] **Step 1: Failing tests:** `TestSettleHunter` (14 min + 3 kills gives base, bonus, 3 kill rows with the configured triples); `TestSettleNoThiefStillPaysBase` (D4); `TestSettleInterruptedPaysAcquiredOnly` (9 min: nothing; 12 min: base only); `TestSettleZeroRewardSkipped` (an all-zero triple makes no row).
- [ ] **Step 2:** FAIL.  **Step 3:** Implement.  **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): job war reward settlement`.

### Task 8: The persistent ledger

**Files:** Create `apps/server/internal/platform/jobwar/jobwar.go`, `jobwar_test.go` (follow `internal/platform/jobhonor/jobhonor.go`: `Open`, short lock, flush with the lock released).

**Interfaces:**
- Produces: `func Open(dir string, now func() time.Time) (*Store, error)`; `func (s *Store) SaveRun(id, route string, phase uint8, ledger []byte)`; `func (s *Store) OpenRuns() ([]RunRecord, error)` (`RunRecord{ID, Route string; Phase uint8; Ledger []byte}`); `func (s *Store) AddPayouts(p []jobwar.Payout)`; `func (s *Store) Unpaid(charID int64) []jobwar.Payout`; `func (s *Store) MarkPaid(p jobwar.Payout) error` (called after the credit; writes through at once; idempotent); `func (s *Store) GoldPaidToday(account string, day time.Time) int64`; `func (s *Store) Flush() error`; `func (s *Store) Close() error`. Key of a payout: `(RunID, CharID, Kind, Seq)`, unique.

- [ ] **Step 1: Failing tests:** `TestStoreReopenKeepsUnpaid` (add, flush, close, reopen: `Unpaid` returns it); `TestStoreMarkPaidIdempotent` (a second `MarkPaid` is a no-op without error, `Unpaid` empty); `TestStoreDuplicatePayoutIgnored`; `TestStoreOpenRuns`; `TestStoreDailyGold`.
- [ ] **Step 2:** FAIL.  **Step 3:** Implement.  **Step 4:** PASS + `pnpm task check:server:changed`.
- [ ] **Step 5:** Commit `feat(server): job war persistent ledger`.

### Task 9: Action seams

**Files:** Create `apps/server/internal/game/action/jobwar.go` (hooks, payment), `jobwar_goods.go` (drop, sale, stars), `jobwar_teleport.go` (port of POC teleport), tests `jobwar_test.go`, `jobwar_goods_test.go`, `jobwar_teleport_test.go`. Modify (guarded, minimal): the character record in `internal/domain` (`JobWarPaid []string`, `json:"jobWarPaid,omitempty"`; follow `internal/data/store/schema.go`'s rules for a new record field, version bump included if they require one), `tradepickup.go:171` (no `openStealRun` for marked goods), `commerce.go` sale (no `scoreTradeSale` for a marked part; call the sale hook after commit), the honor "goods at stake" check in `jobhonor.go` (marked cargo is no stake), the job kill commit next to `postJobKillNotice` (kill hook), `tradetiers.go` (extract `caravanTierRows(c, rows)`; `caravanTier` calls it), the world-entry completion (pending payment; locate it with `rg -n "func (rt \*Runtime) .*Enter" internal/game/action --path-separator //`).

**Interfaces:**
- Consumes: Tasks 3, 6, 7, 8.
- Produces: `type JobWarHooks interface{ GoodsSold(c *enterworld.Character, runID string, qty int, stars uint8, now time.Time) []wire.Frame; JobKill(killer, victim *enterworld.Character, victimAt simulation.Spawn, now time.Time) []RecipientFrames; Pending(c *enterworld.Character) []jobwar.Payout; Paid(p jobwar.Payout) error }`; field `Runtime.JobWar JobWarHooks` (nil: off, every seam a no-op); `func (rt *Runtime) JobWarDropGoods(division string, gid uint32, at simulation.Spawn, codename string, qty uint16, runID string, nowMs int64) []wire.Frame`; `func (rt *Runtime) PayJobWar(division string, c *enterworld.Character, p jobwar.Payout) []wire.Frame` (idempotent: inside the character's door, skip the credit when `c.JobWarPaid` already holds the payout key, else credit and append the key together; `MarkPaid` after the door; gold up to the character's ceiling and to what `dailyGoldCap` leaves the account today (`Store.GoldPaidToday`), `addJobExperience`, `JobHonor.AwardJobHonor` when set); `func (rt *Runtime) RegisterJobWarTeleport(hub *transport.Hub, where func() (simulation.Spawn, bool), cooldownMs int64)` (POC, plus traders refused); `func (rt *Runtime) JobWarSample(division string, at simulation.Spawn) []jobwar.Sample` (reads characters inside the division read door).

- [ ] **Step 1: Failing tests (goods lifecycle, spec table):** `TestJobWarGoodsDropMarked`; `TestJobWarGoodsPickupRules` (thief with transport loads, trader and hunter refused); `TestJobWarGoodsMergeOnlySameRun` (same run merges, native goods and another run never); `TestJobWarGoodsCargoSplitKeepsMarker`; `TestJobWarGoodsStorageRefusedNatively`; `TestJobWarGoodsScatterKeepsMarker` (transport death, another thief picks); `TestJobWarGoodsLogoutDropKeepsMarker`; `TestJobWarGoodsRecordRoundTrip` (cargo rows through the store keep `tradeOwner`); `TestJobWarSaleNativeCreditUnchanged` (same credit, job EXP and pool with the event on and off); `TestJobWarSaleElsewhereNoBonus`.
- [ ] **Step 2: Failing tests (honor, kills, payment, teleport):** `TestJobWarHonorIgnoresMarkedGoods` (a real steal run, then marked pickup and sale: the steal still scores, the marked sale scores 0); `TestJobWarKillHookOppositeSuits`; `TestJobWarPendingPaidOnceToEarner`; `TestJobWarPayIdempotentAfterCrash` (credit and key applied, `MarkPaid` never ran: the retry credits nothing and marks paid); `TestJobWarPaidKeysBounded` (keys of runs older than 30 days are pruned on append); `TestJobWarPayCapsGold`; `TestJobWarPayHonorOffSkips`; `TestJobWarTeleportRefusesTrader` (plus the ported POC teleport tests); `TestJobWarSeamsOffAreNative` (`rt.JobWar == nil`: pickup, sale, kill and entry identical to main).
- [ ] **Step 3:** Run `go test ./internal/game/action/ -run 'JobWar|TradeTier|Honor' -count=1`: the new ones FAIL, existing `TradeTier`/`Honor` tests PASS.
- [ ] **Step 4:** Implement.
- [ ] **Step 5:** Rerun Step 3: all PASS; `pnpm task check:server:changed`: PASS.
- [ ] **Step 6:** Commit `feat(server): job war seams: marked goods, kills, payment, teleport`.

### Task 10: Wiring, announcements, GM console

**Files:** Create `apps/server/cmd/services/sro-gameworld/jobwar.go` (controller: env, config load, store open, boot settlement, tick goroutine, `JobWarHooks` implementation, simulation `Actor` adapter), `jobwar_gm.go` (the `/LOADMONSTER` ref 22476 carrier from the POC), `jobwar_test.go`. Modify `wiring.go`, `wiring_gameplay.go`, `wiring_register.go` (POC call sites renamed).

**Interfaces:**
- Consumes: everything above.
- Env: `SRO_JOB_WAR`, `SRO_JOB_WAR_FILE`, `SRO_JOB_WAR_DIR` (default: the directory `wiring_jobhonor.go` uses), `SRO_JOB_WAR_RECORD`, `SRO_JOB_WAR_MARKS`.
- Tick every 1 s: schedule, `Run.Tick`, events to notices (`rt.announce` with a new `announceJobWar` kind) and goods drops, every 2 s `JobWarSample` into `Ledger.Sample` and the map sign 0x3FD6, flush every 30 s and on each phase change, settlement then `PayJobWar` for online earners.
- GM ops (type byte): 1 start (count = route index, 0 = next scheduled), 2 here, 3 stop, 4 heal, 5 aoe on, 6 aoe off, 7 status, 8 mark, 9 reload, 10 record on, 11 record off, 12 ferry, 13 immune on, 14 immune off, 15 who, 16 settle; tune: 20 damage %, 21 heaps, 22 qty, 23 cooldown s, 24 radius (count x 10 units), 25 contribution %. Every op answers the GM by notice.

- [ ] **Step 1: Failing tests:** `TestJobWarOffInstallsNothing`; `TestJobWarBootSettlesOpenRun` (store holds a `PhaseRoad` run with 12 min presence: boot writes the base payout and no actor spawns); `TestJobWarGMStartRefusedWhileLive`; `TestJobWarGMReloadInvalidKeepsConfig`; `TestJobWarGMReplies` (status, who, tune answer the GM); `TestJobWarFullRunFakeActor` (scheduled start to settlement on a 3-waypoint route with one ferry: announce, depart, a load, arrival, payouts written).
- [ ] **Step 2:** FAIL.  **Step 3:** Implement (port the POC controller pieces not already in `jobwar`).  **Step 4:** PASS + `pnpm task check:server:changed`.
- [ ] **Step 5:** Commit `feat(server): job war controller, schedule, notices and GM console`.

### Task 11: Client

**Files:** Port POC client changes renamed: create `apps/client-next/src/engine/foundation/gameplay/jobwar.ts` (from `caravan-event.ts`), modify `gm-command.ts`, `actor-advance.ts`, `minimap-markers.ts`, `world-map.ts`, `map-teleport.ts`, `ui.ts`, `contracts/gameplay.ts`, `gameplay.ts`, `beta-map.ts`; test `apps/client-next/tests/runtime/jobwar.test.mjs` (from `caravan-event.test.mjs`).

**Interfaces:** `JOB_WAR_REF = 22476`, `JOB_WAR_SCALE = 2`, `jobWarBehemoth(entity)` (kind "cos", ref 22476, no owner); GM `/jobwar` with the Task 10 op table; command `{ kind: "jobwar-teleport" }`; opcodes 0x3FD6 / 0x7FC8.

- [ ] **Step 1: Failing test** additions: the Task 10 op table maps every word (`start 1` gives type 1 count 1, `tune radius 60` gives type 24 count 60); a player-owned 22476 COS is not scaled.
- [ ] **Step 2:** `node tools/run-tests.mjs jobwar`: FAIL.  **Step 3:** Port.  **Step 4:** PASS; `pnpm --filter @sro/client-next verify:quick` and `pnpm task check:format`: PASS.
- [ ] **Step 5:** Commit `feat(client): job war map sign, teleport and GM console`.

### Task 12: Local playtest and balancing

- [ ] **Step 1:** Launcher `temp/start-jobwar.bat` (from the POC launcher, `SRO_JOB_WAR=1`, log `temp/jobwar.log`); start only with the owner's go-ahead, never killing `opensro-manager.exe`.
- [ ] **Step 2:** Owner plays a full run (hunter, thief, AoE, ferry, teleport, a restart mid-run, a reconnection with marked goods, a resale at Thief Town).
- [ ] **Step 3:** Set the reward amounts and load values the owner chooses into `data/jobwar/jobwar.json`; check a 5-star thief load is reachable within one run with them.
- [ ] **Step 4:** Update `docs/features/JOB_WAR.md` with the final defaults; commit `docs: job war defaults after playtest`.
