import 'dart:convert';

import 'package:flutter/material.dart';

import '../../core/api/api_client.dart';
import '../../core/services/voice_call_service.dart';
import '../../core/services/voice_protocol.dart';
import '../../core/storage/local_storage.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_typography.dart';
import 'voice_dock.dart';

Offset _overlayOffset = Offset.zero;
bool _overlayMinimized = false;
bool _overlayPrefsLoaded = false;
bool _overlayLayoutLoaded = false;

/// Floating voice overlay: a draggable compact panel that lists everyone in
/// the active voice room and highlights who is speaking. Mirrors the web
/// voice overlay and the retired beta-shell PiP voice card. Renders only while
/// a voice call is active (unless the user disabled "only while connected").
class VoiceOverlay extends StatefulWidget {
  const VoiceOverlay({super.key});

  @visibleForTesting
  static void resetLayoutForTesting() {
    _overlayOffset = Offset.zero;
    _overlayMinimized = false;
    _overlayPrefsLoaded = false;
    _overlayLayoutLoaded = false;
  }

  @override
  State<VoiceOverlay> createState() => _VoiceOverlayState();
}

class _VoiceOverlayState extends State<VoiceOverlay> {
  static const String _overlayOffsetKey = 'moon_voice_overlay_offset';
  static const String _minKey = 'moon_voice_overlay_minimized';

  bool _enabled = true;
  bool _onlyWhenConnected = true;
  bool _showMicStatus = true;

  @override
  void initState() {
    super.initState();
    if (!_overlayLayoutLoaded) {
      _overlayLayoutLoaded = true;
      _loadLayout();
    }
    if (!_overlayPrefsLoaded) {
      _overlayPrefsLoaded = true;
      _loadPrefs();
    }
  }

  void _loadLayout() {
    try {
      final String? raw = LocalStorage.instance.getString(_overlayOffsetKey);
      if (raw != null && raw.isNotEmpty) {
        final dynamic parsed = jsonDecode(raw);
        if (parsed is Map && parsed['dx'] is num && parsed['dy'] is num) {
          _overlayOffset = Offset(
            (parsed['dx'] as num).toDouble(),
            (parsed['dy'] as num).toDouble(),
          );
        }
      }
      _overlayMinimized = LocalStorage.instance.getBool(_minKey) ?? _overlayMinimized;
    } catch (_) {}
  }

  void _saveLayout() {
    try {
      LocalStorage.instance.setString(
        _overlayOffsetKey,
        jsonEncode(<String, double>{'dx': _overlayOffset.dx, 'dy': _overlayOffset.dy}),
      );
      LocalStorage.instance.setBool(_minKey, _overlayMinimized);
    } catch (_) {}
  }

  Future<void> _loadPrefs() async {
    if (VoiceCallService.testMode) return;
    try {
      final dynamic res =
          await ApiClient.instance.get('/api/notifications/settings');
      final dynamic settings = res is Map ? res['settings'] : null;
      final dynamic vo = settings is Map ? settings['voiceOverlay'] : null;
      if (vo is Map && mounted) {
        setState(() {
          _enabled = vo['enabled'] != false;
          _onlyWhenConnected = vo['onlyWhenConnected'] != false;
          _showMicStatus = vo['showMicStatus'] != false;
        });
      }
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final VoiceDockController controller = VoiceDockController.instance;
    return ListenableBuilder(
      listenable: controller,
      builder: (BuildContext context, Widget? _) {
        if (!_enabled) return const SizedBox.shrink();
        final bool active = controller.isActive;
        if (!active && _onlyWhenConnected) {
          return const SizedBox.shrink();
        }
        final VoiceSnapshot snap = controller.snapshot;
        final List<VoiceParticipant> participants = snap.participants;
        final String selfName = VoiceCallService.instance.username ?? 'You';
        final bool dark = Theme.of(context).brightness == Brightness.dark;
        final Color surface =
            dark ? AppColors.darkSurface : AppColors.lightSurface;
        final Color border =
            dark ? AppColors.darkBorder : AppColors.lightBorder;
        final double maxWidth = MediaQuery.sizeOf(context).width - 24;
        final double width = (_overlayMinimized ? 210.0 : 250.0).clamp(180.0, 250.0);
        final double panelWidth = width > maxWidth ? maxWidth : width;
        return Positioned(
          right: 12,
          top: 72,
          child: Transform.translate(
            offset: _overlayOffset,
            child: Semantics(
              container: true,
              label: active
                  ? 'Voice overlay, ${controller.roomLabel}, ${participants.length + 1} connected'
                  : 'Voice overlay, not in voice',
              child: GestureDetector(
                onPanUpdate: (DragUpdateDetails details) {
                  setState(() => _overlayOffset += details.delta);
                },
                onPanEnd: (_) => _saveLayout(),
                child: Material(
                  color: Colors.transparent,
                  child: Container(
                    width: panelWidth,
                    decoration: BoxDecoration(
                      color: surface.withValues(alpha: 0.96),
                      border: Border.all(color: border),
                      borderRadius: BorderRadius.circular(14),
                      boxShadow: <BoxShadow>[
                        BoxShadow(
                          color: AppColors.onAccent.withValues(alpha: 0.2),
                          blurRadius: 12,
                          offset: Offset(0, 4),
                        ),
                      ],
                    ),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: <Widget>[
                        Padding(
                          padding: const EdgeInsets.fromLTRB(10, 6, 4, 6),
                          child: Row(
                            children: <Widget>[
                              Container(
                                width: 8,
                                height: 8,
                                decoration: BoxDecoration(
                                  color: active
                                      ? AppColors.jade
                                      : AppColors.textSecondaryDark,
                                  shape: BoxShape.circle,
                                ),
                              ),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  _overlayMinimized
                                      ? '${controller.roomLabel} \u00b7 ${participants.length + 1}'
                                      : '${controller.roomLabel} voice',
                                  style: AppTypography.label13SemiBold,
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                              IconButton(
                                icon: Icon(
                                  _overlayMinimized
                                      ? Icons.expand_more
                                      : Icons.expand_less,
                                  size: 18,
                                ),
                                tooltip: _overlayMinimized
                                    ? 'Expand voice overlay'
                                    : 'Minimize voice overlay',
                                constraints: const BoxConstraints(
                                  minWidth: 44,
                                  minHeight: 44,
                                ),
                                visualDensity: VisualDensity.compact,
                                onPressed: () {
                                  setState(() => _overlayMinimized = !_overlayMinimized);
                                  _saveLayout();
                                },
                              ),
                            ],
                          ),
                        ),
                        if (!_overlayMinimized) ...<Widget>[
                          if (!active && !_onlyWhenConnected)
                            const Padding(
                              padding: EdgeInsets.fromLTRB(10, 0, 10, 8),
                              child: Text(
                                'Not in voice.',
                                style: AppTypography.caption12Muted,
                              ),
                            )
                          else
                            Padding(
                              padding:
                                  const EdgeInsets.symmetric(horizontal: 8),
                              child: Column(
                                children: <Widget>[
                                  _OverlayPerson(
                                    name: selfName,
                                    speaking:
                                        snap.localSpeaking && !snap.muted,
                                    muted: snap.muted,
                                    deafened: snap.deafened,
                                    showMicStatus: _showMicStatus,
                                    isSelf: true,
                                  ),
                                  for (final VoiceParticipant p
                                      in participants)
                                    _OverlayPerson(
                                      name: p.username,
                                      speaking: p.speaking && !p.deafened,
                                      muted: p.muted,
                                      deafened: p.deafened,
                                      showMicStatus: _showMicStatus,
                                    ),
                                ],
                              ),
                            ),
                          if (active)
                            Padding(
                              padding: const EdgeInsets.fromLTRB(8, 4, 8, 8),
                              child: Wrap(
                                spacing: 6,
                                runSpacing: 6,
                                children: <Widget>[
                                  _OverlayButton(
                                    label:
                                        controller.isMuted ? 'Unmute' : 'Mute',
                                    onPressed: controller.toggleMute,
                                  ),
                                  _OverlayButton(
                                    label: controller.isDeafened
                                        ? 'Undeafen'
                                        : 'Deafen',
                                    onPressed: controller.toggleDeafen,
                                  ),
                                  _OverlayButton(
                                    label: 'Leave',
                                    color: AppColors.crimson,
                                    onPressed: controller.leave,
                                  ),
                                ],
                              ),
                            ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

class _OverlayPerson extends StatelessWidget {
  const _OverlayPerson({
    required this.name,
    required this.speaking,
    required this.muted,
    required this.deafened,
    required this.showMicStatus,
    this.isSelf = false,
  });

  final String name;
  final bool speaking;
  final bool muted;
  final bool deafened;
  final bool showMicStatus;
  final bool isSelf;

  @override
  Widget build(BuildContext context) {
    final String initial =
        name.trim().isEmpty ? '?' : name.trim().characters.first.toUpperCase();
    final String status = deafened
        ? 'deafened'
        : muted
            ? 'muted'
            : speaking
                ? 'speaking'
                : 'listening';
    return Semantics(
      container: true,
      label: '${isSelf ? '$name, you' : name}, $status',
      child: ExcludeSemantics(
        child: Container(
          margin: const EdgeInsets.only(bottom: 4),
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 5),
          decoration: BoxDecoration(
            color: speaking
                ? AppColors.jade.withValues(alpha: 0.18)
                : Colors.transparent,
            borderRadius: BorderRadius.circular(8),
            border: speaking
                ? Border.all(color: AppColors.jade.withValues(alpha: 0.6))
                : null,
          ),
          child: Row(
            children: <Widget>[
              CircleAvatar(
                radius: 11,
                backgroundColor: AppColors.goldGlow,
                child: Text(
                  initial,
                  style: const TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w700,
                    color: AppColors.gold,
                  ),
                ),
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  isSelf ? '$name (you)' : name,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: speaking ? FontWeight.w700 : FontWeight.w500,
                    color: speaking ? AppColors.jade : null,
                  ),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (showMicStatus && deafened)
                const Text('Deaf',
                    style: TextStyle(
                        fontSize: 10, color: AppColors.textSecondaryDark))
              else if (showMicStatus && muted)
                const Text('Muted',
                    style: TextStyle(
                        fontSize: 10, color: AppColors.textSecondaryDark)),
              if (speaking)
                Container(
                  width: 7,
                  height: 7,
                  margin: const EdgeInsets.only(left: 6),
                  decoration: const BoxDecoration(
                    color: AppColors.jade,
                    shape: BoxShape.circle,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _OverlayButton extends StatelessWidget {
  const _OverlayButton(
      {required this.label, required this.onPressed, this.color});

  final String label;
  final VoidCallback onPressed;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 44,
      child: OutlinedButton(
        onPressed: onPressed,
        style: OutlinedButton.styleFrom(
          padding: const EdgeInsets.symmetric(horizontal: 10),
          minimumSize: const Size(44, 44),
          tapTargetSize: MaterialTapTargetSize.padded,
          foregroundColor: color,
        ),
        child: Text(label, style: const TextStyle(fontSize: 12)),
      ),
    );
  }
}
