/*
===========================================================================

dungeonInfo.mjs - read dungeoninfo.txt admission rows for dungeon regions

Reads Data/dungeon/dungeoninfo.txt (CP949 text) through the game tree and appends the
six Qin-Shi Tomb (jinsi) dungeon floor entries (regions 7..2 ->
Dungeon\china\jinsi_floor01..06.dof) when their retail JMXVDOF files are
present alongside dungeoninfo.txt. Authored rows name a dungeon by its
index (the v1.150 table's `index "dof"`, the later clients' `service
index "dof"`), and a dungeon's sector id is 0x8000 | index, so a row and
a table entry are the same dungeon when their sectors match. In v1.150,
regioninfo.txt (#FIELD
jinsi: 2..7 128 ALL -> 0x8002..0x8007) and teleportdata.txt (gates 49..135
on -32761..-32766) already declare all six floors, and Data.pk2 ships
china/jinsi_floor01..06.dof with embedded generalRegionId headers
32775..32770 (0x8007..0x8002), while dungeoninfo.txt omitted those six
rows before the Qin-Shi Tomb opening.

The same existence rule appends the four Mirror Dimension temple
interiors (regions 32787..32790) when the later client's DOF tree the
Jupiter import copies (SRO_JUPITER_TEMPLE) sits alongside dungeoninfo.txt
in the variant build (#3295). Each DOF's embedded generalRegionId header
names its region (32787..32790, matching regioncode RN_JUPITER_A_THEEARTH,
RN_JUPITER_A_UNO, RN_JUPITER_A_UPI, RN_JUPITER_B), and a build without the
import has no such files, so its rows - and every byte built from them -
are unchanged. The native dungeoninfo entries remain the admission
authority: these rows publish geometry for regions the server admits
through the temple worlds; no gate or entry is created here.

The same rule appends the Flame Mountain interior (#4890): the later
clients' dungeon 18, region 32786 (0x8012), which the GOD import copies
(SRO_CAP110_TEMPLE) as Dungeon\Property\flame\flame.dof. Both later
clients' dungeoninfo.txt bind that index to the file and the DOF's
embedded general region id is 0x8012, the port's temple.FlameMountainRegion,
so the binding is the data's own. A build without the import has no such
file and its rows are unchanged. An authored row naming that dungeon by
its index (18) and this table's row by its region id (32786) are one
dungeon, so the authored row wins and no second bundle is written.

The same rule appends the Cave of Discipline (#6794): the later client's
dungeon 17, region 32785 (0x8011), which the siege dungeon import copies
(SRO_SIEGE_DUNGEON) as Dungeon\wchina\fortress_dungeon.dof. Both later
clients' dungeoninfo.txt bind that index to the file and the DOF's
embedded general region id is 0x8011, the server's siegedungeon.Region.
A build without the import has no such file and its rows are unchanged.

===========================================================================
*/

import { buildGameTree } from "../../../lib/gameTree.mjs";
import { decodeJmxText } from "../../shared/jmxBinaryReader.mjs";

// The native table, as a game path.
export const DUNGEON_INFO_PATH = "Data/dungeon/dungeoninfo.txt";

// Port-only, not native (#3295): the Mirror Dimension temple interiors
// of the Jupiter import. The DOF file names are the later client's own
// (dungeon/jupiter/** is the whole DOF tree it ships), and each file's
// embedded generalRegionId header carries the region id below, so the
// binding is read from the data, not authored.
const JUPITER_TEMPLE_DUNGEON_INFO_ROWS = Object.freeze( [
	{
		regionId: 32787,
		dofName: "Dungeon\\jupiter\\piety\\piety_boss_di.dof",
		relativeDofPath: "jupiter/piety/piety_boss_di.dof"
	},
	{
		regionId: 32788,
		dofName: "Dungeon\\jupiter\\piety\\piety_boss_uno.dof",
		relativeDofPath: "jupiter/piety/piety_boss_uno.dof"
	},
	{
		regionId: 32789,
		dofName: "Dungeon\\jupiter\\piety\\piety_boss_upi.dof",
		relativeDofPath: "jupiter/piety/piety_boss_upi.dof"
	},
	{ regionId: 32790, dofName: "Dungeon\\jupiter\\hide\\hide.dof", relativeDofPath: "jupiter/hide/hide.dof" }
] );

// Port-only, not native (#4890): the Flame Mountain interior of the GOD
// worlds. The later clients' dungeoninfo.txt binds dungeon 18 to this
// DOF, the file's embedded general region id is 0x8012 (32786), and the
// GOD import copies the file (dungeon/property/flame/flame.dof) while its
// switch is on, so the row joins only when the interior is published.
const FLAME_MOUNTAIN_DUNGEON_INFO_ROWS = Object.freeze( [
	{ regionId: 32786, dofName: "Dungeon\\Property\\flame\\flame.dof", relativeDofPath: "property/flame/flame.dof" }
] );

// The Kalia Hideout (#4134): the later client's own dungeoninfo.txt
// row 25 names this DOF, a dungeon-bit region id is 0x8000 | index, and
// the DOF's embedded generalRegionId header carries that same id
// (32793, RN_ARABIA_FIELD_02_BOSS), so the binding is the source's own.
// The Arabia import copies the DOF beside the table while its switch
// is on; a build without the import has no such file, so the row - and
// every byte built from it - is unchanged.
const ARABIA_HIDEOUT_DUNGEON_INFO_ROWS = Object.freeze( [
	{
		regionId: 25,
		dofName: "Dungeon\\Arabia\\Bagh_mong\\bagh_mong_boss.dof",
		relativeDofPath: "Arabia/Bagh_mong/bagh_mong_boss.dof"
	}
] );

// The Cave of Discipline (#6794): the later client's own dungeoninfo.txt
// row 17 names this DOF, the row's dungeon index is the region's low 15
// bits (region 0x8011 = 32785, the DOF's embedded generalRegionId header
// and siegedungeon.Region), and the siege dungeon import
// (siege_dungeon_import.py, SRO_SIEGE_DUNGEON) copies the file beside
// the table while its switch is on. A build without the import has no
// such file, so the row - and every byte built from it - is unchanged.
const SIEGE_DUNGEON_DUNGEON_INFO_ROWS = Object.freeze( [
	{ regionId: 17, dofName: "Dungeon\\wchina\\fortress_dungeon.dof", relativeDofPath: "wchina/fortress_dungeon.dof" }
] );

const QINSHI_TOMB_DUNGEON_INFO_ROWS = Object.freeze( [
	{ regionId: 7, dofName: "Dungeon\\china\\jinsi_floor01.dof", relativeDofPath: "china/jinsi_floor01.dof" },
	{ regionId: 6, dofName: "Dungeon\\china\\jinsi_floor02.dof", relativeDofPath: "china/jinsi_floor02.dof" },
	{ regionId: 5, dofName: "Dungeon\\china\\jinsi_floor03.dof", relativeDofPath: "china/jinsi_floor03.dof" },
	{ regionId: 4, dofName: "Dungeon\\china\\jinsi_floor04.dof", relativeDofPath: "china/jinsi_floor04.dof" },
	{ regionId: 3, dofName: "Dungeon\\china\\jinsi_floor05.dof", relativeDofPath: "china/jinsi_floor05.dof" },
	{ regionId: 2, dofName: "Dungeon\\china\\jinsi_floor06.dof", relativeDofPath: "china/jinsi_floor06.dof" }
] );

// A dungeon's sector id is 0x8000 | its index.
const DUNGEON_REGION_BIT = 0x8000;

/*
================
dungeonSectorId

The dungeon a row names. A dungeoninfo row carries the dungeon index
(the v1.150 table's `index "dof"`, the later clients' `service index
"dof"`) while the tables below carry either the index (the Qin-Shi Tomb
floors, the Kalia Hideout) or its sector id (the temple interiors).
Both forms name one dungeon: the Flame Mountain interior's authored
index 18 and the table's 32786 are sector 0x8012, and publishing both
would write one bundle twice (#4890).
================
*/
function dungeonSectorId( regionId ) {
	return (regionId & DUNGEON_REGION_BIT) !== 0 ? regionId : regionId | DUNGEON_REGION_BIT;
}

/*
================
readDungeonInfoRows

Read native dungeoninfo rows, treating a missing optional source as an
empty table, and append the Qin-Shi Tomb floor rows, the Mirror
Dimension temple interior rows, the Flame Mountain interior row and the
Kalia Hideout row whose DOF files exist in the same dungeon directory.
================
*/
export async function readDungeonInfoRows( gamePath = DUNGEON_INFO_PATH ) {
	const tree = buildGameTree();
	if ( !tree.exists( gamePath ) ) return [];
	// Paths are CP949 byte strings in this retail table, decoded like every
	// other JMX name (ASCII rows are unchanged).
	const text = decodeJmxText( tree.read( gamePath ) );

	const rows = [];
	const seenSectors = new Set();
	for ( const line of text.split( /\r?\n/ ) ) {
		const trimmed = line.trim();
		if ( !trimmed || trimmed.startsWith( "//" ) ) continue;
		// The v1.150 table names one number before the DOF; the later
		// clients prefix it with their service column and put the dungeon
		// index second (`1 18 "Dungeon\Property\flame\flame.dof"`). Both
		// rows are authored, and the index is what the row declares.
		const match = /^(?:\d+\s+)?(\d+)\s+"([^"]+)"/.exec( trimmed );
		if ( !match ) continue;
		const regionId = Number.parseInt( match[1], 10 );
		rows.push( {
			regionId,
			dofName: match[2]
		} );
		seenSectors.add( dungeonSectorId( regionId ) );
	}

	const dungeonDir = gamePath.slice( 0, gamePath.lastIndexOf( "/" ) );
	await appendRowsWithExistingDofs( rows, seenSectors, dungeonDir, QINSHI_TOMB_DUNGEON_INFO_ROWS );
	await appendRowsWithExistingDofs( rows, seenSectors, dungeonDir, JUPITER_TEMPLE_DUNGEON_INFO_ROWS );
	await appendRowsWithExistingDofs( rows, seenSectors, dungeonDir, FLAME_MOUNTAIN_DUNGEON_INFO_ROWS );
	await appendRowsWithExistingDofs( rows, seenSectors, dungeonDir, ARABIA_HIDEOUT_DUNGEON_INFO_ROWS );
	await appendRowsWithExistingDofs( rows, seenSectors, dungeonDir, SIEGE_DUNGEON_DUNGEON_INFO_ROWS );
	return rows;
}

/*
================
appendRowsWithExistingDofs

Append one table's rows whose DOF files exist in the dungeon directory.
A dungeon the table itself already declares keeps its authored row, and
a table whose files are absent (a build without that import) appends
nothing. Rows are matched by dungeon sector id, not by the raw number,
so an authored index and a table's region id are one dungeon.
================
*/
async function appendRowsWithExistingDofs( rows, seenSectors, dungeonDir, table ) {
	for ( const entry of table ) {
		const sectorId = dungeonSectorId( entry.regionId );
		if ( seenSectors.has( sectorId ) ) continue;
		if ( buildGameTree().exists( `${dungeonDir}/${entry.relativeDofPath}` ) ) {
			rows.push( {
				regionId: entry.regionId,
				dofName: entry.dofName
			} );
			seenSectors.add( sectorId );
		}
	}
}
