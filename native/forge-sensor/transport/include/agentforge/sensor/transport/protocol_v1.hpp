#pragma once

// forwarding header, S1; remove when the sensor includes agentforge/transport directly (register
// DC-SEN-058, recorded in coordination records not yet published)
//
// The transport codec lives in native/event-processing, namespace agentforge::transport. This
// header makes each of its names a member of agentforge::sensor::transport, so code that uses them
// there stays as it is. It is the only place that does so: frame.hpp and protocol_error.hpp
// include it.
//
// One using-declaration per name, never a using-directive. agentforge::sensor has its own
// LossMarker, LossStage and kLossStageNames (lifecycle.hpp), and connection.hpp declares a
// to_string here. A using-directive would bind unqualified uses to the sensor's types and hide the
// codec's to_string.

#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/transport/frame.hpp"
#include "agentforge/transport/protocol_error.hpp"
#include "agentforge/transport/protocol_v1.hpp"

namespace agentforge::sensor::transport {

using agentforge::transport::AckReason;
using agentforge::transport::AckStatus;
using agentforge::transport::AckV1;
using agentforge::transport::BatchEvent;
using agentforge::transport::BatchV1;
using agentforge::transport::check_batch_against_session;
using agentforge::transport::decode_frame;
using agentforge::transport::decode_hello;
using agentforge::transport::encode_frame;
using agentforge::transport::encode_message;
using agentforge::transport::encode_payload;
using agentforge::transport::ErrorV1;
using agentforge::transport::Frame;
using agentforge::transport::FrameReader;
using agentforge::transport::HeartbeatV1;
using agentforge::transport::HelloAckV1;
using agentforge::transport::HelloV1;
using agentforge::transport::is_retryable;
using agentforge::transport::kAckReasonNames;
using agentforge::transport::kAckStatusNames;
using agentforge::transport::kDefaultMaxBatchBytes;
using agentforge::transport::kDefaultMaxBatchEvents;
using agentforge::transport::kFrameHeaderBytes;
using agentforge::transport::kFrameLengthFieldBytes;
using agentforge::transport::kLossStageNames;
using agentforge::transport::kMaxBatchEventsCeiling;
using agentforge::transport::kMaxErrorDetailBytes;
using agentforge::transport::kMaxFrameLength;
using agentforge::transport::kMaxHeartbeatIntervalMs;
using agentforge::transport::kMaxLossMarkersPerBatch;
using agentforge::transport::kMinBatchBytes;
using agentforge::transport::kMinFrameLengthLimit;
using agentforge::transport::kMinHeartbeatIntervalMs;
using agentforge::transport::kProtocolErrorCodeNames;
using agentforge::transport::kProtocolMajor;
using agentforge::transport::kProtocolMinor;
using agentforge::transport::LossMarker;
using agentforge::transport::LossStage;
using agentforge::transport::message_type_from_byte;
using agentforge::transport::message_type_of;
using agentforge::transport::MessageType;
using agentforge::transport::MessageV1;
using agentforge::transport::negotiate;
using agentforge::transport::parse_protocol_error_code;
using agentforge::transport::peek_batch_id;
using agentforge::transport::ProtocolError;
using agentforge::transport::ProtocolErrorCode;
using agentforge::transport::ProtocolVersion;
using agentforge::transport::RandomId;
using agentforge::transport::ServerLimits;
using agentforge::transport::StreamIdentity;
using agentforge::transport::to_string;
using agentforge::transport::validate_batch;

}  // namespace agentforge::sensor::transport
