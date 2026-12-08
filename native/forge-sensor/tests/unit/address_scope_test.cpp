#include "agentforge/sensor/address_scope.hpp"

#include <array>
#include <cstdint>
#include <string>

#include <gtest/gtest.h>

#include "agentforge/sensor/kernel_names.hpp"

namespace agentforge::sensor {
namespace {

AddressBytes v4(std::uint8_t a, std::uint8_t b, std::uint8_t c, std::uint8_t d) {
  return AddressBytes{a, b, c, d};
}

AddressBytes v6(std::array<std::uint16_t, 8> groups) {
  AddressBytes bytes{};
  for (std::size_t index = 0; index < groups.size(); ++index) {
    bytes[index * 2] = static_cast<std::uint8_t>(groups[index] >> 8U);
    bytes[index * 2 + 1] = static_cast<std::uint8_t>(groups[index] & 0xFFU);
  }
  return bytes;
}

AddressScope scope4(std::uint8_t a, std::uint8_t b, std::uint8_t c, std::uint8_t d) {
  return classify_address(AF_RAW_FAMILY_IPV4, v4(a, b, c, d));
}

AddressScope scope6(std::array<std::uint16_t, 8> groups) {
  return classify_address(AF_RAW_FAMILY_IPV6, v6(groups));
}

TEST(AddressScope, Ipv4Ranges) {
  EXPECT_EQ(scope4(127, 0, 0, 1), AddressScope::loopback);
  EXPECT_EQ(scope4(127, 255, 255, 254), AddressScope::loopback);
  EXPECT_EQ(scope4(10, 0, 0, 1), AddressScope::private_network);
  EXPECT_EQ(scope4(172, 16, 0, 1), AddressScope::private_network);
  EXPECT_EQ(scope4(172, 31, 255, 255), AddressScope::private_network);
  EXPECT_EQ(scope4(172, 15, 0, 1), AddressScope::public_network);
  EXPECT_EQ(scope4(172, 32, 0, 1), AddressScope::public_network);
  EXPECT_EQ(scope4(192, 168, 1, 1), AddressScope::private_network);
  EXPECT_EQ(scope4(100, 64, 0, 1), AddressScope::private_network);
  EXPECT_EQ(scope4(100, 127, 255, 255), AddressScope::private_network);
  EXPECT_EQ(scope4(100, 128, 0, 1), AddressScope::public_network);
  EXPECT_EQ(scope4(169, 254, 10, 10), AddressScope::link_local);
  EXPECT_EQ(scope4(8, 8, 8, 8), AddressScope::public_network);
  EXPECT_EQ(scope4(126, 255, 255, 255), AddressScope::public_network);
  EXPECT_EQ(scope4(128, 0, 0, 1), AddressScope::public_network);
}

TEST(AddressScope, Ipv4RangesThatAreNotOrdinaryUnicast) {
  EXPECT_EQ(scope4(0, 0, 0, 0), AddressScope::unknown);
  EXPECT_EQ(scope4(224, 0, 0, 1), AddressScope::unknown);
  EXPECT_EQ(scope4(240, 0, 0, 1), AddressScope::unknown);
  EXPECT_EQ(scope4(255, 255, 255, 255), AddressScope::unknown);
  // RFC 5737 documentation ranges, used by the contract fixtures.
  EXPECT_EQ(scope4(192, 0, 2, 10), AddressScope::unknown);
  EXPECT_EQ(scope4(198, 51, 100, 10), AddressScope::unknown);
  EXPECT_EQ(scope4(203, 0, 113, 10), AddressScope::unknown);
  EXPECT_EQ(scope4(192, 0, 3, 10), AddressScope::public_network);
}

TEST(AddressScope, Ipv6Ranges) {
  EXPECT_EQ(scope6({0, 0, 0, 0, 0, 0, 0, 1}), AddressScope::loopback);
  EXPECT_EQ(scope6({0, 0, 0, 0, 0, 0, 0, 0}), AddressScope::unknown);
  EXPECT_EQ(scope6({0, 0, 0, 0, 0, 0, 0, 2}), AddressScope::unknown);
  EXPECT_EQ(scope6({0xfc00, 0, 0, 0, 0, 0, 0, 1}), AddressScope::private_network);
  EXPECT_EQ(scope6({0xfdff, 0, 0, 0, 0, 0, 0, 1}), AddressScope::private_network);
  EXPECT_EQ(scope6({0xfe80, 0, 0, 0, 0, 0, 0, 1}), AddressScope::link_local);
  EXPECT_EQ(scope6({0xfebf, 0, 0, 0, 0, 0, 0, 1}), AddressScope::link_local);
  EXPECT_EQ(scope6({0xfec0, 0, 0, 0, 0, 0, 0, 1}), AddressScope::public_network);
  EXPECT_EQ(scope6({0xff02, 0, 0, 0, 0, 0, 0, 1}), AddressScope::unknown);
  // RFC 3849 documentation range.
  EXPECT_EQ(scope6({0x2001, 0x0db8, 0, 0, 0, 0, 0, 1}), AddressScope::unknown);
  EXPECT_EQ(scope6({0x2001, 0x4860, 0x4860, 0, 0, 0, 0, 0x8888}), AddressScope::public_network);
}

TEST(AddressScope, Ipv4MappedAddressesUseTheIpv4Scope) {
  EXPECT_EQ(scope6({0, 0, 0, 0, 0, 0xffff, 0x7f00, 0x0001}), AddressScope::loopback);
  EXPECT_EQ(scope6({0, 0, 0, 0, 0, 0xffff, 0x0a00, 0x0001}), AddressScope::private_network);
  EXPECT_EQ(scope6({0, 0, 0, 0, 0, 0xffff, 0xc000, 0x0201}), AddressScope::unknown);
  EXPECT_EQ(scope6({0, 0, 0, 0, 0, 0xffff, 0x0808, 0x0808}), AddressScope::public_network);
}

TEST(AddressScope, UnknownFamilyIsUnknown) {
  EXPECT_EQ(classify_address(0, v4(127, 0, 0, 1)), AddressScope::unknown);
  EXPECT_EQ(classify_address(2, v4(127, 0, 0, 1)), AddressScope::unknown);
  EXPECT_FALSE(format_address(10, v4(127, 0, 0, 1)).has_value());
}

TEST(AddressScope, NamesAreStable) {
  EXPECT_EQ(to_string(AddressScope::loopback), "loopback");
  EXPECT_EQ(to_string(AddressScope::private_network), "private");
  EXPECT_EQ(to_string(AddressScope::link_local), "link_local");
  EXPECT_EQ(to_string(AddressScope::public_network), "public");
  EXPECT_EQ(to_string(AddressScope::unknown), "unknown");
}

TEST(AddressFormat, Ipv4) {
  EXPECT_EQ(format_address(AF_RAW_FAMILY_IPV4, v4(127, 0, 0, 1)), "127.0.0.1");
  EXPECT_EQ(format_address(AF_RAW_FAMILY_IPV4, v4(192, 0, 2, 255)), "192.0.2.255");
  EXPECT_EQ(format_address(AF_RAW_FAMILY_IPV4, v4(0, 0, 0, 0)), "0.0.0.0");
}

TEST(AddressFormat, Ipv6FollowsRfc5952) {
  const auto text = [](std::array<std::uint16_t, 8> groups) {
    return format_address(AF_RAW_FAMILY_IPV6, v6(groups)).value_or("?");
  };
  EXPECT_EQ(text({0, 0, 0, 0, 0, 0, 0, 1}), "::1");
  EXPECT_EQ(text({0, 0, 0, 0, 0, 0, 0, 0}), "::");
  EXPECT_EQ(text({0x2001, 0x0db8, 0, 0, 0, 0, 0, 1}), "2001:db8::1");
  EXPECT_EQ(text({0x2001, 0x0db8, 0, 0, 1, 0, 0, 1}), "2001:db8::1:0:0:1");
  // A single zero group is not compressed.
  EXPECT_EQ(text({0x2001, 0x0db8, 0, 1, 1, 1, 1, 1}), "2001:db8:0:1:1:1:1:1");
  EXPECT_EQ(text({0x2001, 0x0db8, 1, 1, 1, 1, 0, 0}), "2001:db8:1:1:1:1::");
  EXPECT_EQ(text({0xfe80, 0, 0, 0, 0x0a00, 0x27ff, 0xfe00, 0x0001}), "fe80::a00:27ff:fe00:1");
  EXPECT_EQ(text({0xABCD, 0xEF01, 0x2345, 0x6789, 0xABCD, 0xEF01, 0x2345, 0x6789}),
            "abcd:ef01:2345:6789:abcd:ef01:2345:6789");
  EXPECT_EQ(text({0, 0, 0, 0, 0, 0xffff, 0xc000, 0x0201}), "::ffff:192.0.2.1");
}

TEST(AddressFormat, UnspecifiedAddresses) {
  EXPECT_TRUE(is_unspecified_address(AF_RAW_FAMILY_IPV4, v4(0, 0, 0, 0)));
  EXPECT_FALSE(is_unspecified_address(AF_RAW_FAMILY_IPV4, v4(0, 0, 0, 1)));
  EXPECT_TRUE(is_unspecified_address(AF_RAW_FAMILY_IPV6, v6({0, 0, 0, 0, 0, 0, 0, 0})));
  EXPECT_FALSE(is_unspecified_address(AF_RAW_FAMILY_IPV6, v6({0, 0, 0, 0, 0, 0, 0, 1})));
}

using Names = std::vector<std::string>;

TEST(KernelNames, OpenFlagsOfTheGenericAbi) {
  EXPECT_EQ(open_flag_names(0, AF_RAW_ABI_LINUX_GENERIC), (Names{"O_RDONLY"}));
  EXPECT_EQ(open_flag_names(01101, AF_RAW_ABI_LINUX_GENERIC),
            (Names{"O_WRONLY", "O_CREAT", "O_TRUNC"}));
  EXPECT_EQ(open_flag_names(02 | 02000 | 02000000, AF_RAW_ABI_LINUX_GENERIC),
            (Names{"O_RDWR", "O_APPEND", "O_CLOEXEC"}));
  EXPECT_EQ(open_flag_names(0200000 | 0400000 | 040000 | 0100000, AF_RAW_ABI_LINUX_GENERIC),
            (Names{"O_RDONLY", "O_DIRECT", "O_LARGEFILE", "O_DIRECTORY", "O_NOFOLLOW"}));
  EXPECT_EQ(open_flag_names(3, AF_RAW_ABI_LINUX_GENERIC), (Names{"O_ACCMODE"}));
}

TEST(KernelNames, OpenFlagsOfTheArmAbiSwapFourValues) {
  // The same four bits mean different flags on arm and arm64.
  EXPECT_EQ(open_flag_names(040000, AF_RAW_ABI_LINUX_ARM), (Names{"O_RDONLY", "O_DIRECTORY"}));
  EXPECT_EQ(open_flag_names(0100000, AF_RAW_ABI_LINUX_ARM), (Names{"O_RDONLY", "O_NOFOLLOW"}));
  EXPECT_EQ(open_flag_names(0200000, AF_RAW_ABI_LINUX_ARM), (Names{"O_RDONLY", "O_DIRECT"}));
  EXPECT_EQ(open_flag_names(0400000, AF_RAW_ABI_LINUX_ARM), (Names{"O_RDONLY", "O_LARGEFILE"}));
  EXPECT_EQ(open_flag_names(040000, AF_RAW_ABI_LINUX_GENERIC), (Names{"O_RDONLY", "O_DIRECT"}));
  // What "ls" requests on arm64: O_RDONLY|O_NONBLOCK|O_CLOEXEC|O_DIRECTORY.
  EXPECT_EQ(open_flag_names(04000 | 02000000 | 040000, AF_RAW_ABI_LINUX_ARM),
            (Names{"O_RDONLY", "O_NONBLOCK", "O_DIRECTORY", "O_CLOEXEC"}));
}

TEST(KernelNames, TwoBitOpenFlags) {
  // O_SYNC is __O_SYNC | O_DSYNC; O_TMPFILE is __O_TMPFILE | O_DIRECTORY.
  EXPECT_EQ(open_flag_names(010000, AF_RAW_ABI_LINUX_GENERIC), (Names{"O_RDONLY", "O_DSYNC"}));
  EXPECT_EQ(open_flag_names(04010000, AF_RAW_ABI_LINUX_GENERIC), (Names{"O_RDONLY", "O_SYNC"}));
  EXPECT_EQ(open_flag_names(04000000, AF_RAW_ABI_LINUX_GENERIC), (Names{"O_RDONLY", "__O_SYNC"}));
  EXPECT_EQ(open_flag_names(020000000 | 0200000 | 02, AF_RAW_ABI_LINUX_GENERIC),
            (Names{"O_RDWR", "O_TMPFILE"}));
  EXPECT_EQ(open_flag_names(020000000 | 040000 | 02, AF_RAW_ABI_LINUX_ARM),
            (Names{"O_RDWR", "O_TMPFILE"}));
  EXPECT_EQ(open_flag_names(020000000, AF_RAW_ABI_LINUX_GENERIC),
            (Names{"O_RDONLY", "__O_TMPFILE"}));
  EXPECT_EQ(open_flag_names(010000000, AF_RAW_ABI_LINUX_GENERIC), (Names{"O_RDONLY", "O_PATH"}));
}

TEST(KernelNames, UnnamedBitsAreLeftOut) {
  EXPECT_EQ(open_flag_names(std::uint64_t{1} << 40U, AF_RAW_ABI_LINUX_GENERIC),
            (Names{"O_RDONLY"}));
}

TEST(KernelNames, CreateAndWriteIntent) {
  EXPECT_FALSE(open_flags_create(0));
  EXPECT_TRUE(open_flags_create(0100));
  EXPECT_TRUE(open_flags_create(020000000 | 0200000));
  EXPECT_FALSE(open_flags_write_intent(0));
  EXPECT_FALSE(open_flags_write_intent(02000000 | 040000));
  for (const std::uint64_t flags : {01U, 02U, 0100U, 01000U, 02000U}) {
    EXPECT_TRUE(open_flags_write_intent(flags)) << flags;
  }
}

TEST(KernelNames, UnlinkAndRenameFlags) {
  EXPECT_TRUE(unlink_flag_names(0).empty());
  EXPECT_EQ(unlink_flag_names(0x200), (Names{"AT_REMOVEDIR"}));
  EXPECT_TRUE(rename_flag_names(0).empty());
  EXPECT_EQ(rename_flag_names(1), (Names{"RENAME_NOREPLACE"}));
  EXPECT_EQ(rename_flag_names(6), (Names{"RENAME_EXCHANGE", "RENAME_WHITEOUT"}));
}

TEST(KernelNames, Errno) {
  EXPECT_EQ(errno_name(1), "EPERM");
  EXPECT_EQ(errno_name(2), "ENOENT");
  EXPECT_EQ(errno_name(13), "EACCES");
  EXPECT_EQ(errno_name(17), "EEXIST");
  EXPECT_EQ(errno_name(20), "ENOTDIR");
  EXPECT_EQ(errno_name(21), "EISDIR");
  EXPECT_EQ(errno_name(36), "ENAMETOOLONG");
  EXPECT_EQ(errno_name(39), "ENOTEMPTY");
  EXPECT_EQ(errno_name(40), "ELOOP");
  EXPECT_EQ(errno_name(122), "EDQUOT");
  EXPECT_EQ(errno_name(41), "errno_41");
  EXPECT_EQ(errno_name(4095), "errno_4095");
}

TEST(KernelNames, TcpStatesAttributionAndAbi) {
  EXPECT_EQ(tcp_state_name(AF_RAW_TCP_ESTABLISHED), "established");
  EXPECT_EQ(tcp_state_name(AF_RAW_TCP_SYN_SENT), "syn_sent");
  EXPECT_EQ(tcp_state_name(AF_RAW_TCP_CLOSE), "close");
  EXPECT_EQ(tcp_state_name(AF_RAW_TCP_FIN_WAIT1), "fin_wait1");
  EXPECT_EQ(tcp_state_name(AF_RAW_TCP_LAST_ACK), "last_ack");
  EXPECT_EQ(tcp_state_name(AF_RAW_TCP_BOUND_INACTIVE), "bound_inactive");
  EXPECT_EQ(tcp_state_name(0), "unknown");
  EXPECT_EQ(tcp_state_name(14), "unknown");
  EXPECT_EQ(attribution_name(AF_RAW_ATTRIBUTION_PROCESS_CONTEXT), "process_context");
  EXPECT_EQ(attribution_name(AF_RAW_ATTRIBUTION_SOCKET_MAP), "socket_map");
  EXPECT_EQ(attribution_name(0), "unknown");
  EXPECT_EQ(abi_name(AF_RAW_ABI_LINUX_GENERIC), "linux_generic");
  EXPECT_EQ(abi_name(AF_RAW_ABI_LINUX_ARM), "linux_arm");
  EXPECT_EQ(abi_name(0), "unknown");
}

}  // namespace
}  // namespace agentforge::sensor
