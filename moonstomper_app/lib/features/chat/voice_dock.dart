import 'package:flutter/material.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import '../../core/services/voice_call_service.dart';
import '../../core/services/voice_protocol.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_overlay.dart';

/// C6: voice state for the persistent dock. The WebRTC session itself stays
/// in the existing [VoiceCallService]; this controller only remembers which
/// room the user joined so the dock can name it after navigation.
class VoiceDockController extends ChangeNotifier {
  VoiceDockController._() {
    VoiceCallService.instance.revision.addListener(_onVoiceChanged);
  }

  static final VoiceDockController instance = VoiceDockController._();

  String _roomLabel = '';

  VoiceCallService get _voice => VoiceCallService.instance;

  bool get isActive => _voice.isConnected;
  String get roomLabel {
    if (_roomLabel.isNotEmpty) return _roomLabel;
    final String? channelId = _voice.channelId;
    if (channelId != null && channelId.isNotEmpty) return 'Voice room';
    return 'Voice room';
  }

  VoiceSnapshot get snapshot => _voice.snapshot;
  bool get isMuted => _voice.isMuted;
  bool get isDeafened => _voice.isDeafened;

  void setRoomLabel(String label) {
    final String next = label.trim();
    if (next == _roomLabel) return;
    _roomLabel = next;
    notifyListeners();
  }

  Future<void> leave() async {
    await _voice.leave();
    _roomLabel = '';
    notifyListeners();
  }

  Future<void> toggleMute() async {
    await _voice.setMuted(!_voice.isMuted);
    notifyListeners();
  }

  Future<void> toggleDeafen() async {
    await _voice.setDeafened(!_voice.isDeafened);
    notifyListeners();
  }

  Future<bool> selectOutput(String deviceId) async {
    final bool ok = await _voice.switchAudioOutput(deviceId);
    notifyListeners();
    return ok;
  }

  Future<void> selectInput(String deviceId) async {
    await _voice.switchAudioInput(deviceId);
    notifyListeners();
  }

  void _onVoiceChanged() {
    if (!_voice.isConnected) _roomLabel = '';
    notifyListeners();
  }
}

/// Persistent mini bar above the bottom navigation (phones) or at the foot of
/// the main pane (rail/sidebar). Expand opens one sheet with participants,
/// mute/deafen, device select and a named leave action.
class VoiceDock extends StatelessWidget {
  const VoiceDock({super.key});

  @override
  Widget build(BuildContext context) {
    final VoiceDockController controller = VoiceDockController.instance;
    return ListenableBuilder(
      listenable: controller,
      builder: (BuildContext context, Widget? _) {
        if (!controller.isActive) return const SizedBox.shrink();
        final VoiceSnapshot snap = controller.snapshot;
        final int count = snap.participants.length;
        final String status = controller.isDeafened
            ? 'Deafened - $count in room'
            : controller.isMuted
                ? 'Muted - $count in room'
                : 'Connected - $count in room';
        final Color border = Theme.of(context).brightness == Brightness.dark
            ? AppColors.darkBorder
            : AppColors.lightBorder;
        final Color surface = Theme.of(context).brightness == Brightness.dark
            ? AppColors.darkSurface
            : AppColors.lightSurface;
        return Material(
          color: surface,
          child: Container(
            decoration: BoxDecoration(
              border: Border(top: BorderSide(color: border, width: 1)),
            ),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            child: Row(
              children: <Widget>[
                Container(
                  width: 8,
                  height: 8,
                  decoration: const BoxDecoration(
                    color: AppColors.jade,
                    shape: BoxShape.circle,
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: <Widget>[
                      Text(
                        '${controller.roomLabel} voice',
                        style: AppTypography.label13SemiBold,
                        overflow: TextOverflow.ellipsis,
                      ),
                      Text(
                        status,
                        style: AppTypography.caption12Muted,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                ),
                _DockIconButton(
                  icon: controller.isMuted ? Icons.mic_off : Icons.mic,
                  tooltip: controller.isMuted ? 'Unmute' : 'Mute',
                  onPressed: controller.toggleMute,
                ),
                _DockIconButton(
                  icon:
                      controller.isDeafened ? Icons.headset_off : Icons.headset,
                  tooltip: controller.isDeafened ? 'Undeafen' : 'Deafen',
                  onPressed: controller.toggleDeafen,
                ),
                _DockIconButton(
                  icon: Icons.groups,
                  tooltip: 'Open ${controller.roomLabel} voice room',
                  onPressed: () => _openRoom(context, controller),
                ),
                _DockIconButton(
                  icon: Icons.call_end,
                  tooltip: 'Leave ${controller.roomLabel} voice',
                  color: AppColors.crimson,
                  onPressed: controller.leave,
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Future<void> _openRoom(
      BuildContext context, VoiceDockController controller) async {
    await showAppSheet<void>(
      context,
      title: '${controller.roomLabel} voice',
      child: const _VoiceRoomSheet(),
    );
  }
}

class _DockIconButton extends StatelessWidget {
  final IconData icon;
  final String tooltip;
  final VoidCallback onPressed;
  final Color? color;

  const _DockIconButton({
    required this.icon,
    required this.tooltip,
    required this.onPressed,
    this.color,
  });

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 44,
      height: 44,
      child: IconButton(
        icon: Icon(icon, size: 20, color: color),
        tooltip: tooltip,
        onPressed: onPressed,
      ),
    );
  }
}

class _VoiceRoomSheet extends StatelessWidget {
  const _VoiceRoomSheet();

  @override
  Widget build(BuildContext context) {
    final VoiceDockController controller = VoiceDockController.instance;
    return ListenableBuilder(
      listenable: controller,
      builder: (BuildContext context, Widget? _) {
        final VoiceSnapshot snap = controller.snapshot;
        final String selfName = VoiceCallService.instance.username ?? 'You';
        return SingleChildScrollView(
          padding: AppSpacing.all16,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              Text(
                '${snap.participants.length} ${snap.participants.length == 1 ? 'person' : 'people'} - ${snap.quality.isEmpty ? 'connected' : snap.quality}',
                style: AppTypography.caption12Muted,
              ),
              const SizedBox(height: 12),
              Text('Participants', style: AppTypography.heading15Bold),
              const SizedBox(height: 4),
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: CircleAvatar(
                  backgroundColor: AppColors.goldGlow,
                  child: Text(
                    selfName.characters.first.toUpperCase(),
                    style: const TextStyle(color: AppColors.gold),
                  ),
                ),
                title: Text('$selfName (you)'),
                subtitle: Text(
                  controller.isDeafened
                      ? 'Deafened'
                      : controller.isMuted
                          ? 'Muted'
                          : 'Live',
                ),
                trailing: _VoiceBadge(label: 'You', color: AppColors.gold),
              ),
              for (final VoiceParticipant participant in snap.participants)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: CircleAvatar(
                    backgroundColor: AppColors.darkCardHover,
                    child: Text(
                      participant.username.isEmpty
                          ? '?'
                          : participant.username.characters.first.toUpperCase(),
                      style: const TextStyle(color: AppColors.gold),
                    ),
                  ),
                  title: Text(participant.username),
                  subtitle:
                      Text(participant.speaking ? 'Speaking now' : 'Listening'),
                  trailing: participant.speaking
                      ? _VoiceBadge(label: 'Speaking', color: AppColors.jade)
                      : null,
                ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  AppButton(
                    label: controller.isMuted ? 'Unmute' : 'Mute',
                    variant: AppButtonVariant.secondary,
                    onPressed: controller.toggleMute,
                  ),
                  AppButton(
                    label: controller.isDeafened ? 'Undeafen' : 'Deafen',
                    variant: AppButtonVariant.secondary,
                    onPressed: controller.toggleDeafen,
                  ),
                ],
              ),
              const SizedBox(height: 16),
              Text('Microphone', style: AppTypography.heading15Bold),
              const SizedBox(height: 4),
              if (snap.inputDevices.isEmpty)
                Text(
                  'No microphone reported yet. Allow microphone access and reopen this sheet.',
                  style: AppTypography.caption12Muted,
                )
              else
                Column(
                  children: <Widget>[
                    for (final MediaDeviceInfo device in snap.inputDevices)
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        dense: true,
                        leading: Icon(
                          VoiceCallService.instance.settings.inputDeviceId ==
                                  device.deviceId
                              ? Icons.radio_button_checked
                              : Icons.radio_button_off,
                          size: 20,
                          color: VoiceCallService
                                      .instance.settings.inputDeviceId ==
                                  device.deviceId
                              ? AppColors.gold
                              : AppColors.textSecondaryDark,
                        ),
                        title: Text(device.label.isEmpty
                            ? 'System default'
                            : device.label),
                        onTap: () => controller.selectInput(device.deviceId),
                      ),
                  ],
                ),
              const SizedBox(height: 16),
              Text('Output device', style: AppTypography.heading15Bold),
              const SizedBox(height: 4),
              if (snap.outputDevices.isEmpty)
                Text(
                  'No output devices reported yet. Connect headphones and reopen this sheet.',
                  style: AppTypography.caption12Muted,
                )
              else
                Column(
                  children: <Widget>[
                    for (final MediaDeviceInfo device in snap.outputDevices)
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        dense: true,
                        leading: Icon(
                          VoiceCallService.instance.settings.outputDeviceId ==
                                  device.deviceId
                              ? Icons.radio_button_checked
                              : Icons.radio_button_off,
                          size: 20,
                          color: VoiceCallService
                                      .instance.settings.outputDeviceId ==
                                  device.deviceId
                              ? AppColors.gold
                              : AppColors.textSecondaryDark,
                        ),
                        title: Text(device.label.isEmpty
                            ? 'System default'
                            : device.label),
                        onTap: () => controller.selectOutput(device.deviceId),
                      ),
                  ],
                ),
              const SizedBox(height: 12),
              const Divider(height: 1),
              const SizedBox(height: 12),
              Text(
                'Leaving voice removes you from ${controller.roomLabel} and your stage spot.',
                style: AppTypography.caption12Muted,
              ),
              const SizedBox(height: 12),
              AppButton(
                label: 'Leave voice',
                variant: AppButtonVariant.danger,
                onPressed: () {
                  controller.leave();
                  Navigator.of(context).maybePop();
                },
              ),
              const SizedBox(height: 8),
              AppButton(
                label: 'Close',
                variant: AppButtonVariant.ghost,
                onPressed: () => Navigator.of(context).maybePop(),
              ),
            ],
          ),
        );
      },
    );
  }
}

/// Small read-only chip used inside the room sheet; AppBadge cannot render
/// arbitrary colours, so this keeps the sheet on the shared colour tokens.
class _VoiceBadge extends StatelessWidget {
  final String label;
  final Color color;

  const _VoiceBadge({required this.label, required this.color});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: AppSpacing.h8v4,
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.15),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: color.withValues(alpha: 0.4)),
      ),
      child: Text(
        label,
        style:
            TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: color),
      ),
    );
  }
}
