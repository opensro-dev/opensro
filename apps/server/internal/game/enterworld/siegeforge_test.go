/*
===========================================================================

siegeforge_test.go - the forge groups against the shipped table and a
two-fortress table

===========================================================================
*/
package enterworld

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"opensro.online/server/internal/testsupport/clientdata"
)

/*
================
TestSiegeItemForgeGroupsKeepJangansShippedList

The v1.150 table lists Jangan (fortress 1) alone: its 17 rows in file
order with their gold, guild points and minutes, the two trainer
creatures (TypeID 3/3/3/2) in the +0x10 vector and the rest in +0x00.
================
*/
func TestSiegeItemForgeGroupsKeepJangansShippedList(t *testing.T) {
	dir := clientdata.RetailTextdataDir(t)
	if len(ReadTextdataFile(filepath.Join(dir, siegeItemForgeFile))) == 0 {
		t.Skip("shipped siegefortressitemforge.txt unavailable")
	}
	groups, err := ReadSiegeItemForgeGroups(dir, sharedShippedItems(t))
	if err != nil {
		t.Fatal(err)
	}
	want := []SiegeItemForgeGroupRow{{
		GroupID: 1,
		SmithItemRefs: []uint32{
			19227, 19228, 19231, 19232, 19233, 19234,
			19572, 19573, 19578, 19579, 19580,
			19605, 19606, 19609, 19610,
		},
		TrainerItemRefs: []uint32{19569, 19570},
		Items: []SiegeItemForgeItem{
			{19227, 32417, 590, 10}, {19228, 1500000, 6819, 450}, {19231, 6667, 122, 7},
			{19232, 33334, 477, 11}, {19233, 10000, 182, 3}, {19234, 11667, 213, 4},
			{19569, 5400, 36, 130}, {19570, 5400, 36, 130}, {19572, 63834, 912, 20},
			{19573, 159584, 1774, 48}, {19578, 32417, 590, 10}, {19579, 63834, 912, 20},
			{19580, 159584, 1774, 48}, {19605, 33334, 477, 11}, {19606, 66667, 953, 21},
			{19609, 23334, 425, 8}, {19610, 40000, 572, 12},
		},
	}}
	if !reflect.DeepEqual(groups, want) {
		t.Fatalf("groups %+v\nwant %+v", groups, want)
	}
}

/*
================
TestSiegeItemForgeGroupsKeyEachFortress

A table naming two fortresses gives two groups by fortress id, each with
its own rows only; a fortress with no trainer rows has an empty trainer
vector (client 5D7AD0 then offers no trainer hire). Disabled rows are
left out.
================
*/
func TestSiegeItemForgeGroupsKeyEachFortress(t *testing.T) {
	dir := t.TempDir()
	table := "1\t6\t19231\t6667\t122\t7\n" +
		"1\t1\t19569\t5400\t36\t130\n" +
		"1\t1\t19228\t1500000\t6819\t450\n" +
		"0\t6\t19228\t1\t1\t1\n" +
		"1\t6\t19234\t11667\t213\t4\n"
	if err := os.WriteFile(filepath.Join(dir, siegeItemForgeFile), []byte(table), 0o600); err != nil {
		t.Fatal(err)
	}
	items := tokenItemRefs{"ITEM_COS_T_LIZARD": {RefObjID: 19569, TypeIDs: siegeTrainerTypeIDs}}
	groups, err := ReadSiegeItemForgeGroups(dir, items)
	if err != nil {
		t.Fatal(err)
	}
	want := []SiegeItemForgeGroupRow{
		{GroupID: 1, SmithItemRefs: []uint32{19228}, TrainerItemRefs: []uint32{19569},
			Items: []SiegeItemForgeItem{{19569, 5400, 36, 130}, {19228, 1500000, 6819, 450}}},
		{GroupID: 6, SmithItemRefs: []uint32{19231, 19234}, TrainerItemRefs: []uint32{},
			Items: []SiegeItemForgeItem{{19231, 6667, 122, 7}, {19234, 11667, 213, 4}}},
	}
	if !reflect.DeepEqual(groups, want) {
		t.Fatalf("groups %+v\nwant %+v", groups, want)
	}
}

/*
================
TestSiegeItemForgeGroupsRefuseABrokenTable
================
*/
func TestSiegeItemForgeGroupsRefuseABrokenTable(t *testing.T) {
	dir := t.TempDir()
	if _, err := ReadSiegeItemForgeGroups(dir, nil); err == nil {
		t.Fatal("a missing table was accepted")
	}
	if err := os.WriteFile(filepath.Join(dir, siegeItemForgeFile), []byte("1\t6\t19231\t6667\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := ReadSiegeItemForgeGroups(dir, nil); err == nil {
		t.Fatal("a truncated row was accepted")
	}
}
