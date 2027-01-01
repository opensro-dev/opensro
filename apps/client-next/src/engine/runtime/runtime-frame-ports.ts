/*
===========================================================================

runtime-frame-ports.ts - what the runtime's frame loop reaches

The ports runtime.ts hands its frame loop (runtime-frame.ts). The owners
with a contract (contracts/runtime.ts, assets.ts, input.ts) are picked
from it; the others are declared here with exactly the calls the loop
makes, so the owner modules stay runtime.ts's alone (ownership.json)
and every call the loop makes is a grant in execution-contract.json.

===========================================================================
*/

import type { FreeCameraKeys } from "@/engine/foundation/rendering/free-camera";
import type { NativeCadence } from "@/engine/foundation/rendering/native-cadence";
import type { AssetOwner } from "@/engine/contracts/assets";
import type { SoundListener } from "@/engine/contracts/audio";
import type { CameraScript } from "@/engine/contracts/camera-script";
import type { DamageText } from "@/engine/contracts/damage-text";
import type { EffectRecord } from "@/engine/contracts/effects";
import type { FireworksShown } from "@/engine/contracts/fireworks";
import type { CreationSnapshot, FrontendSnapshot } from "@/engine/contracts/frontend";
import type { GameplayState, Pose, SpectatorFocus, WorldClockSeed } from "@/engine/contracts/gameplay";
import type { CameraInput, InputOwner } from "@/engine/contracts/input";
import type { MallPreviewState } from "@/engine/contracts/item-mall";
import type { Degradation } from "@/engine/contracts/network";
import type { BerserkGauge, VisualFeedback } from "@/engine/contracts/orb";
import type { FrameWork, Platform, ReleaseNotice, Renderer, SimulationHost } from "@/engine/contracts/runtime";
import type { FollowCameraTarget } from "@/engine/contracts/scene";
import type { CharacterRecord, SessionState, SuitRuleFlags } from "@/engine/contracts/session";
import type { UiSemantics, UiView } from "@/engine/contracts/ui";
import type { EntityState, WorldTravel } from "@/engine/contracts/world";
import type { FrameProbe } from "./frame-probes";
import type { Lifetime } from "./runtime-lifetime";
import type { AssetFailure, createIncidents } from "./runtime-incidents";
import type { createUiEvents } from "./runtime-ui-events";
import type { createRuntimeFireworks } from "./runtime-fireworks";
import type { createRuntimeKeys } from "./runtime-keys";
import type { createHover } from "./runtime-hover";
import type { createWorldPublication } from "./runtime-world-publication";
import type { createSimulationClock } from "./runtime-simulation-clock";
import type { createSelection } from "./runtime-selection";
import type { createSoundCues } from "./runtime-sound-cues";
import type { createMovementTrace } from "./runtime-movement-trace";
import type { createWorldEntry } from "./runtime-world-entry";
import type { StatusPorts } from "./runtime-status";
import type { createTelemetry } from "./runtime-telemetry";
import type { createSessionCommands } from "./runtime-session-commands";
import type { createWorldInput } from "./runtime-world-input";
import type { createRuntimeErrors } from "./runtime-errors";

/*
================
FrameLoop

What the running loop answers for the stages only it holds.
================
*/
export interface FrameLoop {
	// The interface's loading screen is up (runtime-ui-stage.ts).
	loadingVisible(): boolean;
}

/*
================
RuntimeState

What runtime.ts and its frame loop both read: the session state the
worker published last (receiveSession writes it).
================
*/
export interface RuntimeState {
	session: SessionState | null;
}

/*
================
FramePorts

What the frame loop reaches, as runtime.ts hands it over. The owners
with a contract (contracts/runtime.ts, assets.ts, input.ts) are picked
from it; the others are declared here with exactly the calls the loop
makes, so the owner modules stay runtime.ts's alone (ownership.json).
The stages runtime.ts keeps internal come as they are.
================
*/
export interface FramePorts {
	readonly restart?: string | undefined;
	readonly lifetime: Lifetime;
	readonly dispose: () => void;
	readonly state: RuntimeState;
	readonly input: Pick<InputOwner, "blindHeld" | "camera" | "drain" | "dropNamesHeld" | "error">;
	readonly simulation: Pick<
		SimulationHost,
		"delivery" | "error" | "poll" | "pollSession" | "pollWorld" | "sendInput"
	>;
	readonly frameWork: FrameWorkPort;
	readonly framePacing: { admit( now: number, foreground: boolean ): boolean; };
	readonly renderer: Pick<
		Renderer,
		| "audioListener"
		| "characterStats"
		| "error"
		| "frame"
		| "frameQueueFull"
		| "maintenance"
		| "phase"
		| "setCharacterPreview"
		| "setDamageText"
		| "setFireworks"
		| "setFrameWork"
		| "setSelectionDecal"
		| "setTeleportGates"
		| "setWeather"
		| "setWorldClock"
		| "setWorldLayers"
		| "worldStats"
	>;
	readonly characters: CharactersPort;
	readonly assets: Pick<AssetOwner, "health" | "progress">;
	readonly platform: Pick<
		Platform,
		| "connectionReturned"
		| "presentLoading"
		| "presentUi"
		| "presentUpdate"
		| "readUiViewport"
		| "readViewport"
		| "report"
		| "setKeepAwake"
		| "visibilityReturned"
	>;
	readonly presentation: PresentationPort;
	readonly frontend: FrontendPort;
	readonly frontendReadiness: FrontendReadinessPort;
	readonly ui: UiPort;
	readonly audio: AudioPort;
	readonly fireworks: Pick<ReturnType<typeof createRuntimeFireworks>, "shown">;
	readonly world: WorldPort;
	readonly navigation: NavigationPort;
	readonly releaseWatch: ReleaseWatchPort;
	readonly uiCadence: NativeCadence;
	readonly telemetry: ReturnType<typeof createTelemetry>;
	readonly publication: ReturnType<typeof createWorldPublication>;
	readonly clock: ReturnType<typeof createSimulationClock>;
	readonly sounds: ReturnType<typeof createSoundCues>;
	readonly selection: ReturnType<typeof createSelection>;
	readonly keys: ReturnType<typeof createRuntimeKeys>;
	readonly trace: ReturnType<typeof createMovementTrace>;
	readonly entry: ReturnType<typeof createWorldEntry>;
	readonly hover: ReturnType<typeof createHover>;
	readonly incidents: ReturnType<typeof createIncidents>;
	readonly uiEvents: ReturnType<typeof createUiEvents>;
	readonly sessions: ReturnType<typeof createSessionCommands>;
	readonly worldInput: ReturnType<typeof createWorldInput>;
	readonly runtimeErrors: ReturnType<typeof createRuntimeErrors>;
	/** The character presentation's inputs before its step (runtime.ts: the mover's frame, the mall outfit). */
	readonly prepareCharacters: ( now: number, worldPresented: boolean ) => void;
}

/*
================
FrameWorkPort

The frame budget owner (frame-work.ts) as the loop drives it.
================
*/
export interface FrameWorkPort extends FrameWork {
	begin( now: number, visible: boolean ): void;
	cpuMs(): number;
	display( now: number, visible: boolean ): void;
	hold(): void;
	recordCpu( cpuMs: number ): void;
	resume(): void;
	suspend(): void;
}

/*
================
CharactersPort
================
*/
export interface CharactersPort {
	completeStaged?(): boolean;
	cameraTarget(): FollowCameraTarget | null;
	crestSource( marksBase: string | undefined, prefix: number | undefined ): void;
	damageText(): readonly DamageText[];
	dockReady(): boolean;
	effectCatalog(): Readonly<Record<string, EffectRecord>> | null;
	error(): string | null;
	eventRain(): boolean;
	frameWork( work: FrameWork ): void;
	mallPreviewState(): MallPreviewState;
	orbGauge(): BerserkGauge;
	receiveFeedback( events: readonly VisualFeedback[], entities: readonly EntityState[] ): void;
	setObserver( focus: SpectatorFocus | null ): void;
	shownCharacters(): number;
	step(
		entities: readonly EntityState[],
		gameplay: GameplayState | null,
		seconds: number,
		simulationMs?: number,
		cameraPitch?: number,
		dock?: readonly CharacterRecord[],
		preview?: CreationSnapshot | null,
		lizard?: boolean,
		effectDetail?: number,
		blindHeld?: boolean,
		nativeServerName?: string,
		normalFortressClothes?: boolean,
		suitRules?: SuitRuleFlags,
		stage?: boolean
	): void;
	takeCameraScripts(): CameraScript[];
	takePresentationDegradations(): Degradation[];
}

/*
================
PresentationPort
================
*/
export interface PresentationPort {
	count(): number;
	entities(): readonly EntityState[];
	gameplay(): GameplayState | null;
	step( now: number ): void;
	takeFeedback(): VisualFeedback[];
	takeSounds(): Parameters<ReturnType<typeof createSoundCues>["play"]>[0];
	travel(): WorldTravel | null;
}

/*
================
FrontendPort
================
*/
export interface FrontendPort {
	step( session: SessionState | null, now: number, readiness?: FrontendReadinessPort ): FrontendSnapshot;
}

/*
================
FrontendReadinessPort

What the frontend's loading screens wait on beyond its own stage
(frontend.ts FrontendReadiness).
================
*/
export interface FrontendReadinessPort {
	dock(): boolean;
	creation(): boolean;
	art( phase: string, generation: number ): boolean;
}

/*
================
UiPort
================
*/
export interface UiPort {
	debugClockSeed( seed: WorldClockSeed | undefined, nowMs: number ): WorldClockSeed | undefined;
	mallPreviewState( value: MallPreviewState ): void;
	resourceError(): string | null;
	stats(): ReturnType<StatusPorts["uiStats"]>;
	step( next: UiView, now?: number, probe?: FrameProbe ): UiSemantics | null;
}

/*
================
AudioPort
================
*/
export interface AudioPort {
	enqueue( event: import("@/engine/contracts/audio").SoundEvent ): void;
	error(): string | null;
	fireworks( value: FireworksShown | null ): void;
	music( value: boolean, inWorld?: boolean ): void;
	musicStatus(): ReturnType<StatusPorts["musicStatus"]>;
	prepareCombat(
		gameplay: GameplayState | null,
		entities: readonly EntityState[],
		effects: Readonly<Record<string, EffectRecord>> | null
	): void;
	prepareUi( active: boolean ): void;
	step(
		seconds: number,
		listener: readonly [number, number, number],
		orientation?: Pick<SoundListener, "forward" | "up">
	): void;
	world( pose: Pose | null, seed: WorldClockSeed | undefined, simulationMs: number, mode?: number ): void;
}

/*
================
WorldPort
================
*/
export interface WorldPort {
	error(): string | null;
	loadingRegion(): number | undefined;
	pumpCameraScripts( nowMs: number ): void;
	reconnecting(): boolean;
	retryTransient(): void;
	setFreeCameraKeys( keys: FreeCameraKeys | null ): void;
	setSpectatorCamera( on: boolean ): void;
	spectatorFocus(): SpectatorFocus | null;
	step(
		pose: Pose | null,
		input?: CameraInput,
		target?: FollowCameraTarget | null,
		block?: number,
		nowMs?: number,
		events?: readonly CameraScript[]
	): void;
	terminalFailure(): AssetFailure | undefined;
}

/*
================
NavigationPort
================
*/
export interface NavigationPort {
	error(): string | null;
	phase(): ReturnType<StatusPorts["navigationPhase"]>;
	reconnecting(): boolean;
	retryTransient(): void;
	step(
		pose: Pose | null,
		admittedRegion?: number,
		failure?: { region: number; requestId?: number; error: string; },
		admittedRequestId?: number,
		now?: number,
		visibilityReturned?: boolean
	): void;
	terminalFailure(): AssetFailure | undefined;
}

/*
================
ReleaseWatchPort

The release check (release-watch.ts), with its notice already worded.
================
*/
export interface ReleaseWatchPort {
	step( nowMs: number, triggered: boolean, outdated?: boolean ): void;
	notice( refused: boolean ): ReleaseNotice;
}
