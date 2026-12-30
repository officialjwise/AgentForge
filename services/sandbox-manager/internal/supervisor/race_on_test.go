//go:build race

package supervisor

// raceDetector says that this program is built with the race detector. It then uses several times as much
// memory, and every process waits for a second before it ends.
const raceDetector = true
