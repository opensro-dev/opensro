import type { Harbour } from "@/engine/foundation/gameplay/harbour";
import type { AmountPaint } from "./hud/amount-box";
import type { TrainingPaint } from "./hud/training-window";
import type { WithdrawalConfirmPaint } from "./hud/withdrawal-window";
import type { StandingsPaint } from "./hud/job-standings";
import type { SkillsPaint } from "./hud/skills-window";
import type { ShopDialogPaint } from "./hud/shop-dialog";
import type { ClassicMallPaint } from "./hud/mall-classic-window";
import type { PhoneMallPaint } from "./hud/mall-phone-pen";
import type { ExtendedQuickslotOptions } from "@/engine/foundation/ui/extended-quickslot";
import type { PartySummonPaint } from "./hud/party-summon-window";
import type { OptionPaint } from "./hud/option-page";
import type { GameGuidePaint } from "./hud/game-guide-window";
import type { AutoPotionPaint } from "./hud/auto-potion-rows";
import type { GuildInfoPaint } from "./hud/guild-info-page";
import type { GuildDialogPaint } from "./hud/guild-dialog";
import type { GuildManagerPaint } from "./hud/guild-manager-dialog";
import type { FortressDialogPaint } from "./hud/fortress-dialog";
import type { CaravanHirePaint } from "./hud/caravan-hire-window";
import type { AlchemyPaint } from "./hud/alchemy-window";
import type { ArenaChestPaint } from "./hud/arena-chest-window";
import type { MagicCubePaint } from "./hud/magic-cube-window";
import type { ExperimentalPaint } from "./hud/experimental-window";
import type { QuestDetailsPaint } from "./hud/quest-details-window";
import type { FortressMapPaint } from "./hud/fortress-map-window";
import type { GuildWarPaint } from "./hud/guild-war-dialog";
import type { StallBoxPaint } from "./hud/stall-boxes";
import type { StallNetworkPaint } from "./hud/stall-network-window";
import type { FortressProductionPaint } from "./hud/fortress-production-window";
import type { InvitationPaint } from "./hud/invitation-box";
import type { BoardPaint } from "./hud/board-windows";
import type { MacroPaint } from "./hud/sro-macro-window";
import type { VideoOptions } from "@/engine/foundation/rendering/video-options";
import type { InputOptions } from "@/engine/foundation/ui/input-options";
import type { SightMode } from "@/engine/foundation/rendering/camera-options";
import type { AudioOptions } from "@/engine/foundation/audio/options";
import type { GameOptions } from "@/engine/foundation/gameplay/game-options";
import type { ItemCellPaint, ItemMarkPaint } from "./hud/hud-view";
import type { PartyPaint } from "./hud/party-window";
import type { AuthoredFormPaint, MessageBoxPaint, WindowOpsPaint } from "./frame/frame-contract";
import type { ConsentPaint } from "./hud/consent-box";
import type { ConnectionPaint } from "./hud/connection-boxes";
import type { RebirthPaint } from "./hud/rebirth-box";
import type { AssetOwner } from "@/engine/contracts/assets";
import type { SessionCommand } from "@/engine/contracts/session";
import type { UiScene, UiExtensions } from "@/engine/contracts/ui";
import type { UiTexture } from "@/engine/contracts/texture";

/*
================
UiPorts

The one record createUi reads (#2516): the asset owner, the session
command sink, the scene and texture publication, the two base URLs, the
sound and persistence callbacks and the browser-only extensions. The
first six fields are required; the rest fall back per field through
defaultUiPorts.
================
*/
export interface UiPorts {
	harbour?: Harbour;
	assets: Pick<AssetOwner, "available" | "request" | "take" | "cancel" | "hdAvailable" | "installStatus">;
	commands: ( command: SessionCommand ) => void;
	publish: ( scene: UiScene | null ) => void;
	texture: ( id: string, image: UiTexture | null ) => void;
	base: string;
	apiBase: string;
	innView?: () => import("@/engine/contracts/runtime").WorldViewSnapshot | null;
	darts?: ( gid: number, room: number, send: ( op: number, data: number ) => void ) => void;
	clickSound?: () => void;
	sound?: ( kind: "open" | "close" | "message" | "quest" ) => void;
	loadingVariant?: () => number;
	chooseTip?: ( count: number ) => number;
	saveOptions?: ( value: GameOptions ) => void;
	audioPreference?: ( value: AudioOptions, commit: boolean ) => void;
	saveSight?: ( value: SightMode ) => void;
	saveBindings?: ( value: InputOptions ) => void;
	saveVideo?: ( value: VideoOptions ) => void;
	saveBlocks?: ( value: readonly string[] ) => void;
	saveQuickslots?: ( value: ExtendedQuickslotOptions ) => void;
	// Port-only, not native (v1.696 interface, #5118): lazy browser quickslot storage.
	loadV1696Quickslots?: () => unknown;
	saveV1696Quickslots?: ( value: unknown ) => void;
	claimAltDigits?: ( on: boolean ) => void;
	extensions?: UiExtensions;
}

/*
================
defaultUiPorts

The defaults for every optional UiPorts field: silent sounds, the first
loading variant and tip, persistence sinks that drop their value and no
extensions. createUi falls back to these per field, exactly as its
defaulted parameters did before the record.
================
*/
export function defaultUiPorts(): Required<
	Omit<UiPorts, "assets" | "commands" | "publish" | "texture" | "base" | "apiBase" | "harbour">
> {
	return {
		innView: () => null,
		darts: () => {},
		clickSound: () => {},
		sound: () => {},
		loadingVariant: () => 1,
		chooseTip: () => 0,
		saveOptions: () => {},
		audioPreference: () => {},
		saveSight: () => {},
		saveBindings: () => {},
		saveVideo: () => {},
		saveBlocks: () => {},
		saveQuickslots: () => {},
		loadV1696Quickslots: () => null,
		saveV1696Quickslots: () => {},
		claimAltDigits: () => {},
		extensions: {}
	};
}

/*
================
WindowPaints

The frame primitives lent to the windows that draw from their own modules.
================
*/
export type WindowPaints =
	& PhoneMallPaint
	& ClassicMallPaint
	& MacroPaint
	& StandingsPaint
	& AuthoredFormPaint
	& ExperimentalPaint
	& GameGuidePaint
	& PartyPaint
	& AutoPotionPaint
	& FortressProductionPaint
	& FortressMapPaint
	& BoardPaint
	& AlchemyPaint
	& QuestDetailsPaint
	& SkillsPaint
	& WithdrawalConfirmPaint
	& TrainingPaint
	& OptionPaint
	& ItemCellPaint
	& ItemMarkPaint
	& CaravanHirePaint
	& ArenaChestPaint
	& MagicCubePaint
	& MessageBoxPaint
	& ShopDialogPaint
	& FortressDialogPaint
	& GuildDialogPaint
	& GuildInfoPaint
	& GuildManagerPaint
	& GuildWarPaint
	& InvitationPaint
	& AmountPaint
	& ConsentPaint
	& PartySummonPaint
	& StallBoxPaint
	& RebirthPaint
	& ConnectionPaint
	& StallNetworkPaint
	& WindowOpsPaint;
