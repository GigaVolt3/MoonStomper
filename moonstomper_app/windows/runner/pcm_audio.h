#pragma once

#include <flutter/binary_messenger.h>
#include <flutter/event_channel.h>
#include <flutter/method_channel.h>

#include <atomic>
#include <cstdint>
#include <deque>
#include <memory>
#include <mutex>
#include <thread>
#include <vector>



class PcmAudioHandler : public flutter::StreamHandler<flutter::EncodableValue> {
 public:
  PcmAudioHandler();
  ~PcmAudioHandler() override;

  static void Register(flutter::BinaryMessenger* messenger);

  std::unique_ptr<flutter::StreamHandlerError<flutter::EncodableValue>>
  OnListenInternal(const flutter::EncodableValue* arguments,
                   std::unique_ptr<flutter::EventSink<flutter::EncodableValue>>&& events) override;
  std::unique_ptr<flutter::StreamHandlerError<flutter::EncodableValue>>
  OnCancelInternal(const flutter::EncodableValue* arguments) override;

 private:
  void CaptureLoop();
  void HandlePlay(const flutter::MethodCall<flutter::EncodableValue>& call,
                  std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result);
  void HandleRead(
      std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result);

  std::unique_ptr<flutter::EventSink<flutter::EncodableValue>> events_;
  std::atomic<bool> capturing_{false};
  std::thread capture_thread_;
  void* wave_in_ = nullptr;
  void* wave_out_ = nullptr;



  std::mutex pcm_mutex_;
  std::deque<std::vector<uint8_t>> pcm_queue_;
};




class VoiceAudioHandler : public flutter::StreamHandler<flutter::EncodableValue> {
 public:
  VoiceAudioHandler() = default;
  ~VoiceAudioHandler() override;

  static void Register(flutter::BinaryMessenger* messenger);

  std::unique_ptr<flutter::StreamHandlerError<flutter::EncodableValue>>
  OnListenInternal(const flutter::EncodableValue* arguments,
                   std::unique_ptr<flutter::EventSink<flutter::EncodableValue>>&& events) override;
  std::unique_ptr<flutter::StreamHandlerError<flutter::EncodableValue>>
  OnCancelInternal(const flutter::EncodableValue* arguments) override;

  void HandleVolume(const flutter::MethodCall<flutter::EncodableValue>& call,
                    std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result);

 private:
  void LevelLoop();

  std::unique_ptr<flutter::EventSink<flutter::EncodableValue>> events_;
  std::atomic<bool> capturing_{false};
  std::thread level_thread_;
};
