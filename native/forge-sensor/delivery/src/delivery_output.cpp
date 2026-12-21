#include "agentforge/sensor/delivery/delivery_output.hpp"

#include <memory>
#include <utility>

#include "agentforge/sensor/delivery/delivery_config.hpp"

namespace agentforge::sensor::delivery {

// Health 1.4 (D5): the pipeline reads this reason by its own constant.
static_assert(kTransportNotStartedReason == sensor::kTransportNotStartedReason);

Result<std::unique_ptr<DeliveryOutput>> DeliveryOutput::open(const SensorConfig& config,
                                                             spool::SpoolFileSystem& file_system,
                                                             const Clock& clock,
                                                             transport::BatchIdSource& ids) {
  using Opened = Result<std::unique_ptr<DeliveryOutput>>;
  if (!config.spool.has_value() || !config.delivery.has_value()) {
    return Opened::failure(Error{ErrorCode::invalid_argument,
                                 "the configuration has no delivery output (it needs the spool "
                                 "and delivery sections of configuration 1.3)"});
  }
  // The epoch store first: on a first start it writes its record before the spool creates any
  // state, so a record missing next to spool state later means it was lost.
  auto epochs = StreamEpochStore::open(config.spool->directory, file_system);
  if (!epochs) {
    return Opened::failure(std::move(epochs).error());
  }
  auto spool = spool::Spool::open(spool_options(*config.spool, config.collector_id), file_system);
  if (!spool) {
    return Opened::failure(std::move(spool).error());
  }
  auto nonce = transport::RandomId::generate();
  if (!nonce) {
    return Opened::failure(Error{ErrorCode::internal_error,
                                 "the stream nonce could not be drawn: " + nonce.error().message});
  }
  auto output = std::make_unique<DeliveryOutput>(ConstructionKey{}, std::move(epochs).value(),
                                                 std::move(spool).value(), nonce.value());
  auto sink = SpoolSink::create(SpoolSinkOptions{batcher_options(*config.delivery), nonce.value()},
                                *output->spool_, clock, ids, &output->signal_);
  if (!sink) {
    return Opened::failure(std::move(sink).error());
  }
  output->sink_ = std::move(sink).value();
  output->health_ =
      std::make_unique<DeliveryHealth>(*output->spool_, *output->sink_, clock, &output->board_);
  return Opened::success(std::move(output));
}

DeliveryOutput::DeliveryOutput(ConstructionKey /*key*/, std::unique_ptr<StreamEpochStore> epochs,
                               std::unique_ptr<spool::Spool> spool,
                               transport::RandomId stream_nonce)
    : epochs_(std::move(epochs)), spool_(std::move(spool)), stream_nonce_(stream_nonce) {
  TransportState initial;
  initial.degraded_reasons.emplace_back(kTransportNotStartedReason);
  board_.publish(std::move(initial));
}

Result<PipelineOptions> DeliveryOutput::pipeline_options(PipelineOptions base) const {
  auto epoch = epochs_->next_epoch(base.initial_stream_epoch);
  if (!epoch) {
    return Result<PipelineOptions>::failure(std::move(epoch).error());
  }
  base.initial_stream_epoch = epoch.value();
  base.reserve_stream_epoch = epochs_->reservation_hook();
  return Result<PipelineOptions>::success(std::move(base));
}

Result<void> DeliveryOutput::close() {
  signal_.close();
  return spool_->close();
}

}  // namespace agentforge::sensor::delivery
