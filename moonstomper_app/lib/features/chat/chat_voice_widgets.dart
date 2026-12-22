import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import '../../core/services/voice_call_service.dart';
import '../../core/services/voice_protocol.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/guild_model.dart';
import '../../widgets/app_badge.dart';
import '../../core/theme/app_typography.dart';

/// Label for a device with no name. Short ids must not throw.
String voiceDeviceFallbackLabel(String prefix, String deviceId) {
  final String id = deviceId.trim();
  if (id.isEmpty) return prefix;
  final String short = id.length <= 6 ? id : id.substring(0, 6);
  return '$prefix $short';
}

class ChatVoiceStage extends StatelessWidget {
  const ChatVoiceStage({
    super.key,
    required this.voiceChan,
    required this.guild,
    required this.isConnected,
    required this.renderers,
    required this.roster,
    required this.selfName,
    required this.voiceParticipants,
    required this.micMuted,
    required this.deafened,
    required this.localSpeaking,
    required this.voiceQuality,
    required this.isBotActionLoading,
    required this.pttEnabled,
    required this.onJoinVoice,
    required this.onLeaveVoice,
    required this.onToggleMic,
    required this.onToggleDeafen,
    required this.onShowAudioSettings,
    required this.outputDevices,
    required this.selectedOutputDeviceId,
    required this.onSelectOutput,
    required this.onSummonBot,
    required this.onDisconnectBot,
    this.isConnecting = false,
    this.onBack,
  });

  final ChannelModel voiceChan;
  final GuildModel? guild;
  final bool isConnected;
  final Map<String, RTCVideoRenderer> renderers;
  final List<String> roster;
  final String selfName;
  final List<VoiceParticipant> voiceParticipants;
  final bool micMuted;
  final bool deafened;
  final bool localSpeaking;
  final String voiceQuality;
  final bool isBotActionLoading;
  final bool pttEnabled;
  final void Function(ChannelModel) onJoinVoice;
  final VoidCallback onLeaveVoice;
  final VoidCallback onToggleMic;
  final VoidCallback onToggleDeafen;
  final VoidCallback onShowAudioSettings;
  final void Function(ChannelModel) onSummonBot;
  final VoidCallback onDisconnectBot;
  final List<MediaDeviceInfo> outputDevices;
  final String? selectedOutputDeviceId;
  final void Function(String deviceId) onSelectOutput;
  final bool isConnecting;
  final VoidCallback? onBack;

  @override
  Widget build(BuildContext context) {
    final bool wide = MediaQuery.of(context).size.width >= 900;
    final String? botChanId = guild?.connectedVoiceChannelId;
    final bool isBotInThis = botChanId == voiceChan.id;
    final bool isBotInOther =
        botChanId != null && botChanId.isNotEmpty && botChanId != voiceChan.id;

    return Container(
      color: AppColors.surface,
      child: Column(
        children: [
          Offstage(
            child: SizedBox(
              width: 1,
              height: 1,
              child: Stack(
                children: renderers.entries
                    .map((e) => RTCVideoView(e.value))
                    .toList(growable: false),
              ),
            ),
          ),
          Container(
            height: 48,
            padding: AppSpacing.h20,
            decoration: BoxDecoration(
              color: AppColors.surface,
              border: Border(
                bottom: BorderSide(
                  color: Theme.of(context).brightness == Brightness.dark
                      ? AppColors.darkBorder
                      : AppColors.lightBorder,
                ),
              ),
            ),
            child: LayoutBuilder(
              builder: (BuildContext context, BoxConstraints constraints) {
                // SH6: navigation always stays visible, so the chat pane is
                // narrower than the window on desktop. Decide the compact
                // header from the space this row actually has.
                final bool rowWide = constraints.maxWidth >= 760;
                return Row(
              children: [
                if (onBack != null)
                  IconButton(
                    icon: Icon(Icons.arrow_back,
                        size: 20, color: AppColors.discordTextNormal),
                    tooltip: 'Back',
                    padding: EdgeInsets.zero,
                    constraints:
                        const BoxConstraints(minWidth: 36, minHeight: 36),
                    onPressed: onBack,
                  ),
                Icon(Icons.volume_up, size: 20, color: AppColors.jade),
                const SizedBox(width: 8),
                Flexible(
                  child: Text(
                    voiceChan.name,
                    style: AppTypography.heading15Bold,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                if (rowWide) ...[
                  const SizedBox(width: 12),
                  Container(height: 14, width: 1, color: AppColors.border),
                  const SizedBox(width: 12),
                  AppBadge(
                      label: 'P2P · $voiceQuality',
                      variant: AppBadgeVariant.jade),
                ],
                const SizedBox(width: 8),
                Expanded(
                  child: Align(
                    alignment: Alignment.centerRight,
                    child: SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          if (isConnected) ...[
                            IconButton(
                              icon: Icon(micMuted ? Icons.mic_off : Icons.mic,
                                  size: 18),
                              color:
                                  micMuted ? AppColors.crimson : AppColors.jade,
                              tooltip: micMuted ? 'Unmute Mic' : 'Mute Mic',
                              onPressed: onToggleMic,
                            ),
                            IconButton(
                              icon: Icon(
                                  deafened ? Icons.headset_off : Icons.headset,
                                  size: 18),
                              color: deafened
                                  ? AppColors.crimson
                                  : AppColors.text,
                              tooltip: deafened ? 'Undeafen' : 'Deafen',
                              onPressed: onToggleDeafen,
                            ),
                            if (outputDevices.isNotEmpty)
                              PopupMenuButton<String>(
                                tooltip: 'Audio output',
                                icon: Icon(_outputIcon(selectedOutputDeviceId),
                                    size: 18, color: AppColors.text),
                                onSelected: onSelectOutput,
                                itemBuilder: (BuildContext ctx) => outputDevices
                                    .map((MediaDeviceInfo d) =>
                                        PopupMenuItem<String>(
                                          value: d.deviceId,
                                          child: Row(
                                            children: [
                                              Icon(_outputIcon(d.deviceId),
                                                  size: 16,
                                                  color: AppColors
                                                      .textPrimaryDark),
                                              const SizedBox(width: 10),
                                              Flexible(
                                                child: Text(
                                                  _outputLabel(d),
                                                  overflow:
                                                      TextOverflow.ellipsis,
                                                  style: AppTypography.body13,
                                                ),
                                              ),
                                              if (d.deviceId ==
                                                  selectedOutputDeviceId)
                                                Padding(
                                                  padding:
                                                      EdgeInsets.only(left: 8),
                                                  child: Icon(Icons.check,
                                                      size: 16,
                                                      color: AppColors.jade),
                                                ),
                                            ],
                                          ),
                                        ))
                                    .toList(),
                              ),
                            IconButton(
                              icon: const Icon(Icons.tune, size: 18),
                              color: AppColors.discordTextMuted,
                              tooltip: 'Audio devices & voice processing',
                              onPressed: onShowAudioSettings,
                            ),
                            if (pttEnabled)
                              Listener(
                                onPointerDown: (_) => VoiceCallService.instance
                                    .setPushToTalk(true),
                                onPointerUp: (_) => VoiceCallService.instance
                                    .setPushToTalk(false),
                                onPointerCancel: (_) => VoiceCallService
                                    .instance
                                    .setPushToTalk(false),
                                child: Container(
                                  constraints:
                                      const BoxConstraints(minHeight: 40),
                                  padding: AppSpacing.h14v10,
                                  alignment: Alignment.center,
                                  decoration: BoxDecoration(
                                    color: localSpeaking
                                        ? AppColors.jade
                                        : AppColors.discordSidebar,
                                    borderRadius: BorderRadius.circular(8),
                                  ),
                                  child: const Text('PTT',
                                      style: TextStyle(
                                          fontSize: 12,
                                          fontWeight: FontWeight.bold)),
                                ),
                              ),
                            const SizedBox(width: 8),
                            ElevatedButton.icon(
                              style: ElevatedButton.styleFrom(
                                backgroundColor: AppColors.crimson,
                                foregroundColor: AppColors.onAccentLight,
                                padding: AppSpacing.h14v8,
                              ),
                              icon: const Icon(Icons.call_end, size: 16),
                              label: wide
                                  ? const Text('Disconnect VC',
                                      style: TextStyle(
                                          fontSize: 12,
                                          fontWeight: FontWeight.bold))
                                  : const SizedBox.shrink(),
                              onPressed: onLeaveVoice,
                            ),
                          ] else ...[
                            ElevatedButton.icon(
                              style: ElevatedButton.styleFrom(
                                backgroundColor: AppColors.jade,
                                foregroundColor: AppColors.onAccentLight,
                                padding: AppSpacing.h14v8,
                              ),
                              icon: isConnecting
                                  ? const SizedBox(
                                      width: 16,
                                      height: 16,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                        valueColor:
                                            AlwaysStoppedAnimation<Color>(
                                                AppColors.onAccentLight),
                                      ),
                                    )
                                  : const Icon(Icons.phone, size: 16),
                              label: isConnecting
                                  ? const Text('Joining…',
                                      style: TextStyle(
                                          fontSize: 12,
                                          fontWeight: FontWeight.bold))
                                  : wide
                                      ? const Text('Join Voice (P2P)',
                                          style: TextStyle(
                                              fontSize: 12,
                                              fontWeight: FontWeight.bold))
                                      : const Text('Join',
                                          style: TextStyle(
                                              fontSize: 12,
                                              fontWeight: FontWeight.bold)),
                              onPressed: isConnecting
                                  ? null
                                  : () => onJoinVoice(voiceChan),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ),
                ),
              ],
                );
              },
            ),
          ),
          Expanded(
            child: SingleChildScrollView(
              padding: EdgeInsets.all(wide ? 24 : 12),
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 820),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (wide) ...[
                        Container(
                          padding: const EdgeInsets.all(18),
                          decoration: BoxDecoration(
                            color: AppColors.surface,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(
                              color: isBotInThis
                                  ? AppColors.gold.withValues(alpha: 0.6)
                                  : AppColors.border,
                              width: isBotInThis ? 1.5 : 1,
                            ),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Container(
                                    padding: AppSpacing.all8,
                                    decoration: BoxDecoration(
                                      color: AppColors.goldGlow,
                                      borderRadius: BorderRadius.circular(8),
                                    ),
                                    child: Icon(Icons.smart_toy,
                                        color: AppColors.gold, size: 22),
                                  ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Wrap(
                                          crossAxisAlignment:
                                              WrapCrossAlignment.center,
                                          spacing: 8,
                                          runSpacing: 4,
                                          children: [
                                            const Text(
                                              'Discord Voice Bot Bridge',
                                              style:
                                                  AppTypography.heading15Bold,
                                            ),
                                            AppBadge(
                                              label: isBotInThis
                                                  ? 'Bridged here'
                                                  : (isBotInOther
                                                      ? 'In other VC'
                                                      : 'Standby'),
                                              variant: isBotInThis
                                                  ? AppBadgeVariant.gold
                                                  : (isBotInOther
                                                      ? AppBadgeVariant.crimson
                                                      : AppBadgeVariant.muted),
                                            ),
                                          ],
                                        ),
                                        const SizedBox(height: 3),
                                        Text(
                                          'Architecture constraint: Discord limits 1 bot connection per server. Users can VC in any channel over P2P mesh; only 1 channel can bridge the Discord bot simultaneously.',
                                          style: TextStyle(
                                              fontSize: 12,
                                              color:
                                                  AppColors.textSecondary,
                                              height: 1.3),
                                        ),
                                      ],
                                    ),
                                  ),
                                  const SizedBox(width: 12),
                                  if (isBotActionLoading) ...[
                                    const SizedBox(
                                      width: 24,
                                      height: 24,
                                      child: CircularProgressIndicator(
                                          strokeWidth: 2),
                                    ),
                                  ] else if (isBotInThis) ...[
                                    ElevatedButton.icon(
                                      style: ElevatedButton.styleFrom(
                                        backgroundColor:
                                            AppColors.cardHover,
                                        foregroundColor: AppColors.crimson,
                                        side: BorderSide(
                                            color: AppColors.crimson, width: 1),
                                      ),
                                      icon:
                                          const Icon(Icons.link_off, size: 16),
                                      label: const Text('Disconnect Bot'),
                                      onPressed: onDisconnectBot,
                                    ),
                                  ] else if (isBotInOther) ...[
                                    ElevatedButton.icon(
                                      style: ElevatedButton.styleFrom(
                                        backgroundColor: AppColors.gold,
                                        foregroundColor: AppColors.onAccent,
                                      ),
                                      icon:
                                          const Icon(Icons.sync_alt, size: 16),
                                      label: Text(
                                          'Move Bot Here (${guild?.connectedVoiceChannelName ?? ''})'),
                                      onPressed: () => onSummonBot(voiceChan),
                                    ),
                                  ] else ...[
                                    ElevatedButton.icon(
                                      style: ElevatedButton.styleFrom(
                                        backgroundColor: AppColors.gold,
                                        foregroundColor: AppColors.onAccent,
                                      ),
                                      icon: const Icon(Icons.link, size: 16),
                                      label: const Text('Summon Bot to Voice'),
                                      onPressed: () => onSummonBot(voiceChan),
                                    ),
                                  ],
                                ],
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 24),
                      ],
                      Text(
                        'Wanderers in VC (${roster.length})',
                        style: AppTypography.heading16Bold,
                      ),
                      const SizedBox(height: 12),
                      if (roster.isEmpty) ...[
                        Container(
                          padding: AppSpacing.all20,
                          decoration: BoxDecoration(
                            color: AppColors.surface,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: AppColors.border),
                          ),
                          child: Center(
                            child: Column(
                              children: [
                                Icon(Icons.graphic_eq,
                                    size: 48, color: AppColors.textMuted),
                                const SizedBox(height: 12),
                                Text(
                                  'Voice Channel #${voiceChan.name} is Empty',
                                  style: const TextStyle(
                                      fontSize: 16,
                                      fontWeight: FontWeight.w600),
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  'Tap Join above to hop in and speak via P2P audio.',
                                  style: AppTypography.body13Secondary,
                                ),
                              ],
                            ),
                          ),
                        ),
                      ] else ...[
                        GridView.builder(
                          shrinkWrap: true,
                          physics: const NeverScrollableScrollPhysics(),
                          gridDelegate:
                              SliverGridDelegateWithFixedCrossAxisCount(
                            crossAxisCount: wide ? 3 : 2,
                            crossAxisSpacing: 14,
                            mainAxisSpacing: 14,
                            childAspectRatio: wide ? 1.25 : 1.0,
                          ),
                          itemCount: roster.length + (isBotInThis ? 1 : 0),
                          itemBuilder: (context, idx) {
                            if (isBotInThis && idx == roster.length) {
                              return _buildBotPeerCard();
                            }
                            final String username = roster[idx];
                            final bool self = username == selfName;
                            VoiceParticipant? participant;
                            if (!self) {
                              for (final VoiceParticipant p
                                  in voiceParticipants) {
                                if (p.username == username) {
                                  participant = p;
                                  break;
                                }
                              }
                            }
                            return _buildUserPeerCard(
                              username,
                              participant: participant,
                              self: self,
                            );
                          },
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildUserPeerCard(
    String username, {
    VoiceParticipant? participant,
    bool self = false,
  }) {
    final bool muted = self ? micMuted : (participant?.muted ?? false);
    final bool deaf = self ? deafened : (participant?.deafened ?? false);
    final bool speaking = self
        ? localSpeaking && !muted && !deaf
        : (participant?.speaking ?? false);
    final String status = muted
        ? 'Muted'
        : deaf
            ? 'Deafened'
            : speaking
                ? 'Speaking'
                : 'Listening';
    return Container(
      padding: AppSpacing.all16,
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: speaking
              ? AppColors.jade
              : (muted || deaf ? AppColors.border : AppColors.gold),
          width: speaking ? 2 : 1,
        ),
        boxShadow: speaking
            ? [
                BoxShadow(
                  color: AppColors.jade.withValues(alpha: 0.25),
                  blurRadius: 10,
                  spreadRadius: 1,
                )
              ]
            : null,
      ),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          CircleAvatar(
            radius: 28,
            backgroundColor: AppColors.goldGlow,
            child: Text(
              username.isNotEmpty ? username[0].toUpperCase() : 'W',
              style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.bold,
                  color: AppColors.gold),
            ),
          ),
          const SizedBox(height: 8),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Flexible(
                child: Text(
                  username,
                  style: AppTypography.label13SemiBold,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (muted || deaf) ...[
                const SizedBox(width: 4),
                Icon(
                  deaf ? Icons.headset_off : Icons.mic_off,
                  size: 14,
                  color: AppColors.crimson,
                ),
              ],
            ],
          ),
          const SizedBox(height: 2),
          Text(
            status,
            style: TextStyle(
              fontSize: 12,
              color: speaking ? AppColors.jade : AppColors.textMuted,
              fontWeight: FontWeight.w500,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildBotPeerCard() {
    return Container(
      padding: AppSpacing.all16,
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.gold, width: 2),
        boxShadow: [
          BoxShadow(
            color: AppColors.gold.withValues(alpha: 0.25),
            blurRadius: 10,
            spreadRadius: 1,
          )
        ],
      ),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          CircleAvatar(
            radius: 28,
            backgroundColor: AppColors.goldGlow,
            child: Icon(Icons.smart_toy, size: 28, color: AppColors.gold),
          ),
          SizedBox(height: 8),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Text(
                'MoonStomper Bot',
                style: TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: 14,
                    color: AppColors.gold),
              ),
            ],
          ),
          SizedBox(height: 2),
          Text(
            'Discord Audio Bridge',
            style: TextStyle(fontSize: 12, color: AppColors.goldLight),
          ),
        ],
      ),
    );
  }
}

IconData _outputIcon(String? deviceId) {
  switch (deviceId) {
    case 'earpiece':
      return Icons.phone_in_talk;
    case 'bluetooth':
      return Icons.bluetooth_audio;
    case 'wired-headset':
      return Icons.headset;
    case 'speaker':
      return Icons.volume_up;
    default:
      return Icons.volume_up;
  }
}

String _outputLabel(MediaDeviceInfo device) {
  if (device.label.trim().isNotEmpty) return device.label;
  switch (device.deviceId) {
    case 'earpiece':
      return 'Phone earpiece';
    case 'bluetooth':
      return 'Bluetooth headset';
    case 'wired-headset':
      return 'Wired headset';
    case 'speaker':
      return 'Speaker';
    default:
      return 'Audio output';
  }
}

/// Shared voice audio settings dialog (input/output devices, push-to-talk,
/// sensitivity, output volume, bridge, echo/noise/AGC). Used identically by
/// the guild voice stage and the private (DM) voice bar on mobile and desktop
/// so device switching behaves the same everywhere.
Future<void> showVoiceAudioSettingsDialog(BuildContext context) async {
  final VoiceCallService voice = VoiceCallService.instance;
  final s = voice.settings;
  await showDialog<void>(
    context: context,
    builder: (BuildContext dialogContext) {
      return StatefulBuilder(builder: (context, setState) {
        Widget toggle(String label, bool value, ValueChanged<bool> onChanged) {
          return SwitchListTile(
            dense: true,
            title: Text(label, style: AppTypography.body13),
            value: value,
            onChanged: (bool v) {
              setState(() => onChanged(v));
            },
          );
        }

        return AlertDialog(
          title: const Text('Voice audio'),
          content: SingleChildScrollView(
            child: SizedBox(
              width: 320,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text('Devices', style: AppTypography.label13SemiBold),
                      TextButton.icon(
                        onPressed: () async {
                          await voice.refreshDevices();
                          if (!context.mounted) return;
                          setState(() {});
                        },
                        icon: const Icon(Icons.refresh, size: 16),
                        label: const Text('Refresh'),
                      ),
                    ],
                  ),
                  toggle('Push to talk (hold PTT)', s.pttEnabled,
                      (v) => s.pttEnabled = v),
                  if (defaultTargetPlatform != TargetPlatform.windows)
                    toggle('Voice activity detection', s.vadEnabled,
                        (v) => s.vadEnabled = v),
                  if (defaultTargetPlatform != TargetPlatform.windows) ...[
                    Text('Input sensitivity ${(s.sensitivity * 100).round()}%',
                        style: AppTypography.caption12),
                    Slider(
                      value: s.sensitivity,
                      min: 0.002,
                      max: 0.08,
                      onChanged: (double v) =>
                          setState(() => s.sensitivity = v),
                    ),
                  ],
                  Text('Output volume ${(s.outputVolume * 100).round()}%',
                      style: AppTypography.caption12),
                  Slider(
                    value: s.outputVolume,
                    min: 0,
                    max: 1,
                    onChanged: (double v) {
                      setState(() => s.outputVolume = v);
                      voice.setOutputVolume(v);
                    },
                  ),
                  const Divider(),
                  toggle(
                      'Bridge app audio to Discord bot', s.discordBridgeEnabled,
                      (v) {
                    s.discordBridgeEnabled = v;
                    unawaited(voice.setDiscordBridge(v));
                  }),
                  toggle('Echo cancellation', s.echoCancellation, (v) {
                    s.echoCancellation = v;
                    voice.reapplyAudioConstraints();
                  }),
                  toggle('Noise suppression', s.noiseSuppression, (v) {
                    s.noiseSuppression = v;
                    voice.reapplyAudioConstraints();
                  }),
                  toggle('Automatic gain control', s.autoGainControl, (v) {
                    s.autoGainControl = v;
                    voice.reapplyAudioConstraints();
                  }),
                  if (voice.snapshot.inputDevices.isNotEmpty)
                    DropdownButton<String>(
                      isExpanded: true,
                      hint: const Text('Microphone'),
                      value: s.inputDeviceId,
                      items: voice.snapshot.inputDevices
                          .map((d) => DropdownMenuItem<String>(
                              value: d.deviceId,
                              child: Text(
                                  d.label.isEmpty
                                      ? voiceDeviceFallbackLabel(
                                          'Microphone', d.deviceId)
                                      : d.label,
                                  overflow: TextOverflow.ellipsis)))
                          .toList(),
                      onChanged: (String? id) {
                        if (id == null) return;
                        voice.switchAudioInput(id);
                        setState(() {});
                      },
                    ),
                  if (voice.snapshot.outputDevices.isNotEmpty)
                    DropdownButton<String>(
                      isExpanded: true,
                      hint: const Text('Speaker'),
                      value: s.outputDeviceId,
                      items: voice.snapshot.outputDevices
                          .map((d) => DropdownMenuItem<String>(
                              value: d.deviceId,
                              child: Text(
                                  d.label.isEmpty
                                      ? voiceDeviceFallbackLabel(
                                          'Speaker', d.deviceId)
                                      : d.label,
                                  overflow: TextOverflow.ellipsis)))
                          .toList(),
                      onChanged: (String? id) async {
                        if (id == null) return;
                        final bool ok = await voice.switchAudioOutput(id);
                        if (!context.mounted) return;
                        setState(() {});
                        if (!ok) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(
                              content: Text(
                                  'Could not switch audio output. Reconnect the device and try again.'),
                              backgroundColor: AppColors.crimson,
                            ),
                          );
                        }
                      },
                    ),
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(context),
                child: const Text('Done')),
          ],
        );
      });
    },
  );
}
