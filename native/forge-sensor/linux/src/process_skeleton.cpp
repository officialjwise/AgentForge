#include "process_skeleton.hpp"

#include "af_process.skel.h"

namespace agentforge::sensor::linux_adapter::detail {

af_process* open_process_skeleton() noexcept { return af_process__open(); }

int load_process_skeleton(af_process* skeleton) noexcept { return af_process__load(skeleton); }

void destroy_process_skeleton(af_process* skeleton) noexcept { af_process__destroy(skeleton); }

}  // namespace agentforge::sensor::linux_adapter::detail
