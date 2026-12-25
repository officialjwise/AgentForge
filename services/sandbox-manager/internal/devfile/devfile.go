// Package devfile reads the development files of ADR-0051 decision 9. They stand in for services that
// later phases provide, and nothing accepts them outside dev and test.
package devfile

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"syscall"
)

// Stage is the value of AGENTFORGE_ENV.
type Stage string

// Allowed refuses every stage but dev and test. An empty one is refused too.
func Allowed(s Stage) error {
	if s != "dev" && s != "test" {
		return fmt.Errorf("AGENTFORGE_ENV is %q: development files are accepted in dev and test only", string(s))
	}
	return nil
}

const limit = 1 << 20

// Read decodes a file strictly. It must belong to the user and be writable by nobody else, since
// whoever can write it decides what the broker does.
func Read(path string, into any) error {
	file, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NONBLOCK|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return err
	}
	owner, ok := info.Sys().(*syscall.Stat_t)
	if !ok || !info.Mode().IsRegular() || info.Mode().Perm()&0o022 != 0 || int(owner.Uid) != os.Getuid() {
		return fmt.Errorf("%s has to be a file of this user that nobody else can write", path)
	}
	content, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil {
		return err
	}
	if len(content) > limit {
		return fmt.Errorf("%s is too large", path)
	}
	decoder := json.NewDecoder(bytes.NewReader(content))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(into); err != nil {
		return fmt.Errorf("%s: %w", path, err)
	}
	if _, err := decoder.Token(); err != io.EOF {
		return fmt.Errorf("%s has something after its document", path)
	}
	return nil
}
