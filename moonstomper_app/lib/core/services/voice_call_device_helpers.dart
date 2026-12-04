import 'package:flutter_webrtc/flutter_webrtc.dart';


const List<String> voiceVirtualInputTokens = <String>[
  'virtual',
  'vb-audio',
  'voicemeeter',
  'cable',
  'stereo mix',
  'steam streaming',
  'nvidia broadcast',
  'obs',
  'share',
  'loopback',
  'droidcam',
  'manycam',
];

String? pickHardwareInput(List<MediaDeviceInfo> inputs) {
  if (inputs.isEmpty) return null;
  final List<MediaDeviceInfo> hardware = inputs.where((MediaDeviceInfo d) {
    final String label = d.label.toLowerCase();
    if (label.isEmpty) return false;
    return !voiceVirtualInputTokens.any(label.contains);
  }).toList(growable: false);
  final List<MediaDeviceInfo> pool =
      hardware.isNotEmpty ? hardware : inputs;
  for (final MediaDeviceInfo d in pool) {
    final String label = d.label.toLowerCase();
    if (label.contains('mic') ||
        label.contains('headset') ||
        label.contains('usb')) {
      return d.deviceId;
    }
  }
  return pool.first.deviceId;
}
