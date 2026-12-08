#pragma once

#include <memory>

#include <bpf/libbpf.h>

/// Move-only RAII owners of libbpf objects (Phase 1B). Each deleter accepts null, so a
/// default-constructed or moved-from handle is always safe to destroy. Destruction order is the
/// owner's responsibility: ring buffer first, then links, then the object that owns the maps and
/// programs (LibbpfProcessSource::stop()).
namespace agentforge::sensor::linux_adapter {

struct RingBufferDeleter {
  void operator()(ring_buffer* buffer) const noexcept {
    if (buffer != nullptr) {
      ring_buffer__free(buffer);
    }
  }
};

struct BpfLinkDeleter {
  void operator()(bpf_link* link) const noexcept {
    if (link != nullptr) {
      // Detaches the program; the result only reports an already-detached link.
      static_cast<void>(bpf_link__destroy(link));
    }
  }
};

struct BpfObjectDeleter {
  void operator()(bpf_object* object) const noexcept {
    if (object != nullptr) {
      bpf_object__close(object);
    }
  }
};

using RingBufferHandle = std::unique_ptr<ring_buffer, RingBufferDeleter>;
using BpfLinkHandle = std::unique_ptr<bpf_link, BpfLinkDeleter>;
using BpfObjectHandle = std::unique_ptr<bpf_object, BpfObjectDeleter>;

}  // namespace agentforge::sensor::linux_adapter
