#include "group_skeletons.hpp"

#include "af_file.skel.h"
#include "af_net.skel.h"

namespace agentforge::sensor::linux_adapter::detail {

af_file* open_file_skeleton() noexcept { return af_file__open(); }

int load_file_skeleton(af_file* skeleton) noexcept { return af_file__load(skeleton); }

void destroy_file_skeleton(af_file* skeleton) noexcept { af_file__destroy(skeleton); }

af_net* open_net_skeleton() noexcept { return af_net__open(); }

int load_net_skeleton(af_net* skeleton) noexcept { return af_net__load(skeleton); }

void destroy_net_skeleton(af_net* skeleton) noexcept { af_net__destroy(skeleton); }

}  // namespace agentforge::sensor::linux_adapter::detail
