package supervisor

import "golang.org/x/sys/unix"

// clockID counts the sleep of the machine, which CLOCK_MONOTONIC on Linux does not.
const clockID = unix.CLOCK_BOOTTIME
