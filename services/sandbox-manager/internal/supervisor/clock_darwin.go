package supervisor

import "golang.org/x/sys/unix"

// clockID counts the sleep of the machine and is not adjusted towards the time of day.
const clockID = unix.CLOCK_MONOTONIC_RAW
