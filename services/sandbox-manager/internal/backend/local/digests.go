package local

import (
	"crypto/sha256"
	"encoding/hex"
	"io"
	"os"
	"sync"
	"time"

	"golang.org/x/sys/unix"
)

const (
	maxProgram = 512 << 20 // A larger one gets no hash, so that no file can hold up a start for long.
	maxDigests = 256
	// settled is how long ago a file must have changed. Systems count these times in steps, and a second
	// change within one step would not be seen.
	settled = 2 * time.Second
)

// digests hashes programs and remembers the hashes, since the same few programs start again and again.
type digests struct {
	mu    sync.Mutex
	known map[version]string
}

// version names a file and its content. A program can set back the time of its last modification, but not the
// time of the last change.
type version struct {
	device, inode     uint64
	size              int64
	modified, changed unix.Timespec
}

func versionOf(f *os.File) (v version, plain bool, err error) {
	var s unix.Stat_t
	if err := unix.Fstat(int(f.Fd()), &s); err != nil {
		return v, false, err
	}
	return version{uint64(s.Dev), s.Ino, s.Size, s.Mtim, s.Ctim}, s.Mode&unix.S_IFMT == unix.S_IFREG, nil
}

// of returns the hash of a program, or nil if it cannot be read, is too large or changes meanwhile.
func (d *digests) of(path string) *string {
	f, err := os.OpenFile(path, os.O_RDONLY|unix.O_NONBLOCK, 0)
	if err != nil {
		return nil
	}
	defer f.Close()
	before, plain, err := versionOf(f)
	if err != nil || !plain || before.size > maxProgram {
		return nil
	}
	d.mu.Lock()
	hash, ok := d.known[before]
	d.mu.Unlock()
	if ok {
		return &hash
	}
	h := sha256.New()
	n, err := io.Copy(h, io.LimitReader(f, maxProgram+1))
	if err != nil || n != before.size {
		return nil
	}
	if after, _, err := versionOf(f); err != nil || after != before {
		return nil
	}
	hash = "sha256:" + hex.EncodeToString(h.Sum(nil))
	if time.Since(time.Unix(before.changed.Unix())) < settled {
		return &hash
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.known == nil || len(d.known) >= maxDigests {
		d.known = map[version]string{}
	}
	d.known[before] = hash
	return &hash
}
