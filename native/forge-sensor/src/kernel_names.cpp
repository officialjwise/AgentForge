#include "agentforge/sensor/kernel_names.hpp"

#include <array>
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/sensor/wire/raw_event_v1.h"

namespace agentforge::sensor {
namespace {

struct NamedBit {
  std::uint64_t bit;
  std::string_view name;
};

// Values from include/uapi/asm-generic/fcntl.h, in octal as the kernel writes them.
constexpr std::uint64_t kAccessModeMask = 03;
constexpr std::uint64_t kCreate = 0100;
constexpr std::uint64_t kTruncate = 01000;
constexpr std::uint64_t kAppend = 02000;
constexpr std::uint64_t kDataSync = 010000;
constexpr std::uint64_t kSyncBit = 04000000;
constexpr std::uint64_t kTmpfileBit = 020000000;
// The four flags arch/arm64/include/uapi/asm/fcntl.h and arch/arm redefine.
constexpr std::uint64_t kGenericDirect = 040000;
constexpr std::uint64_t kGenericLargefile = 0100000;
constexpr std::uint64_t kGenericDirectory = 0200000;
constexpr std::uint64_t kGenericNofollow = 0400000;
constexpr std::uint64_t kArmDirectory = 040000;
constexpr std::uint64_t kArmNofollow = 0100000;
constexpr std::uint64_t kArmDirect = 0200000;
constexpr std::uint64_t kArmLargefile = 0400000;

// Flags with one bit and the same value in both ABIs, in ascending order. O_DSYNC, __O_SYNC and
// __O_TMPFILE are handled apart because O_SYNC and O_TMPFILE are two-bit values.
constexpr std::array<NamedBit, 9> kCommonOpenBits{{{kCreate, "O_CREAT"},
                                                   {0200, "O_EXCL"},
                                                   {0400, "O_NOCTTY"},
                                                   {kTruncate, "O_TRUNC"},
                                                   {kAppend, "O_APPEND"},
                                                   {04000, "O_NONBLOCK"},
                                                   {020000, "FASYNC"},
                                                   {01000000, "O_NOATIME"},
                                                   {02000000, "O_CLOEXEC"}}};
constexpr std::uint64_t kPathBit = 010000000;

struct ErrnoName {
  std::int32_t number;
  std::string_view name;
};

// include/uapi/asm-generic/errno-base.h and errno.h; identical on arm64 and x86-64.
constexpr std::array<ErrnoName, 44> kErrnoNames{
    {{1, "EPERM"},         {2, "ENOENT"},      {3, "ESRCH"},    {4, "EINTR"},      {5, "EIO"},
     {6, "ENXIO"},         {7, "E2BIG"},       {8, "ENOEXEC"},  {9, "EBADF"},      {10, "ECHILD"},
     {11, "EAGAIN"},       {12, "ENOMEM"},     {13, "EACCES"},  {14, "EFAULT"},    {15, "ENOTBLK"},
     {16, "EBUSY"},        {17, "EEXIST"},     {18, "EXDEV"},   {19, "ENODEV"},    {20, "ENOTDIR"},
     {21, "EISDIR"},       {22, "EINVAL"},     {23, "ENFILE"},  {24, "EMFILE"},    {25, "ENOTTY"},
     {26, "ETXTBSY"},      {27, "EFBIG"},      {28, "ENOSPC"},  {29, "ESPIPE"},    {30, "EROFS"},
     {31, "EMLINK"},       {32, "EPIPE"},      {33, "EDOM"},    {34, "ERANGE"},    {35, "EDEADLK"},
     {36, "ENAMETOOLONG"}, {37, "ENOLCK"},     {38, "ENOSYS"},  {39, "ENOTEMPTY"}, {40, "ELOOP"},
     {75, "EOVERFLOW"},    {95, "EOPNOTSUPP"}, {116, "ESTALE"}, {122, "EDQUOT"}}};

constexpr std::array<std::string_view, 14> kTcpStateNames{
    "unknown",   "established", "syn_sent",     "syn_recv",      "fin_wait1",
    "fin_wait2", "time_wait",   "close",        "close_wait",    "last_ack",
    "listen",    "closing",     "new_syn_recv", "bound_inactive"};

void append_if(std::vector<std::string>& names, std::uint64_t flags, std::uint64_t bit,
               std::string_view name) {
  if ((flags & bit) != 0) {
    names.emplace_back(name);
  }
}

}  // namespace

std::string_view abi_name(std::uint8_t abi) noexcept {
  if (abi == AF_RAW_ABI_LINUX_GENERIC) {
    return "linux_generic";
  }
  if (abi == AF_RAW_ABI_LINUX_ARM) {
    return "linux_arm";
  }
  return "unknown";
}

std::vector<std::string> open_flag_names(std::uint64_t flags, std::uint8_t abi) {
  const bool arm = abi == AF_RAW_ABI_LINUX_ARM;
  const std::uint64_t directory = arm ? kArmDirectory : kGenericDirectory;
  const bool tmpfile = (flags & kTmpfileBit) != 0 && (flags & directory) != 0;
  const bool sync = (flags & kSyncBit) != 0 && (flags & kDataSync) != 0;

  // (bit, name) pairs of this ABI, then sorted by bit so the output order is ascending.
  std::vector<NamedBit> bits(kCommonOpenBits.begin(), kCommonOpenBits.end());
  bits.push_back({arm ? kArmDirect : kGenericDirect, "O_DIRECT"});
  bits.push_back({arm ? kArmLargefile : kGenericLargefile, "O_LARGEFILE"});
  bits.push_back({arm ? kArmNofollow : kGenericNofollow, "O_NOFOLLOW"});
  if (!tmpfile) {
    bits.push_back({directory, "O_DIRECTORY"});
    bits.push_back({kTmpfileBit, "__O_TMPFILE"});
  } else {
    bits.push_back({kTmpfileBit, "O_TMPFILE"});
  }
  if (sync) {
    bits.push_back({kSyncBit, "O_SYNC"});
  } else {
    bits.push_back({kDataSync, "O_DSYNC"});
    bits.push_back({kSyncBit, "__O_SYNC"});
  }
  bits.push_back({kPathBit, "O_PATH"});
  for (std::size_t index = 1; index < bits.size(); ++index) {
    for (std::size_t other = index; other > 0 && bits[other - 1].bit > bits[other].bit; --other) {
      std::swap(bits[other - 1], bits[other]);
    }
  }

  std::vector<std::string> names;
  switch (flags & kAccessModeMask) {
    case 0:
      names.emplace_back("O_RDONLY");
      break;
    case 1:
      names.emplace_back("O_WRONLY");
      break;
    case 2:
      names.emplace_back("O_RDWR");
      break;
    default:
      names.emplace_back("O_ACCMODE");
      break;
  }
  for (const NamedBit& entry : bits) {
    append_if(names, flags, entry.bit, entry.name);
  }
  return names;
}

bool open_flags_create(std::uint64_t flags) noexcept {
  return (flags & (kCreate | kTmpfileBit)) != 0;
}

bool open_flags_write_intent(std::uint64_t flags) noexcept {
  return (flags & (kAccessModeMask | kCreate | kTruncate | kAppend)) != 0;
}

std::vector<std::string> unlink_flag_names(std::uint64_t flags) {
  std::vector<std::string> names;
  append_if(names, flags, 0x200, "AT_REMOVEDIR");
  return names;
}

std::vector<std::string> rename_flag_names(std::uint64_t flags) {
  std::vector<std::string> names;
  append_if(names, flags, 0x1, "RENAME_NOREPLACE");
  append_if(names, flags, 0x2, "RENAME_EXCHANGE");
  append_if(names, flags, 0x4, "RENAME_WHITEOUT");
  return names;
}

std::string errno_name(std::int32_t error_number) {
  for (const ErrnoName& entry : kErrnoNames) {
    if (entry.number == error_number) {
      return std::string(entry.name);
    }
  }
  return "errno_" + std::to_string(error_number);
}

std::string_view tcp_state_name(std::uint8_t state) noexcept {
  return state < kTcpStateNames.size() ? kTcpStateNames[state] : std::string_view{"unknown"};
}

std::string_view attribution_name(std::uint8_t attribution) noexcept {
  if (attribution == AF_RAW_ATTRIBUTION_PROCESS_CONTEXT) {
    return "process_context";
  }
  if (attribution == AF_RAW_ATTRIBUTION_SOCKET_MAP) {
    return "socket_map";
  }
  return "unknown";
}

}  // namespace agentforge::sensor
