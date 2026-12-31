/*
===========================================================================

native-window-sections.ts - native constructor ownership of resource sections

A resinfo file contains separately created dialogs and alternate pages. Keep
constructor order so later controls paint above the background that owns them.

===========================================================================
*/

// The classic Item Mall shop's own sections, then the silk list's:
// CIFSilkBuyList's OnCreate (0x6CED10, as ui.ts drawMallSilkPage cites it)
// builds its buttons, content, use list and period combo from the same
// file. The silk sections stand last so the shop's section numbers keep
// their order; ITEM_MALL_SILK_FIRST_SECTION is the first silk one, after
// the shop's six. Before (owner 2026-12-12: "Missing native Item Mall
// control 40"), the silk sections were never admitted and the Buying and
// Obtained lists threw.
const ITEM_MALL_SHOP_SECTIONS = [
	"Create",
	"ShopDescription",
	"ShopMain",
	"ShopSlot",
	"PageManager",
	"ShopZzimBtn"
] as const;
const ITEM_MALL_SILK_SECTIONS = [
	"SilkInquiryBtn",
	"SilkInquiryContent",
	"SilkUseList",
	"BuySilkPeriodCombo"
] as const;
export const ITEM_MALL_SILK_FIRST_SECTION = 6;

/*
================
nativeWindowSections

An unspecified file retains the decoder's complete-layout behavior. Listed
owners admit only the sections their native constructor creates together.
================
*/
export function nativeWindowSections( name: string ): readonly string[] | undefined {
	switch ( name ) {
		case "ifghacha":
			return [ "Create", "Inventory" ]; // 6450F0 builds Create, then Inventory.
		case "ifitemmall":
			return [ "Create", "ShopList", "MyInfo", "Trunk" ]; // 6BBFA0.
		case "ifitemmallshop":
			return [ ...ITEM_MALL_SHOP_SECTIONS, ...ITEM_MALL_SILK_SECTIONS ];
		case "ifitemmallshopslot":
			return [ "Create", "ShopSlotIcon" ]; // 6C9F80; package icons share this rectangle.
		case "ifitemmallmyinfo":
			return [ "Create" ];
		case "ifitemmalltrunk":
			return [ "Create", "Inventory" ];
		case "ifitemmallinventory":
			return [ "Create", "ExpandInven" ];

		case "ifitemmallconfirmbuy":
			return [ "Create" ];
		case "ifitemmallconfirmslot":
			return [ "Create", "PointButton" ]; // 6BD350 constructs the button; currency type owns visibility.
		case "ifmessagebox":
			// 528430 / 52A2D0; rendering admits one modal branch. The fortress tax
			// boxes (52A8D0 / 52A7E0) follow so the store's section indices hold.
			return [
				"Create",
				"MsgBoxStore",
				"MsgBoxStoreConfirm",
				"MsgBoxTaxModify",
				"MsgBoxTaxLevy",
				// 52A960 / 52DC80: the fortress production boxes.
				"MsgBoxMakeItem",
				"MsgBoxMakeItemCancel",
				// 52A9F0: the academy matching register form (its own modal
				// branch; the GDR_MB_MENTOR_MATCH_* names are unique here).
				"MentorMatchRegister"
			];
		case "ifapprenticeship":
			return [ "Create", "NotifySubBox", "NotifyContents" ]; // 5C5B60.
		case "ifapprenticeshiphonorranking":
			return [ "Create", "RankingListBtn", "RankingSlotList" ]; // 6E8C10.
		case "ifskill":
			return [ "Create", "MainSkillWnd" ];
		case "ifguildwarrequest":
			return [ "Create", "Message", "Condition", "InputGuild" ]; // 618260.
		case "ifguildwarconfirm":
		case "ifguildwaragree":
			return [ "Create", "Message", "Condition" ]; // 617B10 / 617C30.
		case "ifhostileguild":
			return [ "Create", "GuildDetail", "HostileList", "CommandButton" ]; // 600120.
		case "ifallianceguild":
			// Keep the authored inset frames above Create's stone tiles, as for
			// the sibling Hostility page. Inferred constructor order from resinfo.
			return [ "Create", "AllianceInfo", "GuildDetail", "AllianceList", "CommandButton" ];
		case "ifguild":
			return [ "Create", "GuildInfo", "NotifySubBox", "MemberView", "Command", "SortBtn" ]; // 5EA9D0.
		case "ifguildmasterelection":
			return [ "Create", "ListWnd" ]; // 5F0940.
		case "ifpartymatch":
			// 637400 creates the background before the inset search controls.
			return [ "Create", "SearchInfo", "SlotListButton", "SlotList" ];
		case "iftaxmanagement":
			return [ "Create", "TexListSlot", "TexChangeSlot", "TaxLevySlot" ]; // 664DA0.
		case "iffortressmap":
			return [ "Create", "StructureInfo" ]; // 65E330.
		case "ifcos":
			return [ "Create" ]; // 6A13B0.
		case "ifeventgate":
			return [ "Create" ]; // 547750.
		case "ifcosinventory":
			// 6A9420 adds "TradeInfo" for a transport only; the window excludes it
			// for every other companion.
			return [ "Create", "TradeInfo" ];
		default:
			return undefined;
	}
}
