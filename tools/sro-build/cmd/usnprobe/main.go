/*
===========================================================================

usnprobe - can this process read the NTFS change journal?

A feasibility probe for sro-build's change detection: query the volume's
USN journal and read its newest records through the unprivileged read
(FSCTL_READ_UNPRIVILEGED_USN_JOURNAL, Windows 10 1709+), which a process
without administrator rights may issue on a handle opened with no access.

===========================================================================
*/
package main

import (
	"fmt"
	"os"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	fsctlQueryUsnJournal            = 0x000900f4
	fsctlReadUnprivilegedUsnJournal = 0x000903ab
)

type usnJournalData struct {
	UsnJournalID    uint64
	FirstUsn        int64
	NextUsn         int64
	LowestValidUsn  int64
	MaxUsn          int64
	MaximumSize     uint64
	AllocationDelta uint64
	MinSupported    uint16
	MaxSupported    uint16
}

type readUsnJournalData struct {
	StartUsn          int64
	ReasonMask        uint32
	ReturnOnlyOnClose uint32
	Timeout           uint64
	BytesToWaitFor    uint64
	UsnJournalID      uint64
	MinMajorVersion   uint16
	MaxMajorVersion   uint16
}

func main() {
	for _, letter := range os.Args[1:] {
		name, _ := windows.UTF16PtrFromString(target(letter))
		handle, err := windows.CreateFile(name, 0, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil,
			windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS, 0)
		if err != nil {
			fmt.Printf("%s: open: %v\n", letter, err)
			continue
		}
		var data usnJournalData
		var got uint32
		err = windows.DeviceIoControl(handle, fsctlQueryUsnJournal, nil, 0,
			(*byte)(unsafe.Pointer(&data)), uint32(unsafe.Sizeof(data)), &got, nil)
		if err != nil {
			fmt.Printf("%s: query: %v\n", letter, err)
			windows.CloseHandle(handle)
			continue
		}
		fmt.Printf("%s: journal %x, usn %d..%d\n", letter, data.UsnJournalID, data.FirstUsn, data.NextUsn)
		start := data.NextUsn - 4<<20
		if os.Getenv("PROBE_FROM_FIRST") != "" {
			start = data.FirstUsn
		}
		if start < data.FirstUsn {
			start = data.FirstUsn
		}
		read := readUsnJournalData{StartUsn: start, ReasonMask: 0xffffffff, UsnJournalID: data.UsnJournalID,
			MinMajorVersion: 2, MaxMajorVersion: 2}
		buffer := make([]byte, 1<<20)
		began := time.Now()
		total, records := 0, 0
		for {
			err = windows.DeviceIoControl(handle, fsctlReadUnprivilegedUsnJournal, (*byte)(unsafe.Pointer(&read)),
				uint32(unsafe.Sizeof(read)), &buffer[0], uint32(len(buffer)), &got, nil)
			if err != nil {
				fmt.Printf("%s: unprivileged read: %v\n", letter, err)
				break
			}
			if got <= 8 {
				break
			}
			next := *(*int64)(unsafe.Pointer(&buffer[0]))
			for offset := uint32(8); offset < got; {
				length := *(*uint32)(unsafe.Pointer(&buffer[offset]))
				if length == 0 {
					break
				}
				records++
				offset += length
			}
			total += int(got)
			if next == read.StartUsn {
				break
			}
			read.StartUsn = next
		}
		fmt.Printf("%s: read %d records (%d KiB) of the last 4 MiB of journal in %v\n", letter, records, total>>10, time.Since(began))
		windows.CloseHandle(handle)
	}
}

// volumePrefix is the device namespace a volume is opened under: two
// backslashes, a dot, a backslash.
var volumePrefix = string([]byte{0x5c, 0x5c, 0x2e, 0x5c})

// target is the volume device, or with PROBE_ROOT set the volume's root
// directory: a handle to any file on the volume serves the journal ioctls.
func target(letter string) string {
	// The volume device itself refuses the query (ERROR_INVALID_FUNCTION)
	// on a handle with no access; the root directory serves it.
	if os.Getenv("PROBE_ROOT") != "" {
		return letter + ":" + string([]byte{0x5c})
	}
	return volumePrefix + letter + ":"
}
