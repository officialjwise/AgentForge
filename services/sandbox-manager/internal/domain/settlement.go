package domain

// Statement is what a person says about a run whose outcome nobody can determine (4B, ADR-0059).
type Statement string

const (
	// ProcessEnded means: I checked that the process has ended.
	ProcessEnded Statement = "process_ended"
	// MachineRestarted means: the machine was restarted since.
	MachineRestarted Statement = "machine_restarted"
	// MachineGone means: the machine no longer exists.
	MachineGone Statement = "machine_gone"
)

// Valid refuses everything that is none of the three.
func (s Statement) Valid() error {
	switch s {
	case ProcessEnded, MachineRestarted, MachineGone:
		return nil
	}
	return Errorf(Invalid, "this is no statement about a run")
}

// WorkerThen is what the worker could add when a run was settled.
type WorkerThen string

const (
	// WorkerAway means that no worker was connected.
	WorkerAway WorkerThen = "away"
	// SameRecords means that the worker had the records of the attempt and could not say what became of the
	// process. It starts nothing beside a process that it can still recognize.
	SameRecords WorkerThen = "same_records"
	// OtherRecords means that the records are lost. Then only the statement stands.
	OtherRecords WorkerThen = "other_records"
)

// Fits says whether a statement can be true, as far as a connected worker lets anybody compare. Then is the
// start of the machine that was stored with the attempt, and now is the one that the worker reports. Either
// can be empty, which means that the system did not say.
func (s Statement) Fits(then, now string) error {
	if err := s.Valid(); err != nil || s == ProcessEnded {
		return err
	}
	switch {
	case then == "" || now == "":
		return Errorf(PreconditionFailed, "nobody can compare the start of the machine, so this cannot be stated while its worker is connected")
	case then != now:
		return nil
	case s == MachineRestarted:
		return Errorf(PreconditionFailed, "the machine was not restarted: its worker reports the same start")
	}
	return Errorf(PreconditionFailed, "the machine is there: its worker reports the same start")
}
