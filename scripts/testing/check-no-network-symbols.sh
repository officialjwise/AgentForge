#!/usr/bin/env bash
# Fails when one of our own libraries calls a function that opens or uses a network connection, of
# the system or of OpenSSL (Phase 2C, FR-FOR-009: the offline verifier works without a network).
#
#   scripts/testing/check-no-network-symbols.sh LIBRARY.a...
#
# It reads what the objects of static libraries refer to. It does not look at the finished program:
# OpenSSL's libcrypto is linked statically and brings its own socket functions with it, whether or
# not anybody calls them. Nor can it see a system call made without the C library. CI therefore also
# runs the verifier's tests in a network namespace without any interface.
#
# Exit codes: 0 none found, 1 at least one found, 2 usage, no nm, or a library without references
# (then nothing was checked).
set -euo pipefail

if [[ $# -eq 0 ]]; then
  echo "usage: check-no-network-symbols.sh LIBRARY.a..." >&2
  exit 2
fi
command -v nm >/dev/null || { echo "check-no-network-symbols: nm is not installed" >&2; exit 2; }

system='socket|socketpair|connect|bind|listen|accept|accept4|send|sendto|sendmsg|sendmmsg|recv|recvfrom|recvmsg|recvmmsg|shutdown|getaddrinfo|freeaddrinfo|getnameinfo|gethostbyname[0-9a-z_]*|gethostbyaddr[0-9a-z_]*|getpeername|getsockname|getsockopt|setsockopt|res_n?(query|search)'
openssl='SSL_[A-Za-z0-9_]+|TLS_[a-z_]+|OSSL_HTTP_[A-Za-z0-9_]+|OCSP_sendreq[a-z_]*|BIO_(new_|s_)?(connect|accept|socket|dgram|datagram|datagram_sctp)|BIO_(new_accept|new_dgram|lookup|lookup_ex|listen|bind|accept_ex|gethostbyname|get_port|socket_ioctl|socket_nbio|sock_[a-z_]+|ADDR[A-Za-z0-9_]*)'

# macOS puts an underscore before every C name.
prefix=''
[[ "$(uname -s)" != Darwin ]] || prefix='_'

status=0
total=0
for library in "$@"; do
  [[ -f "${library}" ]] || { echo "check-no-network-symbols: no such file: ${library}" >&2; exit 2; }
  # "  U name" on Linux, "_name" or "U _name" on macOS. Lines that name an object end with a colon.
  references="$(nm -u "${library}" 2>/dev/null | grep -v ':$' |
    sed -E "s/^[[:space:]]*([0-9a-f]+[[:space:]]+)?([UwWvV][[:space:]]+)?${prefix}//; s/@.*\$//" | sort -u)"
  references="$(grep -v '^$' <<<"${references}" || true)"
  if [[ -z "${references}" ]]; then
    echo "check-no-network-symbols: ${library} refers to nothing, so nothing was checked" >&2
    exit 2
  fi
  total=$((total + $(wc -l <<<"${references}")))
  if found="$(grep -xE "(${system}|${openssl})(\\\$[A-Z0-9_\$]+)?" <<<"${references}")"; then
    echo "check-no-network-symbols: ${library} calls network functions:" >&2
    while IFS= read -r name; do echo "  ${name}" >&2; done <<<"${found}"
    status=1
  fi
done
[[ "${status}" -ne 0 ]] ||
  echo "check-no-network-symbols: $# libraries, ${total} references, none of them to a network function"
exit "${status}"
