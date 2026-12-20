#include "agentforge/sensor/tls/dev_pki.hpp"

#include <array>
#include <cerrno>
#include <chrono>
#include <cstddef>
#include <functional>
#include <memory>
#include <set>
#include <string>
#include <system_error>
#include <utility>
#include <vector>

#include <fcntl.h>
#include <openssl/bio.h>
#include <openssl/bn.h>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/rand.h>
#include <openssl/x509.h>
#include <openssl/x509v3.h>
#include <sys/stat.h>
#include <unistd.h>

#include "agentforge/sensor/tls/tls.hpp"
#include "openssl_errors.hpp"
#include "posix_socket.hpp"

namespace agentforge::sensor::tls::dev_pki {
namespace {

namespace fs = std::filesystem;
using std::chrono::seconds;

constexpr seconds kBackdate{std::chrono::minutes{5}};
constexpr seconds kDay{std::chrono::hours{24}};
constexpr std::string_view kOrganization = "AgentForge development PKI, not for production";
constexpr mode_t kDirectoryMode = 0700;
constexpr mode_t kKeyMode = 0600;
constexpr mode_t kCertificateMode = 0644;
constexpr mode_t kGroupAndOthers = 077;
constexpr std::size_t kSerialBytes = 16;

struct PkeyFree {
  void operator()(EVP_PKEY* key) const noexcept { EVP_PKEY_free(key); }
};
using PkeyPtr = std::unique_ptr<EVP_PKEY, PkeyFree>;
struct PkeyContextFree {
  void operator()(EVP_PKEY_CTX* context) const noexcept { EVP_PKEY_CTX_free(context); }
};
using PkeyContextPtr = std::unique_ptr<EVP_PKEY_CTX, PkeyContextFree>;
struct X509Free {
  void operator()(X509* certificate) const noexcept { X509_free(certificate); }
};
using X509Ptr = std::unique_ptr<X509, X509Free>;
struct ExtensionFree {
  void operator()(X509_EXTENSION* extension) const noexcept { X509_EXTENSION_free(extension); }
};
using ExtensionPtr = std::unique_ptr<X509_EXTENSION, ExtensionFree>;
struct BignumFree {
  void operator()(BIGNUM* number) const noexcept { BN_free(number); }
};
using BignumPtr = std::unique_ptr<BIGNUM, BignumFree>;
struct BioFree {
  void operator()(BIO* bio) const noexcept { BIO_free_all(bio); }
};
using BioPtr = std::unique_ptr<BIO, BioFree>;

Error pki_error(ErrorCode code, std::string message) { return Error{code, std::move(message)}; }

Error openssl_error(std::string_view what) {
  return pki_error(ErrorCode::internal_error, std::string(what) + ": " + detail::openssl_errors());
}

Error file_error(const fs::path& path, std::string_view what, int errno_value) {
  return pki_error(ErrorCode::io_error, std::string(what) + " '" + path.string() +
                                            "': " + std::generic_category().message(errno_value));
}

Error exists_error(const fs::path& path) {
  return pki_error(ErrorCode::invalid_state,
                   "'" + path.string() +
                       "' already exists; pass force (--force) to replace the development PKI");
}

/// A host name for a certificate's dNSName: labels of letters, digits and inner hyphens.
bool is_dns_name(std::string_view name) {
  constexpr std::size_t kMaxName = 253;
  constexpr std::size_t kMaxLabel = 63;
  if (name.empty() || name.size() > kMaxName || detail::is_ip_literal(name)) {
    return false;
  }
  std::size_t label = 0;
  char previous = '.';
  for (const char character : name) {
    if (character == '.') {
      if (label == 0 || previous == '-') {
        return false;
      }
      label = 0;
    } else {
      const bool alphanumeric = (character >= 'a' && character <= 'z') ||
                                (character >= 'A' && character <= 'Z') ||
                                (character >= '0' && character <= '9');
      if ((!alphanumeric && character != '-') || (character == '-' && label == 0)) {
        return false;
      }
      ++label;
      if (label > kMaxLabel) {
        return false;
      }
    }
    previous = character;
  }
  return label > 0 && previous != '-';
}

Result<PkeyPtr> generate_key() {
  using R = Result<PkeyPtr>;
  ERR_clear_error();
  const PkeyContextPtr context(EVP_PKEY_CTX_new_from_name(nullptr, "EC", nullptr));
  if (!context || EVP_PKEY_keygen_init(context.get()) != 1 ||
      EVP_PKEY_CTX_set_group_name(context.get(), "P-256") != 1) {
    return R::failure(openssl_error("cannot set up P-256 key generation"));
  }
  EVP_PKEY* key = nullptr;
  if (EVP_PKEY_generate(context.get(), &key) != 1) {
    return R::failure(openssl_error("P-256 key generation failed"));
  }
  return R::success(PkeyPtr(key));
}

struct Profile {
  std::string_view common_name;
  bool authority{false};
  /// OpenSSL extension value syntax; empty for none.
  std::string extended_key_usage;
  std::string subject_alt_names;
  /// Relative to now.
  seconds not_before{-kBackdate};
  seconds not_after{};
};

Result<void> add_name(X509_NAME* name, const char* field, std::string_view text) {
  const std::vector<unsigned char> bytes(text.begin(), text.end());
  if (X509_NAME_add_entry_by_txt(name, field, MBSTRING_ASC, bytes.data(),
                                 static_cast<int>(bytes.size()), -1, 0) != 1) {
    return Result<void>::failure(openssl_error("cannot build a certificate name"));
  }
  return Result<void>::success();
}

Result<void> add_extension(X509* certificate, X509V3_CTX* context, int nid,
                           const std::string& value) {
  const ExtensionPtr extension(X509V3_EXT_nconf_nid(nullptr, context, nid, value.c_str()));
  if (!extension || X509_add_ext(certificate, extension.get(), -1) != 1) {
    return Result<void>::failure(openssl_error("cannot add the extension '" + value + "'"));
  }
  return Result<void>::success();
}

/// Issues a certificate for `subject_key`, signed with `issuer_key`; a null `issuer` means
/// self-signed (then `issuer_key` is the subject's own key).
Result<X509Ptr> issue(const Profile& profile, EVP_PKEY* subject_key, X509* issuer,
                      EVP_PKEY* issuer_key) {
  using R = Result<X509Ptr>;
  ERR_clear_error();
  X509Ptr certificate(X509_new());
  if (!certificate) {
    return R::failure(openssl_error("X509_new"));
  }
  X509* raw = certificate.get();
  std::array<unsigned char, kSerialBytes> serial{};
  if (RAND_bytes(serial.data(), static_cast<int>(serial.size())) != 1) {
    return R::failure(openssl_error("cannot draw a serial number"));
  }
  // Positive (top bit clear) and full length (next bit set), so never zero.
  serial[0] = static_cast<unsigned char>((serial[0] & 0x3FU) | 0x40U);
  const BignumPtr number(BN_bin2bn(serial.data(), static_cast<int>(serial.size()), nullptr));
  if (!number || X509_set_version(raw, X509_VERSION_3) != 1 ||
      BN_to_ASN1_INTEGER(number.get(), X509_get_serialNumber(raw)) == nullptr ||
      X509_gmtime_adj(X509_getm_notBefore(raw), static_cast<long>(profile.not_before.count())) ==
          nullptr ||
      X509_gmtime_adj(X509_getm_notAfter(raw), static_cast<long>(profile.not_after.count())) ==
          nullptr ||
      X509_set_pubkey(raw, subject_key) != 1) {
    return R::failure(openssl_error("cannot fill in the certificate"));
  }
  X509_NAME* subject = X509_get_subject_name(raw);
  if (auto added = add_name(subject, "O", kOrganization); !added) {
    return R::failure(std::move(added).error());
  }
  if (auto added = add_name(subject, "CN", profile.common_name); !added) {
    return R::failure(std::move(added).error());
  }
  if (X509_set_issuer_name(raw, issuer == nullptr ? subject : X509_get_subject_name(issuer)) != 1) {
    return R::failure(openssl_error("cannot set the issuer"));
  }
  X509V3_CTX context{};
  X509V3_set_ctx(&context, issuer == nullptr ? raw : issuer, raw, nullptr, nullptr, 0);
  // Order matters: the authority key identifier of a self-signed CA is copied from its own
  // subject key identifier, so that one comes first.
  std::vector<std::pair<int, std::string>> extensions{
      {NID_basic_constraints, profile.authority ? "critical,CA:TRUE" : "critical,CA:FALSE"},
      {NID_key_usage,
       profile.authority ? "critical,keyCertSign,cRLSign" : "critical,digitalSignature"},
      {NID_subject_key_identifier, "hash"},
      {NID_authority_key_identifier, "keyid:always"}};
  if (!profile.extended_key_usage.empty()) {
    extensions.emplace_back(NID_ext_key_usage, profile.extended_key_usage);
  }
  if (!profile.subject_alt_names.empty()) {
    extensions.emplace_back(NID_subject_alt_name, profile.subject_alt_names);
  }
  for (const auto& [nid, value] : extensions) {
    if (auto added = add_extension(raw, &context, nid, value); !added) {
      return R::failure(std::move(added).error());
    }
  }
  if (X509_sign(raw, issuer_key, EVP_sha256()) <= 0) {
    return R::failure(openssl_error("cannot sign the certificate"));
  }
  return R::success(std::move(certificate));
}

/// Creates `path` exclusively with exactly `mode` (never through an existing link) and lets
/// `write` fill it through a BIO; with `replace`, an existing file is unlinked first.
Result<void> write_file(const fs::path& path, mode_t mode, bool replace,
                        const std::function<int(BIO*)>& write) {
  using R = Result<void>;
  if (replace && ::unlink(path.c_str()) != 0 && errno != ENOENT) {
    return R::failure(file_error(path, "cannot replace", errno));
  }
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): open(2) is variadic.
  const detail::Fd file(::open(path.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC,
                               static_cast<unsigned>(mode)));
  if (!file.valid()) {
    const int reason = errno;
    return R::failure(reason == EEXIST ? exists_error(path)
                                       : file_error(path, "cannot create", reason));
  }
  // The umask may have removed permission bits: set exactly the intended mode.
  if (::fchmod(file.get(), mode) != 0) {
    return R::failure(file_error(path, "cannot set the mode of", errno));
  }
  ERR_clear_error();
  const BioPtr bio(BIO_new_fd(file.get(), BIO_NOCLOSE));
  // BIO_flush() is a macro with a C-style cast; this is the call it expands to.
  if (!bio || write(bio.get()) != 1 || BIO_ctrl(bio.get(), BIO_CTRL_FLUSH, 0, nullptr) != 1) {
    return R::failure(openssl_error("cannot write '" + path.string() + "'"));
  }
  if (::fsync(file.get()) != 0) {
    return R::failure(file_error(path, "cannot flush", errno));
  }
  return R::success();
}

/// Creates the directory with mode 0700 (its missing parents with the default mode), or checks an
/// existing one: a real directory, owned by this user, without group or other permissions.
Result<void> prepare_directory(const fs::path& directory) {
  using R = Result<void>;
  struct stat status {};
  if (::lstat(directory.c_str(), &status) != 0) {
    if (errno != ENOENT) {
      return R::failure(file_error(directory, "cannot inspect", errno));
    }
    if (directory.has_parent_path()) {
      std::error_code error;
      fs::create_directories(directory.parent_path(), error);
      if (error) {
        return R::failure(pki_error(
            ErrorCode::io_error,
            "cannot create '" + directory.parent_path().string() + "': " + error.message()));
      }
    }
    if (::mkdir(directory.c_str(), kDirectoryMode) != 0) {
      return R::failure(file_error(directory, "cannot create", errno));
    }
    if (::chmod(directory.c_str(), kDirectoryMode) != 0 ||
        ::lstat(directory.c_str(), &status) != 0) {
      return R::failure(file_error(directory, "cannot set the mode of", errno));
    }
  }
  if (!S_ISDIR(status.st_mode)) {
    return R::failure(pki_error(
        ErrorCode::invalid_argument,
        "'" + directory.string() + "' is not a directory (a symbolic link is not followed)"));
  }
  if (status.st_uid != ::geteuid()) {
    return R::failure(pki_error(ErrorCode::invalid_argument,
                                "'" + directory.string() + "' is not owned by the current user"));
  }
  if ((status.st_mode & kGroupAndOthers) != 0) {
    return R::failure(pki_error(ErrorCode::invalid_argument,
                                "'" + directory.string() +
                                    "' is accessible to group or others; the PKI directory must "
                                    "have mode 0700"));
  }
  return R::success();
}

struct Authority {
  PkeyPtr key;
  X509Ptr certificate;
};

/// The CA outlives every certificate it issues, the not-yet-valid fixtures included.
Result<Authority> make_authority(std::string_view common_name, seconds validity) {
  using R = Result<Authority>;
  auto key = generate_key();
  if (!key) {
    return R::failure(std::move(key).error());
  }
  Profile profile;
  profile.common_name = common_name;
  profile.authority = true;
  profile.not_before = -2 * kDay;
  profile.not_after = validity + 2 * kDay;
  auto certificate = issue(profile, key.value().get(), nullptr, key.value().get());
  if (!certificate) {
    return R::failure(std::move(certificate).error());
  }
  return R::success(Authority{std::move(key).value(), std::move(certificate).value()});
}

class Writer {
 public:
  explicit Writer(bool replace) : replace_(replace) {}

  Result<void> certificate(const fs::path& path, X509* certificate) {
    return record(path, write_file(path, kCertificateMode, replace_, [certificate](BIO* bio) {
                    return PEM_write_bio_X509(bio, certificate);
                  }));
  }

  /// Issues a fresh key and certificate under `name` in `directory`.
  Result<void> pair(const fs::path& directory, std::string_view name, const Profile& profile,
                    const Authority& authority) {
    auto key = generate_key();
    if (!key) {
      return Result<void>::failure(std::move(key).error());
    }
    auto issued =
        issue(profile, key.value().get(), authority.certificate.get(), authority.key.get());
    if (!issued) {
      return Result<void>::failure(std::move(issued).error());
    }
    const Pair files = dev_pki::pair(directory, name);
    if (auto written = certificate(files.certificate, issued.value().get()); !written) {
      return written;
    }
    EVP_PKEY* private_key = key.value().get();
    // Unencrypted PKCS#8, written straight to the 0600 file; OpenSSL clears its own buffers.
    return record(files.key, write_file(files.key, kKeyMode, replace_, [private_key](BIO* bio) {
                    return PEM_write_bio_PrivateKey(bio, private_key, nullptr, nullptr, 0, nullptr,
                                                    nullptr);
                  }));
  }

  [[nodiscard]] std::vector<fs::path> take_files() { return std::move(files_); }

 private:
  Result<void> record(const fs::path& path, Result<void> written) {
    if (written) {
      files_.push_back(path);
    }
    return written;
  }

  bool replace_;
  std::vector<fs::path> files_;
};

Profile leaf(std::string_view common_name, std::string extended_key_usage,
             std::string subject_alt_names, seconds not_before, seconds not_after) {
  Profile profile;
  profile.common_name = common_name;
  profile.extended_key_usage = std::move(extended_key_usage);
  profile.subject_alt_names = std::move(subject_alt_names);
  profile.not_before = not_before;
  profile.not_after = not_after;
  return profile;
}

}  // namespace

Pair pair(const std::filesystem::path& directory, std::string_view name) {
  const std::string base(name);
  return Pair{directory / (base + ".crt"), directory / (base + ".key")};
}

std::string collector_name(std::string_view collector_id) {
  return "collector-" + std::string(collector_id);
}

Result<void> check_output_location(const std::filesystem::path& directory) {
  using R = Result<void>;
  std::error_code error;
  const fs::path absolute = fs::absolute(directory, error);
  if (error) {
    return R::failure(pki_error(ErrorCode::io_error,
                                "cannot resolve '" + directory.string() + "': " + error.message()));
  }
  const fs::path resolved = fs::weakly_canonical(absolute, error);
  if (error) {
    return R::failure(pki_error(ErrorCode::io_error,
                                "cannot resolve '" + directory.string() + "': " + error.message()));
  }
  for (fs::path candidate = resolved;; candidate = candidate.parent_path()) {
    std::error_code ignored;
    if (fs::exists(candidate / ".git", ignored)) {
      std::vector<fs::path> parts;
      for (const fs::path& part : resolved.lexically_relative(candidate)) {
        if (!part.empty() && part != ".") {
          parts.push_back(part);
        }
      }
      if (parts.size() >= 2 && parts.front() == "build") {
        return R::success();
      }
      return R::failure(pki_error(
          ErrorCode::invalid_argument,
          "'" + directory.string() + "' is inside the Git work tree '" + candidate.string() +
              "': write development keys outside any repository, or below its build/ directory"));
    }
    if (candidate == candidate.parent_path()) {
      return R::success();
    }
  }
}

namespace {

constexpr std::string_view kReceiverName = "AgentForge development receiver";
constexpr std::string_view kCollectorName = "AgentForge development collector";
constexpr std::array<std::string_view, 8> kNegativePairs{
    kCollectorOtherCa, kCollectorExpired, kCollectorNotYetValid, kReceiverNotYetValid,
    kCollectorNoUri,   kCollectorTwoUris, kCollectorOtherId,     kReceiverWrongName};

/// The first problem with `options`, as invalid_argument.
Result<void> validate(const Options& options) {
  using R = Result<void>;
  const auto invalid = [](std::string message) {
    return R::failure(pki_error(ErrorCode::invalid_argument, std::move(message)));
  };
  if (options.output_directory.empty()) {
    return invalid("an output directory is required");
  }
  if (options.collector_ids.empty()) {
    return invalid("at least one collector ID is required");
  }
  std::set<std::string, std::less<>> ids;
  for (const std::string& id : options.collector_ids) {
    if (!is_collector_id(id)) {
      return invalid("'" + id + "' is not a collector ID (1 to 128 characters of [A-Za-z0-9._-])");
    }
    if (!ids.insert(id).second) {
      return invalid("the collector ID '" + id + "' is listed twice");
    }
  }
  if (!is_collector_id(options.other_collector_id) || ids.contains(options.other_collector_id)) {
    return invalid(
        "the other collector ID must be a valid collector ID that is not issued a regular "
        "certificate");
  }
  if (!is_dns_name(options.server_name)) {
    return invalid("'" + options.server_name + "' is not a DNS name");
  }
  if (options.validity <= std::chrono::hours{0} || options.validity > kMaximumValidity) {
    return invalid("the validity must be positive and at most 90 days");
  }
  return R::success();
}

/// Refuses (invalid_state) if any file generate() would write already exists.
Result<void> check_nothing_exists(const Options& options, const fs::path& directory,
                                  const fs::path& negative) {
  std::vector<fs::path> planned{pair(directory, kCa).certificate};
  const auto plan = [&planned](const fs::path& where, std::string_view name) {
    const Pair files = pair(where, name);
    planned.push_back(files.certificate);
    planned.push_back(files.key);
  };
  plan(directory, kReceiver);
  for (const std::string& id : options.collector_ids) {
    plan(directory, collector_name(id));
  }
  if (options.negative_fixtures) {
    planned.push_back(pair(negative, kOtherCa).certificate);
    for (const std::string_view name : kNegativePairs) {
      plan(negative, name);
    }
  }
  for (const fs::path& path : planned) {
    std::error_code ignored;
    if (fs::exists(fs::symlink_status(path, ignored))) {
      return Result<void>::failure(exists_error(path));
    }
  }
  return Result<void>::success();
}

/// subjectAltName values shared by several certificates.
struct Names {
  std::string receiver;
  std::string first_collector;
  std::string other_collector;
};

/// ca.crt, the receiver pair and one pair per collector.
Result<void> write_regular(Writer& writer, const Options& options, const fs::path& directory,
                           const Authority& authority, const Names& names) {
  const seconds validity = options.validity;
  if (auto done = writer.certificate(pair(directory, kCa).certificate, authority.certificate.get());
      !done) {
    return done;
  }
  if (auto done = writer.pair(
          directory, kReceiver,
          leaf(kReceiverName, "serverAuth", names.receiver, -kBackdate, validity), authority);
      !done) {
    return done;
  }
  const std::string uri_prefix = "URI:" + std::string(kCollectorUriPrefix);
  for (const std::string& id : options.collector_ids) {
    if (auto done = writer.pair(
            directory, collector_name(id),
            leaf(kCollectorName, "clientAuth", uri_prefix + id, -kBackdate, validity), authority);
        !done) {
      return done;
    }
  }
  return Result<void>::success();
}

/// The other CA and the negative fixtures under negative/.
Result<void> write_negative(Writer& writer, const Options& options, const fs::path& negative,
                            const Authority& authority, const Names& names) {
  const seconds validity = options.validity;
  auto other = make_authority("AgentForge development other CA, trusted by nothing", validity);
  if (!other) {
    return Result<void>::failure(std::move(other).error());
  }
  if (auto done =
          writer.certificate(pair(negative, kOtherCa).certificate, other.value().certificate.get());
      !done) {
    return done;
  }
  struct Fixture {
    std::string_view name;
    Profile profile;
    const Authority* signer;
  };
  const std::string& first = names.first_collector;
  const std::string& other_id = names.other_collector;
  const std::vector<Fixture> fixtures{
      {kCollectorOtherCa, leaf(kCollectorName, "clientAuth", first, -kBackdate, validity),
       &other.value()},
      {kCollectorExpired, leaf(kCollectorName, "clientAuth", first, -2 * kDay, -kDay), &authority},
      {kCollectorNotYetValid, leaf(kCollectorName, "clientAuth", first, kDay, kDay + validity),
       &authority},
      {kReceiverNotYetValid,
       leaf(kReceiverName, "serverAuth", names.receiver, kDay, kDay + validity), &authority},
      {kCollectorNoUri,
       leaf(kCollectorName, "clientAuth", "DNS:collector.invalid", -kBackdate, validity),
       &authority},
      {kCollectorTwoUris,
       leaf(kCollectorName, "clientAuth", first + "," + other_id, -kBackdate, validity),
       &authority},
      {kCollectorOtherId, leaf(kCollectorName, "clientAuth", other_id, -kBackdate, validity),
       &authority},
      {kReceiverWrongName,
       leaf(kReceiverName, "serverAuth", "DNS:" + std::string(kWrongServerName), -kBackdate,
            validity),
       &authority}};
  for (const Fixture& fixture : fixtures) {
    if (auto done = writer.pair(negative, fixture.name, fixture.profile, *fixture.signer); !done) {
      return done;
    }
  }
  return Result<void>::success();
}

}  // namespace

Result<Generated> generate(const Options& options) {
  using R = Result<Generated>;
  if (auto valid = validate(options); !valid) {
    return R::failure(std::move(valid).error());
  }
  fs::path directory = options.output_directory.lexically_normal();
  if (!directory.has_filename() && directory.has_parent_path()) {
    directory = directory.parent_path();  // "dir/" names "dir".
  }
  if (auto location = check_output_location(directory); !location) {
    return R::failure(std::move(location).error());
  }
  const fs::path negative = directory / kNegativeDirectory;
  // Without force, refuse before creating anything.
  if (!options.force) {
    if (auto absent = check_nothing_exists(options, directory, negative); !absent) {
      return R::failure(std::move(absent).error());
    }
  }
  if (auto prepared = prepare_directory(directory); !prepared) {
    return R::failure(std::move(prepared).error());
  }
  if (options.negative_fixtures) {
    if (auto prepared = prepare_directory(negative); !prepared) {
      return R::failure(std::move(prepared).error());
    }
  }
  auto authority = make_authority("AgentForge development CA", options.validity);
  if (!authority) {
    return R::failure(std::move(authority).error());
  }
  const std::string uri_prefix = "URI:" + std::string(kCollectorUriPrefix);
  const Names names{"DNS:" + options.server_name + ",IP:127.0.0.1",
                    uri_prefix + options.collector_ids.front(),
                    uri_prefix + options.other_collector_id};
  // Every step stops at the first failure; files already written stay for inspection.
  Writer writer(options.force);
  if (auto done = write_regular(writer, options, directory, authority.value(), names); !done) {
    return R::failure(std::move(done).error());
  }
  if (options.negative_fixtures) {
    if (auto done = write_negative(writer, options, negative, authority.value(), names); !done) {
      return R::failure(std::move(done).error());
    }
  }
  return R::success(Generated{writer.take_files()});
}

}  // namespace agentforge::sensor::tls::dev_pki
