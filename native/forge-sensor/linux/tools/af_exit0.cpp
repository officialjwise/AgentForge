// af_exit0: the program W-exec spawns (tools/posix/af_capacity_workload.cpp, --mode exec). It does
// nothing and exits with status 0. It is linked statically, so that starting it opens no file: a
// dynamically linked program's loader opens its libraries, which the ground-truth manifest does
// not list, and those opens would make every W-exec trial invalid (GROUND-TRUTH.md, the window
// rule). Whether it opens nothing on the lab is checked there, not assumed.

int main() { return 0; }
