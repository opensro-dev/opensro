/*
===========================================================================

libprobe - measure the reuse candidates on this machine, unelevated

	winjob:  a Python worker that starts a grandchild is killed, tree and
	         all, at a 5 s deadline through aperturerobotics/go-winjob
	volmgmt: gentlemanautomaton/volmgmt's journal on a volume-root handle:
	         query, then its (privileged) read

===========================================================================
*/
package main

import (
	"fmt"
	"os"
	"os/exec"
	"syscall"
	"time"

	"encoding/binary"
	"github.com/Microsoft/go-winio"
	"github.com/aperturerobotics/go-winjob"
	"github.com/gentlemanautomaton/volmgmt/hsync"
	"github.com/gentlemanautomaton/volmgmt/usn"
	"golang.org/x/sys/windows"
	"unsafe"
)

const deadline = 5 * time.Second

func probeJob() {
	// The child sleeps 60 s and starts a grandchild that sleeps 60 s too.
	script := "import subprocess,sys,time; subprocess.Popen([sys.executable,'-c','import time; time.sleep(60)']); time.sleep(60)"
	cmd := exec.Command("py", "-3", "-c", script)
	start := time.Now()
	job, err := winjob.Start(cmd, winjob.WithKillOnJobClose())
	if err != nil {
		fmt.Println("winjob start:", err)
		return
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	time.Sleep(1500 * time.Millisecond)
	before, _ := job.Counters()
	select {
	case err = <-done:
	case <-time.After(deadline - time.Since(start)):
		job.Terminate()
		err = <-done
	}
	took := time.Since(start)
	after, _ := job.Counters()
	fmt.Printf("winjob: processes in job at 1.5 s: %d active; ended after %v (%v); active after kill: %d\n",
		before.ActiveProcesses, took.Round(time.Millisecond), err, after.ActiveProcesses)
	job.Close()
}

func probeUSN(letter string) {
	root, _ := windows.UTF16PtrFromString(letter + `:\`)
	h, err := windows.CreateFile(root, 0, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS, 0)
	if err != nil {
		fmt.Println("open root:", err)
		return
	}
	j := usn.NewJournalWithHandle(hsync.New(syscall.Handle(h)))
	defer j.Close()
	data, err := j.Query()
	fmt.Printf("volmgmt %s: query on the root handle: err=%v journal=%x next=%d\n", letter, err, data.JournalID, data.NextUSN)
	cursor, err := j.Cursor(nil, usn.ReasonAny, nil, nil)
	if err != nil {
		fmt.Println("volmgmt cursor:", err)
		return
	}
	defer cursor.Close()
	buf := make([]byte, 65536)
	start := time.Now()
	_, err = cursor.Read(buf)
	fmt.Printf("volmgmt %s: read (FSCTL_READ_USN_JOURNAL): err=%v in %v\n", letter, err, time.Since(start).Round(time.Microsecond))
}

// fsctlReadUnprivilegedUsnJournal is FSCTL_READ_UNPRIVILEGED_USN_JOURNAL.
const fsctlReadUnprivilegedUsnJournal = 0x000903ab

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

// probeParse reads one buffer with the unprivileged call and parses it
// with volmgmt's record parser.
func probeParse(letter string) {
	root, _ := windows.UTF16PtrFromString(letter + `:\`)
	h, err := windows.CreateFile(root, 0, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS, 0)
	if err != nil {
		fmt.Println("open root:", err)
		return
	}
	defer windows.CloseHandle(h)
	j := usn.NewJournalWithHandle(hsync.New(syscall.Handle(h)))
	data, err := j.Query()
	if err != nil {
		fmt.Println("query:", err)
		return
	}
	in := readUsnJournalData{StartUsn: int64(data.FirstUSN), ReasonMask: 0xffffffff, UsnJournalID: data.JournalID, MinMajorVersion: 2, MaxMajorVersion: 3}
	buf := make([]byte, 1<<20)
	var n uint32
	start := time.Now()
	err = windows.DeviceIoControl(h, fsctlReadUnprivilegedUsnJournal, (*byte)(unsafe.Pointer(&in)), uint32(unsafe.Sizeof(in)), &buf[0], uint32(len(buf)), &n, nil)
	if err != nil {
		fmt.Println("unprivileged read:", err)
		return
	}
	records, off, emptyNames := 0, 8, 0
	var last usn.Record
	for off < int(n) {
		length := int(binary.LittleEndian.Uint32(buf[off:]))
		// A v3 record names its file at +0x48 (length) / +0x4a (offset), a
		// v2 record at +0x38 / +0x3a. volmgmt indexes the name's first byte
		// even when it is empty; count those and parse only the others.
		nameAt := 0x38
		if binary.LittleEndian.Uint16(buf[off+4:]) == 3 {
			nameAt = 0x48
		}
		if binary.LittleEndian.Uint16(buf[off+nameAt:]) == 0 {
			emptyNames++
			off += length
			continue
		}
		if err := last.UnmarshalBinary(buf[off : off+length]); err != nil {
			fmt.Println("volmgmt parse:", err)
			return
		}
		records++
		off += length
	}
	fmt.Printf("volmgmt parser on the unprivileged read, %s: %d records from 1 MiB in %v, last %q frn=%v usn=%d, %d with an empty name\n", letter, records, time.Since(start).Round(time.Microsecond), last.FileName, last.FileReferenceNumber, last.USN, emptyNames)
	j.Close()
}

// probePipe serves one request on a go-winio named pipe that only the
// current user may open.
func probePipe() {
	name := `\\.\pipe\sro-build-probe`
	l, err := winio.ListenPipe(name, &winio.PipeConfig{SecurityDescriptor: "D:P(A;;GA;;;OW)"})
	if err != nil {
		fmt.Println("winio listen:", err)
		return
	}
	defer l.Close()
	go func() {
		c, err := l.Accept()
		if err == nil {
			buf := make([]byte, 64)
			n, _ := c.Read(buf)
			c.Write(buf[:n])
			c.Close()
		}
	}()
	timeout := time.Second
	start := time.Now()
	c, err := winio.DialPipe(name, &timeout)
	if err != nil {
		fmt.Println("winio dial:", err)
		return
	}
	c.Write([]byte("ping"))
	buf := make([]byte, 64)
	n, _ := c.Read(buf)
	c.Close()
	fmt.Printf("winio pipe: round trip %q in %v\n", buf[:n], time.Since(start).Round(time.Microsecond))
}

func main() {
	probePipe()
	for _, letter := range os.Args[1:] {
		probeParse(letter)
	}
	probeJob()
	for _, letter := range os.Args[1:] {
		probeUSN(letter)
	}
}
