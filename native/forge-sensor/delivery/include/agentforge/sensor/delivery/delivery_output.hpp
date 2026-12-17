#pragma once

#include <memory>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/config.hpp"
#include "agentforge/sensor/delivery/delivery_health.hpp"
#include "agentforge/sensor/delivery/spool_signal.hpp"
#include "agentforge/sensor/delivery/spool_sink.hpp"
#include "agentforge/sensor/delivery/stream_epoch_store.hpp"
#include "agentforge/sensor/delivery/transport_state.hpp"
#include "agentforge/sensor/pipeline.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/spool/file_system.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "agentforge/sensor/transport/batcher.hpp"

namespace agentforge::sensor::delivery {

/// The opt-in delivery output of a collector (Phase 1D), assembled from a configuration 1.3 with
/// `spool` and `delivery` sections: the stream epoch store and the spool in the state directory,
/// the SpoolSink that fills the spool, the signal the sender waits on, the board the sender
/// reports to (it starts with transport_not_started) and the health provider the pipeline reads.
///
/// Wiring:
///   auto output = DeliveryOutput::open(config, file_system, clock, ids);
///   auto options = output->pipeline_options(PipelineOptions::from_config(config));
///   SensorPipeline::Parts parts{source, normalizer, output->sink(), clock, reporter,
///                               &output->health()};
///   // The sender reads output->spool(), waits on output->signal() and reports to
///   // output->transport_board().
///   ... pipeline->stop(); stop the sender; output->close();
class DeliveryOutput {
  struct ConstructionKey {
    explicit ConstructionKey() = default;
  };

 public:
  /// Opens the stream epoch store, then the spool, in config.spool->directory, draws the run's
  /// stream nonce (DC-SEN-034: 128 bits from OpenSSL's RAND_bytes; every stream of this run carries
  /// it) and creates the sink. Fails with invalid_argument when the configuration has no delivery
  /// output, and with the store's, spool's or sink's error, or with internal_error when the random
  /// generator fails. The file system, clock and identifier source must outlive the output; the
  /// clock should be the pipeline's.
  [[nodiscard]] static Result<std::unique_ptr<DeliveryOutput>> open(
      const SensorConfig& config, spool::SpoolFileSystem& file_system, const Clock& clock,
      transport::BatchIdSource& ids);

  DeliveryOutput(ConstructionKey key, std::unique_ptr<StreamEpochStore> epochs,
                 std::unique_ptr<spool::Spool> spool, transport::RandomId stream_nonce);
  DeliveryOutput(const DeliveryOutput&) = delete;
  DeliveryOutput& operator=(const DeliveryOutput&) = delete;
  DeliveryOutput(DeliveryOutput&&) = delete;
  DeliveryOutput& operator=(DeliveryOutput&&) = delete;
  ~DeliveryOutput() = default;

  /// `base` with the stream epoch of the next run (above every epoch reserved before, and not
  /// below base.initial_stream_epoch) and the hook that reserves each epoch before the pipeline
  /// uses it. Fails with sequence_exhausted when no epoch is left. The output must outlive the
  /// pipeline.
  [[nodiscard]] Result<PipelineOptions> pipeline_options(PipelineOptions base) const;

  [[nodiscard]] SpoolSink& sink() noexcept { return *sink_; }
  [[nodiscard]] const DeliveryHealth& health() const noexcept { return *health_; }
  [[nodiscard]] spool::Spool& spool() noexcept { return *spool_; }
  [[nodiscard]] SpoolSignal& signal() noexcept { return signal_; }
  [[nodiscard]] TransportStateBoard& transport_board() noexcept { return board_; }
  [[nodiscard]] StreamEpochStore& epochs() noexcept { return *epochs_; }
  /// The run's stream nonce, part of the identity of every stream this output delivers.
  [[nodiscard]] const transport::RandomId& stream_nonce() const noexcept { return stream_nonce_; }

  /// Wakes every waiter of the signal for good and closes the spool. Call it once, after the
  /// pipeline stopped (its final flush) and the sender stopped reading.
  [[nodiscard]] Result<void> close();

 private:
  // Declaration order is construction order: the sink uses the spool and the signal, the health
  // provider uses the spool, the sink and the board.
  std::unique_ptr<StreamEpochStore> epochs_;
  std::unique_ptr<spool::Spool> spool_;
  transport::RandomId stream_nonce_;
  SpoolSignal signal_;
  TransportStateBoard board_;
  std::unique_ptr<SpoolSink> sink_;
  std::unique_ptr<DeliveryHealth> health_;
};

}  // namespace agentforge::sensor::delivery
