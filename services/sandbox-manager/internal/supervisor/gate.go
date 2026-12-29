package supervisor

import (
	"encoding/json"
	"os"
	"runtime"
	"strconv"
	"syscall"
)

// The open files of the child at the gate, after its input and its two outputs.
const (
	gateIn  = 3 // What to become. If it ends early, nobody opened the gate.
	gateOut = 4 // The number of an error. It closes by itself when the child becomes the program.
)

// become is what the child turns into.
type become struct {
	Program string   `json:"program"`
	Argv    []string `json:"argv"`
	Env     []string `json:"env"`
}

// gate waits for the word of the supervisor and then becomes the program. If the supervisor dies before,
// the pipe closes without a whole message and nothing runs.
func gate() int {
	// The switch below belongs to a thread, and that thread has to be the one that becomes the program.
	runtime.LockOSThread()
	in, out := os.NewFile(gateIn, "gate"), os.NewFile(gateOut, "answer")
	if in == nil || out == nil {
		return 2
	}
	syscall.CloseOnExec(gateOut)
	var b become
	if err := json.NewDecoder(in).Decode(&b); err != nil {
		return 1
	}
	in.Close()
	err := forbidNewRights()
	if err == nil {
		err = syscall.Exec(b.Program, b.Argv, b.Env)
	}
	number := syscall.EIO
	if n, ok := err.(syscall.Errno); ok {
		number = n
	}
	out.WriteString(strconv.Itoa(int(number)))
	return 127
}
