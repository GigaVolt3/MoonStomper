#include "pcm_audio.h"

#include <windows.h>
#include <combaseapi.h>
#include <mmdeviceapi.h>
#include <mmsystem.h>

#include <flutter/encodable_value.h>
#include <flutter/event_channel.h>
#include <flutter/method_channel.h>
#include <flutter/standard_method_codec.h>

#include <algorithm>
#include <cmath>
#include <string>
#include <vector>

namespace {

constexpr DWORD kSampleRate = 48000;
constexpr WORD kChannels = 1;
constexpr WORD kBits = 16;
constexpr DWORD kFrameBytes = 1920;
constexpr int kBufferCount = 4;

std::string Utf8FromWide(const wchar_t* value) {
  if (value == nullptr || *value == L'\0') return {};
  const int size =
      WideCharToMultiByte(CP_UTF8, 0, value, -1, nullptr, 0, nullptr, nullptr);
  if (size <= 1) return {};
  std::vector<char> buffer(static_cast<size_t>(size));
  WideCharToMultiByte(CP_UTF8, 0, value, -1, buffer.data(), size, nullptr,
                      nullptr);
  return std::string(buffer.data());
}





std::string DefaultCaptureDeviceId() {
  const HRESULT init = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
  const bool uninit = SUCCEEDED(init);
  if (FAILED(init) && init != RPC_E_CHANGED_MODE) return {};

  std::string result;
  IMMDeviceEnumerator* enumerator = nullptr;
  HRESULT hr = CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr,
                                CLSCTX_ALL, IID_PPV_ARGS(&enumerator));
  if (SUCCEEDED(hr) && enumerator != nullptr) {
    IMMDevice* device = nullptr;
    hr = enumerator->GetDefaultAudioEndpoint(eCapture, eCommunications,
                                             &device);
    if (SUCCEEDED(hr) && device != nullptr) {
      LPWSTR id = nullptr;
      if (SUCCEEDED(device->GetId(&id)) && id != nullptr) {
        result = Utf8FromWide(id);
        CoTaskMemFree(id);
      }
      device->Release();
    }
    enumerator->Release();
  }

  if (uninit) CoUninitialize();
  return result;
}

WAVEFORMATEX Format() {
  WAVEFORMATEX format{};
  format.wFormatTag = WAVE_FORMAT_PCM;
  format.nChannels = kChannels;
  format.nSamplesPerSec = kSampleRate;
  format.wBitsPerSample = kBits;
  format.nBlockAlign = kChannels * kBits / 8;
  format.nAvgBytesPerSec = kSampleRate * format.nBlockAlign;
  format.cbSize = 0;
  return format;
}

}

PcmAudioHandler::PcmAudioHandler() = default;

PcmAudioHandler::~PcmAudioHandler() {
  capturing_ = false;
  if (capture_thread_.joinable()) capture_thread_.join();
}

void PcmAudioHandler::Register(flutter::BinaryMessenger* messenger) {



  static std::unique_ptr<PcmAudioHandler> method_handler =
      std::make_unique<PcmAudioHandler>();
  auto* method_raw = method_handler.get();
  auto* events_raw = new PcmAudioHandler();

  auto method = std::make_unique<flutter::MethodChannel<flutter::EncodableValue>>(
      messenger, "com.moonstomper.chat/pcm_out",
      &flutter::StandardMethodCodec::GetInstance());
  method->SetMethodCallHandler(
      [method_raw](const flutter::MethodCall<flutter::EncodableValue>& call,
            std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result) {
        if (call.method_name() == "read") {
          method_raw->HandleRead(std::move(result));
        } else {
          method_raw->HandlePlay(call, std::move(result));
        }
      });

  auto events = std::make_unique<flutter::EventChannel<flutter::EncodableValue>>(
      messenger, "com.moonstomper.chat/pcm_in",
      &flutter::StandardMethodCodec::GetInstance());
  events->SetStreamHandler(std::unique_ptr<flutter::StreamHandler<flutter::EncodableValue>>(events_raw));
}

std::unique_ptr<flutter::StreamHandlerError<flutter::EncodableValue>>
PcmAudioHandler::OnListenInternal(
    const flutter::EncodableValue*,
    std::unique_ptr<flutter::EventSink<flutter::EncodableValue>>&& sink) {
  events_ = std::move(sink);
  if (!capturing_) {
    capturing_ = true;
    capture_thread_ = std::thread(&PcmAudioHandler::CaptureLoop, this);
  }
  return nullptr;
}

std::unique_ptr<flutter::StreamHandlerError<flutter::EncodableValue>>
PcmAudioHandler::OnCancelInternal(const flutter::EncodableValue*) {
  capturing_ = false;
  if (capture_thread_.joinable()) capture_thread_.join();
  events_.reset();
  return nullptr;
}

void PcmAudioHandler::CaptureLoop() {
  if (waveInGetNumDevs() == 0) return;
  HWAVEIN handle = nullptr;
  HANDLE event = CreateEvent(nullptr, FALSE, FALSE, nullptr);
  const WAVEFORMATEX format = Format();
  if (waveInOpen(&handle, WAVE_MAPPER, &format, reinterpret_cast<DWORD_PTR>(event),
                 0, CALLBACK_EVENT) != MMSYSERR_NOERROR) {
    CloseHandle(event);
    return;
  }

  std::vector<std::vector<uint8_t>> storage(kBufferCount,
                                             std::vector<uint8_t>(kFrameBytes));
  std::vector<WAVEHDR> headers(kBufferCount);
  for (int i = 0; i < kBufferCount; ++i) {
    headers[i].lpData = reinterpret_cast<LPSTR>(storage[i].data());
    headers[i].dwBufferLength = kFrameBytes;
    headers[i].dwFlags = 0;
    waveInPrepareHeader(handle, &headers[i], sizeof(WAVEHDR));
    waveInAddBuffer(handle, &headers[i], sizeof(WAVEHDR));
  }
  waveInStart(handle);

  while (capturing_) {
    WaitForSingleObject(event, 500);
    for (int i = 0; i < kBufferCount; ++i) {
      if (!(headers[i].dwFlags & WHDR_DONE)) continue;
      {
        std::vector<uint8_t> copy(storage[i].begin(),
                                  storage[i].begin() + headers[i].dwBytesRecorded);
        std::lock_guard<std::mutex> lock(pcm_mutex_);
        pcm_queue_.push_back(std::move(copy));
        if (pcm_queue_.size() > 32) pcm_queue_.pop_front();
      }
      waveInUnprepareHeader(handle, &headers[i], sizeof(WAVEHDR));
      headers[i].dwBufferLength = kFrameBytes;
      headers[i].dwFlags = 0;
      waveInPrepareHeader(handle, &headers[i], sizeof(WAVEHDR));
      waveInAddBuffer(handle, &headers[i], sizeof(WAVEHDR));
    }
  }

  waveInStop(handle);
  waveInReset(handle);
  for (int i = 0; i < kBufferCount; ++i) {
    waveInUnprepareHeader(handle, &headers[i], sizeof(WAVEHDR));
  }
  waveInClose(handle);
  CloseHandle(event);
}

void PcmAudioHandler::HandleRead(
    std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result) {
  std::vector<uint8_t> chunk;
  {
    std::lock_guard<std::mutex> lock(pcm_mutex_);
    if (!pcm_queue_.empty()) {
      chunk = std::move(pcm_queue_.front());
      pcm_queue_.pop_front();
    }
  }
  result->Success(flutter::EncodableValue(chunk));
}

void PcmAudioHandler::HandlePlay(
    const flutter::MethodCall<flutter::EncodableValue>& call,
    std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result) {
  if (call.method_name() != "play") {
    result->NotImplemented();
    return;
  }
  const auto* bytes = std::get_if<std::vector<uint8_t>>(call.arguments());
  if (bytes == nullptr || bytes->empty()) {
    result->Error("NO_PCM", "No PCM payload");
    return;
  }

  if (wave_out_ == nullptr) {
    HWAVEOUT out = nullptr;
    const WAVEFORMATEX format = Format();
    if (waveOutOpen(&out, WAVE_MAPPER, &format, 0, 0, CALLBACK_NULL) !=
        MMSYSERR_NOERROR) {
      result->Error("PLAY_FAILED", "Could not open audio output");
      return;
    }
    wave_out_ = out;
  }

  auto* buffer = new std::vector<uint8_t>(*bytes);
  auto* header = new WAVEHDR{};
  header->lpData = reinterpret_cast<LPSTR>(buffer->data());
  header->dwBufferLength = static_cast<DWORD>(buffer->size());
  if (waveOutPrepareHeader(reinterpret_cast<HWAVEOUT>(wave_out_), header,
                           sizeof(WAVEHDR)) == MMSYSERR_NOERROR) {
    if (waveOutWrite(reinterpret_cast<HWAVEOUT>(wave_out_), header,
                     sizeof(WAVEHDR)) == MMSYSERR_NOERROR) {
      result->Success(true);
      return;
    }
    waveOutUnprepareHeader(reinterpret_cast<HWAVEOUT>(wave_out_), header,
                           sizeof(WAVEHDR));
  }
  delete header;
  delete buffer;
  result->Error("PLAY_FAILED", "Could not play PCM");
}



VoiceAudioHandler::~VoiceAudioHandler() {
  capturing_ = false;
  if (level_thread_.joinable()) level_thread_.join();
}

void VoiceAudioHandler::Register(flutter::BinaryMessenger* messenger) {


  static std::unique_ptr<VoiceAudioHandler> method_handler =
      std::make_unique<VoiceAudioHandler>();
  auto* method_raw = method_handler.get();
  auto* events_raw = new VoiceAudioHandler();

  auto method = std::make_unique<flutter::MethodChannel<flutter::EncodableValue>>(
      messenger, "com.moonstomper.chat/vc_audio",
      &flutter::StandardMethodCodec::GetInstance());
  method->SetMethodCallHandler(
      [method_raw](const flutter::MethodCall<flutter::EncodableValue>& call,
            std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result) {
        if (call.method_name() == "getDefaultInput") {
          const std::string id = DefaultCaptureDeviceId();
          if (id.empty()) {
            result->Success(flutter::EncodableValue());
          } else {
            result->Success(flutter::EncodableValue(id));
          }
          return;
        }
        method_raw->HandleVolume(call, std::move(result));
      });

  auto events = std::make_unique<flutter::EventChannel<flutter::EncodableValue>>(
      messenger, "com.moonstomper.chat/vc_level",
      &flutter::StandardMethodCodec::GetInstance());
  events->SetStreamHandler(std::unique_ptr<flutter::StreamHandler<flutter::EncodableValue>>(events_raw));
}

std::unique_ptr<flutter::StreamHandlerError<flutter::EncodableValue>>
VoiceAudioHandler::OnListenInternal(
    const flutter::EncodableValue*,
    std::unique_ptr<flutter::EventSink<flutter::EncodableValue>>&& sink) {
  events_ = std::move(sink);
  if (!capturing_) {
    capturing_ = true;
    level_thread_ = std::thread(&VoiceAudioHandler::LevelLoop, this);
  }
  return nullptr;
}

std::unique_ptr<flutter::StreamHandlerError<flutter::EncodableValue>>
VoiceAudioHandler::OnCancelInternal(const flutter::EncodableValue*) {
  capturing_ = false;
  if (level_thread_.joinable()) level_thread_.join();
  events_.reset();
  return nullptr;
}

void VoiceAudioHandler::LevelLoop() {
  if (waveInGetNumDevs() == 0) return;
  HWAVEIN handle = nullptr;
  HANDLE event = CreateEvent(nullptr, FALSE, FALSE, nullptr);
  const WAVEFORMATEX format = Format();
  if (waveInOpen(&handle, WAVE_MAPPER, &format, reinterpret_cast<DWORD_PTR>(event),
                 0, CALLBACK_EVENT) != MMSYSERR_NOERROR) {
    CloseHandle(event);
    return;
  }

  std::vector<std::vector<uint8_t>> storage(kBufferCount,
                                            std::vector<uint8_t>(kFrameBytes));
  std::vector<WAVEHDR> headers(kBufferCount);
  for (int i = 0; i < kBufferCount; ++i) {
    headers[i].lpData = reinterpret_cast<LPSTR>(storage[i].data());
    headers[i].dwBufferLength = kFrameBytes;
    headers[i].dwFlags = 0;
    waveInPrepareHeader(handle, &headers[i], sizeof(WAVEHDR));
    waveInAddBuffer(handle, &headers[i], sizeof(WAVEHDR));
  }
  waveInStart(handle);

  int frames = 0;
  double acc = 0.0;
  while (capturing_) {
    WaitForSingleObject(event, 500);
    for (int i = 0; i < kBufferCount; ++i) {
      if (!(headers[i].dwFlags & WHDR_DONE)) continue;
      const size_t count = std::min<size_t>(headers[i].dwBytesRecorded / 2,
                                            kFrameBytes / 2);
      const auto* samples = reinterpret_cast<const int16_t*>(storage[i].data());
      double sum = 0.0;
      for (size_t s = 0; s < count; ++s) {
        const double v = static_cast<double>(samples[s]) / 32768.0;
        sum += v * v;
      }
      if (count > 0) acc += std::sqrt(sum / count);
      if (++frames >= 5) {
        if (events_) events_->Success(flutter::EncodableValue(acc / frames));
        acc = 0.0;
        frames = 0;
      }
      waveInUnprepareHeader(handle, &headers[i], sizeof(WAVEHDR));
      headers[i].dwBufferLength = kFrameBytes;
      headers[i].dwFlags = 0;
      waveInPrepareHeader(handle, &headers[i], sizeof(WAVEHDR));
      waveInAddBuffer(handle, &headers[i], sizeof(WAVEHDR));
    }
  }

  waveInStop(handle);
  waveInReset(handle);
  for (int i = 0; i < kBufferCount; ++i) {
    waveInUnprepareHeader(handle, &headers[i], sizeof(WAVEHDR));
  }
  waveInClose(handle);
  CloseHandle(event);
}

void VoiceAudioHandler::HandleVolume(
    const flutter::MethodCall<flutter::EncodableValue>& call,
    std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result) {
  if (call.method_name() != "setOutputVolume") {
    result->NotImplemented();
    return;
  }
  const auto* value = std::get_if<double>(call.arguments());
  if (value == nullptr) {
    result->Error("NO_VOLUME", "Expected a double");
    return;
  }
  const double clamped = std::clamp(*value, 0.0, 1.0);
  const DWORD level = static_cast<DWORD>(clamped * 0xFFFF);






  if (waveOutGetNumDevs() == 0) {
    result->Success(false);
    return;
  }
  HWAVEOUT out = nullptr;
  const WAVEFORMATEX format = Format();
  if (waveOutOpen(&out, WAVE_MAPPER, &format, 0, 0, CALLBACK_NULL) !=
      MMSYSERR_NOERROR) {
    result->Error("VOLUME_FAILED", "Could not open audio output");
    return;
  }
  const MMRESULT rc = waveOutSetVolume(out, (level << 16) | level);
  waveOutClose(out);
  if (rc == MMSYSERR_NOERROR) {
    result->Success(true);
  } else {
    result->Error("VOLUME_FAILED", "waveOutSetVolume failed");
  }
}
