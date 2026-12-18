import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/guild_model.dart';
import '../../core/theme/app_typography.dart';

class ChatDesktopSidebar extends StatelessWidget {
  const ChatDesktopSidebar({
    super.key,
    required this.guilds,
    required this.currentGuild,
    required this.currentChannel,
    required this.activeVoiceChannel,
    required this.isVoiceConnected,
    required this.username,
    required this.isOwner,
    required this.isMicMuted,
    required this.isDeafened,
    required this.onGoEvents,
    required this.onSelectGuild,
    required this.onDiscoverServers,
    required this.onShowServerMenu,
    required this.onSelectTextChannel,
    required this.onSelectVoiceChannel,
    required this.onShowVoiceBotStatus,
    required this.onLeaveVoice,
    required this.onToggleMic,
    required this.onToggleDeafen,
    required this.onGoSettings,
    this.isDmMode = false,
    this.dmUnreadCount = 0,
    this.onSelectDms,
    this.hideChannelColumn = false,
  });

  final List<GuildModel> guilds;
  final GuildModel? currentGuild;
  final ChannelModel? currentChannel;
  final ChannelModel? activeVoiceChannel;
  final bool isVoiceConnected;
  final String? username;
  final bool isOwner;
  final bool isMicMuted;
  final bool isDeafened;
  final VoidCallback onGoEvents;
  final Future<void> Function(GuildModel) onSelectGuild;
  final VoidCallback onDiscoverServers;
  final VoidCallback onShowServerMenu;
  final void Function(ChannelModel) onSelectTextChannel;
  final void Function(ChannelModel) onSelectVoiceChannel;
  final VoidCallback onShowVoiceBotStatus;
  final VoidCallback onLeaveVoice;
  final VoidCallback onToggleMic;
  final VoidCallback onToggleDeafen;
  final VoidCallback onGoSettings;
  final bool isDmMode;
  final int dmUnreadCount;
  final VoidCallback? onSelectDms;
  final bool hideChannelColumn;

  @override
  Widget build(BuildContext context) {
    final GuildModel? guild = currentGuild;
    final ChannelModel? channel = currentChannel;
    final List<ChannelModel> textChannels =
        guild?.channels.where((c) => c.isText || c.isAnnouncement).toList() ??
            <ChannelModel>[];
    final List<ChannelModel> voiceChannels =
        guild?.channels.where((c) => c.isVoice).toList() ?? <ChannelModel>[];

    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Material(
          color: AppColors.darkSurface,
          child: SizedBox(
            width: 72,
            child: Column(
              children: [
                const SizedBox(height: 8),
                Tooltip(
                  message: onSelectDms != null
                      ? 'Direct Messages & Group Chats'
                      : 'Home',
                  child: SizedBox(
                    height: 56,
                    child: Stack(
                      alignment: Alignment.centerLeft,
                      children: [
                        if (isDmMode)
                          Positioned(
                            left: 0,
                            child: Container(
                              width: 4,
                              height: 24,
                              decoration: const BoxDecoration(
                                color: AppColors.gold,
                                borderRadius: BorderRadius.horizontal(
                                    right: Radius.circular(4)),
                              ),
                            ),
                          ),
                        Center(
                          child: InkWell(
                            onTap: onSelectDms ?? onGoEvents,
                            customBorder: const CircleBorder(),
                            child: Container(
                              width: 48,
                              height: 48,
                              decoration: BoxDecoration(
                                color: isDmMode
                                    ? AppColors.darkCardHover
                                    : AppColors.darkCard,
                                shape: BoxShape.circle,
                                border: isDmMode
                                    ? Border.all(
                                        color: AppColors.gold, width: 2)
                                    : null,
                              ),
                              child: Center(
                                child: onSelectDms != null
                                    ? Icon(
                                        Icons.chat_bubble_rounded,
                                        size: 22,
                                        color: isDmMode
                                            ? AppColors.goldLight
                                            : AppColors.discordTextActive,
                                      )
                                    : const Icon(
                                        Icons.brightness_3,
                                        size: 24,
                                        color: AppColors.discordTextActive,
                                      ),
                              ),
                            ),
                          ),
                        ),
                        if (dmUnreadCount > 0)
                          Positioned(
                            right: 8,
                            bottom: 4,
                            child: Container(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 5, vertical: 1),
                              decoration: BoxDecoration(
                                color: AppColors.discordRed,
                                borderRadius: BorderRadius.circular(999),
                                border: Border.all(
                                    color: AppColors.darkSurface, width: 2),
                              ),
                              child: Text(
                                dmUnreadCount > 99 ? '99+' : '$dmUnreadCount',
                                style: const TextStyle(
                                  color: AppColors.discordTextActive,
                                  fontSize: 10,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 4),
                Container(
                  width: 32,
                  height: 1,
                  color: AppColors.darkBorder,
                ),
                const SizedBox(height: 8),
                Expanded(
                  child: ListView.separated(
                    padding: EdgeInsets.zero,
                    itemCount: guilds.length,
                    separatorBuilder: (_, __) => const SizedBox(height: 4),
                    itemBuilder: (context, idx) {
                      final GuildModel g = guilds[idx];
                      final bool isSelected = !isDmMode && g.id == guild?.id;
                      return Tooltip(
                        message: '${g.name} (${g.memberCount} members)',
                        child: SizedBox(
                          height: 52,
                          child: Stack(
                            alignment: Alignment.centerLeft,
                            children: [
                              if (isSelected)
                                Positioned(
                                  left: 0,
                                  child: Container(
                                    width: 4,
                                    height: 28,
                                    decoration: const BoxDecoration(
                                      color: AppColors.gold,
                                      borderRadius: BorderRadius.horizontal(
                                          right: Radius.circular(4)),
                                    ),
                                  ),
                                ),
                              Center(
                                child: InkWell(
                                  onTap: () async {
                                    if (isDmMode || g.id != guild?.id) {
                                      await onSelectGuild(g);
                                    }
                                  },
                                  customBorder: const CircleBorder(),
                                  child: AnimatedContainer(
                                    duration: const Duration(milliseconds: 200),
                                    width: 48,
                                    height: 48,
                                    decoration: BoxDecoration(
                                      shape: BoxShape.circle,
                                      color: isSelected
                                          ? AppColors.darkCardHover
                                          : AppColors.darkCard,
                                      border: isSelected
                                          ? Border.all(
                                              color: AppColors.gold, width: 2)
                                          : null,
                                    ),
                                    child: ClipOval(
                                      child: g.icon != null && g.icon!.isNotEmpty
                                          ? Image.network(
                                              g.icon!,
                                              fit: BoxFit.cover,
                                              errorBuilder: (_, __, ___) =>
                                                  Center(
                                                child: Text(
                                                  g.name.isNotEmpty
                                                      ? g.name[0].toUpperCase()
                                                      : 'S',
                                                  style: const TextStyle(
                                                    fontWeight: FontWeight.bold,
                                                    fontSize: 16,
                                                    color: AppColors
                                                        .discordTextActive,
                                                  ),
                                                ),
                                              ),
                                            )
                                          : Center(
                                              child: Text(
                                                g.name.isNotEmpty
                                                    ? g.name[0].toUpperCase()
                                                    : 'S',
                                                style: const TextStyle(
                                                  fontWeight: FontWeight.bold,
                                                  fontSize: 16,
                                                  color: AppColors
                                                      .discordTextActive,
                                                ),
                                              ),
                                            ),
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      );
                    },
                  ),
                ),
                const SizedBox(height: 4),
                Tooltip(
                  message: 'Discover Servers',
                  child: InkWell(
                    onTap: onDiscoverServers,
                    customBorder: const CircleBorder(),
                    child: Container(
                      width: 48,
                      height: 48,
                      decoration: const BoxDecoration(
                        color: AppColors.darkCard,
                        shape: BoxShape.circle,
                      ),
                      child: const Icon(
                        Icons.explore,
                        color: AppColors.discordGreen,
                        size: 24,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 8),
              ],
            ),
          ),
        ),
        Container(width: 1, color: AppColors.darkBorder),
        if (!hideChannelColumn)
          Container(
            width: 240,
            color: AppColors.darkSurface,
            child: Column(
              children: [
                Expanded(
                  child: ListView(
                    padding: EdgeInsets.zero,
                    children: [
                      InkWell(
                        onTap: onShowServerMenu,
                        child: SizedBox(
                          height: 48,
                          child: Padding(
                            padding: AppSpacing.h16,
                            child: Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    guild?.name ?? 'Where Winds Meet',
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w700,
                                      fontSize: 15,
                                      color: AppColors.discordTextActive,
                                    ),
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                const Icon(Icons.keyboard_arrow_down,
                                    size: 18,
                                    color: AppColors.discordTextNormal),
                              ],
                            ),
                          ),
                        ),
                      ),
                      if (textChannels.isNotEmpty) ...[
                        _buildCategoryHeader('TEXT CHANNELS'),
                        ...textChannels
                            .map((ch) => _buildChannelTile(ch, channel)),
                        const SizedBox(height: 8),
                      ],
                      if (voiceChannels.isNotEmpty) ...[
                        Row(
                          children: <Widget>[
                            Expanded(
                              child: _buildCategoryHeader('VOICE CHANNELS'),
                            ),
                            IconButton(
                              icon: const Icon(Icons.info_outline,
                                  size: 16,
                                  color: AppColors.discordTextMuted),
                              tooltip: 'Bot voice status',
                              onPressed: onShowVoiceBotStatus,
                            ),
                          ],
                        ),
                        ...voiceChannels.map((ch) {
                          final bool isBotInThis =
                              ch.id == guild?.connectedVoiceChannelId;
                          return _buildVoiceChannelTile(ch, channel, isBotInThis);
                        }),
                        const SizedBox(height: 8),
                      ],
                      if ((guild?.channels.isEmpty ?? true))
                        const Padding(
                          padding: AppSpacing.all16,
                          child: Text(
                            'No readable channels on this server.\nMake sure the bot has View Channel permissions.',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                                fontSize: 12, color: AppColors.discordTextMuted),
                          ),
                        ),
                    ],
                  ),
                ),

              if (activeVoiceChannel != null) ...[
                Container(
                  padding: AppSpacing.h12v8,
                  decoration: const BoxDecoration(
                    color: AppColors.darkSurface,
                    border: Border(
                        top: BorderSide(
                            color: AppColors.discordGreen, width: 1)),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.sensors,
                          size: 18, color: AppColors.discordGreen),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Voice Connected',
                              style: const TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.bold,
                                  color: AppColors.discordGreen),
                            ),
                            Text(
                              '${activeVoiceChannel!.name} · '
                              '${isVoiceConnected ? 'WebRTC connected' : 'Connecting...'}',
                              style: const TextStyle(
                                  fontSize: 10,
                                  color: AppColors.discordTextMuted),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ],
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.call_end,
                            size: 16, color: AppColors.discordRed),
                        tooltip: 'Disconnect',
                        splashRadius: 14,
                        onPressed: onLeaveVoice,
                      ),
                    ],
                  ),
                ),
              ],

              Container(
                height: 52,
                padding: const EdgeInsets.symmetric(horizontal: 10),
                decoration: const BoxDecoration(
                  color: AppColors.darkSurface,
                  border: Border(top: BorderSide(color: AppColors.darkBorder)),
                ),
                child: Row(
                  children: [
                    Stack(
                      children: [
                        CircleAvatar(
                          radius: 16,
                          backgroundColor: AppColors.discordBlurple,
                          child: Text(
                            (username?.isNotEmpty ?? false)
                                ? username![0].toUpperCase()
                                : 'W',
                            style: const TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.bold,
                                color: AppColors.onAccentLight),
                          ),
                        ),
                        Positioned(
                          right: 0,
                          bottom: 0,
                          child: Container(
                            width: 10,
                            height: 10,
                            decoration: BoxDecoration(
                              color: AppColors.discordGreen,
                              shape: BoxShape.circle,
                              border: Border.all(
                                  color: AppColors.darkSurface, width: 2),
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(width: 8),

                    Expanded(
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            username ?? 'Wanderer',
                            style: const TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w700,
                              color: AppColors.discordTextActive,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          Text(
                            isOwner ? 'Online · Owner' : 'Online',
                            style: const TextStyle(
                                fontSize: 10.5,
                                color: AppColors.discordTextMuted),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      ),
                    ),

                    IconButton(
                      icon: Icon(isMicMuted ? Icons.mic_off : Icons.mic,
                          size: 16),
                      color: isMicMuted
                          ? AppColors.discordRed
                          : AppColors.discordTextNormal,
                      tooltip: isMicMuted ? 'Unmute' : 'Mute',
                      padding: EdgeInsets.zero,
                      constraints:
                          const BoxConstraints(minWidth: 28, minHeight: 28),
                      onPressed: onToggleMic,
                    ),

                    IconButton(
                      icon: Icon(
                          isDeafened ? Icons.headset_off : Icons.headset,
                          size: 16),
                      color: isDeafened
                          ? AppColors.discordRed
                          : AppColors.discordTextNormal,
                      tooltip: isDeafened ? 'Undeafen' : 'Deafen',
                      padding: EdgeInsets.zero,
                      constraints:
                          const BoxConstraints(minWidth: 28, minHeight: 28),
                      onPressed: onToggleDeafen,
                    ),

                    IconButton(
                      icon: const Icon(Icons.settings,
                          size: 16, color: AppColors.discordTextNormal),
                      tooltip: 'User Settings',
                      padding: EdgeInsets.zero,
                      constraints:
                          const BoxConstraints(minWidth: 28, minHeight: 28),
                      onPressed: onGoSettings,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildCategoryHeader(String title) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 12, 12, 4),
      child: Text(
        title,
        style: const TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w700,
          color: AppColors.discordTextMuted,
          letterSpacing: 0.6,
        ),
      ),
    );
  }

  Widget _buildChannelTile(ChannelModel ch, ChannelModel? activeChan) {
    final bool isSelected = activeChan?.id == ch.id;

    return Container(
      height: 34,
      margin: const EdgeInsets.symmetric(horizontal: 8, vertical: 1),
      decoration: BoxDecoration(
        color:
            isSelected ? AppColors.discordChannelSelected : Colors.transparent,
        borderRadius: BorderRadius.circular(4),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(4),
        onTap: () {
          if (activeChan?.id != ch.id) {
            onSelectTextChannel(ch);
          }
        },
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8),
          child: Row(
            children: [
              Icon(
                ch.isAnnouncement ? Icons.campaign : Icons.tag,
                size: 16,
                color: isSelected
                    ? AppColors.discordTextActive
                    : AppColors.discordTextMuted,
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  ch.name,
                  style: TextStyle(
                    fontSize: 13.5,
                    fontWeight: isSelected ? FontWeight.w600 : FontWeight.w500,
                    color: isSelected
                        ? AppColors.discordTextActive
                        : AppColors.discordTextNormal,
                  ),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (ch.nsfw) const Text(' NSFW', style: AppTypography.caption11),
              if (!ch.canSend)
                const Icon(Icons.lock_outline,
                    size: 13, color: AppColors.discordTextMuted),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildVoiceChannelTile(
      ChannelModel ch, ChannelModel? activeChan, bool isBotInThis) {
    final bool isSelected = activeChan?.id == ch.id;
    final bool isInThisVoice = activeVoiceChannel?.id == ch.id;

    return Container(
      height: 34,
      margin: const EdgeInsets.symmetric(horizontal: 8, vertical: 1),
      decoration: BoxDecoration(
        color: isSelected || isInThisVoice
            ? AppColors.discordChannelSelected
            : Colors.transparent,
        borderRadius: BorderRadius.circular(4),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(4),
        onTap: () => onSelectVoiceChannel(ch),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8),
          child: Row(
            children: [
              Icon(
                isInThisVoice ? Icons.volume_up : Icons.volume_down_outlined,
                size: 16,
                color: isInThisVoice
                    ? AppColors.discordGreen
                    : (isSelected
                        ? AppColors.discordTextActive
                        : AppColors.discordTextMuted),
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  ch.name,
                  style: TextStyle(
                    fontSize: 13.5,
                    fontWeight: isSelected || isInThisVoice
                        ? FontWeight.w600
                        : FontWeight.w500,
                    color: isInThisVoice
                        ? AppColors.discordGreen
                        : (isSelected
                            ? AppColors.discordTextActive
                            : AppColors.discordTextNormal),
                  ),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (isBotInThis) ...[
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                  decoration: BoxDecoration(
                    color: AppColors.gold,
                    borderRadius: BorderRadius.circular(3),
                  ),
                  child: const Text('BOT',
                      style: TextStyle(
                          fontSize: 9,
                          fontWeight: FontWeight.bold,
                          color: AppColors.darkCanvas)),
                ),
                const SizedBox(width: 4),
              ],
              if (ch.userCount > 0)
                Text('${ch.userCount}',
                    style: const TextStyle(
                        fontSize: 11, color: AppColors.discordTextMuted)),
            ],
          ),
        ),
      ),
    );
  }
}

class ChatCompactChrome extends StatelessWidget {
  const ChatCompactChrome({
    super.key,
    required this.guilds,
    required this.currentGuild,
    required this.currentChannel,
    required this.activeVoiceChannel,
    required this.localSpeaking,
    required this.voiceQuality,
    required this.isMicMuted,
    required this.isDeafened,
    required this.stage,
    required this.onGoEvents,
    required this.onSelectGuild,
    required this.onDiscoverServers,
    required this.onShowServerMenu,
    required this.onSelectChannel,
    required this.onToggleMic,
    required this.onToggleDeafen,
    required this.onLeaveVoice,
    this.isDmMode = false,
    this.dmUnreadCount = 0,
    this.onSelectDms,
    this.onRefreshChannel,
    this.isDmChatOpen = false,
    this.channelOpen = false,
    this.onOpenConversation,
  });

  final List<GuildModel> guilds;
  final GuildModel? currentGuild;
  final ChannelModel? currentChannel;
  final ChannelModel? activeVoiceChannel;
  final bool localSpeaking;
  final String voiceQuality;
  final bool isMicMuted;
  final bool isDeafened;
  final Widget stage;
  final VoidCallback onGoEvents;
  final Future<void> Function(GuildModel) onSelectGuild;
  final VoidCallback onDiscoverServers;
  final VoidCallback onShowServerMenu;
  final Future<void> Function(ChannelModel) onSelectChannel;
  final VoidCallback onToggleMic;
  final VoidCallback onToggleDeafen;
  final VoidCallback onLeaveVoice;
  final bool isDmMode;
  final int dmUnreadCount;
  final VoidCallback? onSelectDms;
  final VoidCallback? onRefreshChannel;
  final bool isDmChatOpen;
  final bool channelOpen;
  final VoidCallback? onOpenConversation;

  @override
  Widget build(BuildContext context) {
    final GuildModel? guild = currentGuild;
    final List<ChannelModel> textChannels =
        guild?.channels.where((c) => c.isText || c.isAnnouncement).toList() ??
            <ChannelModel>[];
    final List<ChannelModel> voiceChannels =
        guild?.channels.where((c) => c.isVoice).toList() ?? <ChannelModel>[];

    // Compact: one pane at a time. The server rail + channel list come
    // first; opening a channel shows the conversation full width with a
    // back arrow in its slim header.
    if (channelOpen || isDmChatOpen) {
      return Column(
        children: [
          if (activeVoiceChannel != null) _compactVoiceBar(),
          Expanded(child: stage),
        ],
      );
    }

    return Row(
      children: [
        Material(
          color: AppColors.darkSurface,
          child: SizedBox(
            width: 56,
            child: Column(
              children: [
                const SizedBox(height: 8),
                SizedBox(
                  width: 56,
                  height: 52,
                  child: Stack(
                    alignment: Alignment.centerLeft,
                    children: [
                      if (isDmMode)
                        Positioned(
                          left: 0,
                          child: Container(
                            width: 3,
                            height: 24,
                            decoration: const BoxDecoration(
                              color: AppColors.gold,
                              borderRadius: BorderRadius.horizontal(
                                  right: Radius.circular(3)),
                            ),
                          ),
                        ),
                      Center(
                        child: InkWell(
                          onTap: onSelectDms ?? onGoEvents,
                          customBorder: const CircleBorder(),
                          child: Container(
                            width: 42,
                            height: 42,
                            decoration: BoxDecoration(
                              color: isDmMode
                                  ? AppColors.darkCardHover
                                  : AppColors.darkCard,
                              shape: BoxShape.circle,
                              border: isDmMode
                                  ? Border.all(color: AppColors.gold, width: 2)
                                  : null,
                            ),
                            child: Center(
                              child: onSelectDms != null
                                  ? Icon(
                                      Icons.chat_bubble_rounded,
                                      size: 20,
                                      color: isDmMode
                                          ? AppColors.goldLight
                                          : AppColors.discordTextActive,
                                    )
                                  : const Icon(
                                      Icons.brightness_3,
                                      size: 20,
                                      color: AppColors.discordTextActive,
                                    ),
                            ),
                          ),
                        ),
                      ),
                      if (dmUnreadCount > 0)
                        Positioned(
                          right: 4,
                          bottom: 4,
                          child: Container(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 4, vertical: 1),
                            decoration: BoxDecoration(
                              color: AppColors.discordRed,
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(
                              dmUnreadCount > 99 ? '99+' : '$dmUnreadCount',
                              style: const TextStyle(
                                color: AppColors.discordTextActive,
                                fontSize: 9,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
                const SizedBox(height: 2),
                Container(width: 28, height: 1, color: AppColors.darkBorder),
                const SizedBox(height: 6),
                Expanded(
                  child: ListView.separated(
                    padding: EdgeInsets.zero,
                    itemCount: guilds.length,
                    separatorBuilder: (_, __) => const SizedBox(height: 4),
                    itemBuilder: (context, idx) {
                      final GuildModel g = guilds[idx];
                      return _buildCompactServerIcon(
                          g, !isDmMode && g.id == guild?.id);
                    },
                  ),
                ),
                SizedBox(
                  width: 56,
                  height: 52,
                  child: Center(
                    child: Tooltip(
                      message: 'Discover Servers',
                      child: InkWell(
                        onTap: onDiscoverServers,
                        customBorder: const CircleBorder(),
                        child: Container(
                          width: 42,
                          height: 42,
                          decoration: const BoxDecoration(
                            color: AppColors.darkCard,
                            shape: BoxShape.circle,
                          ),
                          child: const Icon(Icons.explore,
                              color: AppColors.discordGreen, size: 22),
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 4),
              ],
            ),
          ),
        ),
        Container(width: 1, color: AppColors.darkBorder),
        Expanded(
          child: Container(
            color: AppColors.darkSurface,
            child: Column(
              children: [
                Container(
                  height: 48,
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  decoration: const BoxDecoration(
                    color: AppColors.darkSurface,
                    border: Border(
                      bottom: BorderSide(color: AppColors.darkBorder),
                    ),
                  ),
                  child: Row(
                    children: [
                      IconButton(
                        icon: const Icon(Icons.menu,
                            size: 22, color: AppColors.discordTextActive),
                        tooltip: 'All pages',
                        onPressed: () => Scaffold.of(context).openDrawer(),
                      ),
                      Expanded(
                        child: InkWell(
                          onTap: onShowServerMenu,
                          borderRadius: BorderRadius.circular(6),
                          child: Padding(
                            padding:
                                const EdgeInsets.symmetric(horizontal: 4),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    guild?.name ?? 'No server',
                                    style: const TextStyle(
                                      fontSize: 15,
                                      fontWeight: FontWeight.w700,
                                      color: AppColors.discordTextActive,
                                    ),
                                    overflow: TextOverflow.ellipsis,
                                    maxLines: 1,
                                  ),
                                ),
                                const Icon(Icons.keyboard_arrow_down,
                                    size: 18,
                                    color: AppColors.discordTextNormal),
                              ],
                            ),
                          ),
                        ),
                      ),
                      if (onRefreshChannel != null)
                        IconButton(
                          icon: const Icon(Icons.refresh,
                              size: 19,
                              color: AppColors.discordTextNormal),
                          tooltip: 'Refresh messages',
                          onPressed: onRefreshChannel,
                        ),
                    ],
                  ),
                ),
                if (activeVoiceChannel != null) _compactVoiceBar(),
                Expanded(
                  child: ListView(
                    padding: EdgeInsets.zero,
                    children: [
                      if (textChannels.isNotEmpty) ...[
                        _compactCategoryHeader('TEXT CHANNELS'),
                        ...textChannels.map(_compactChannelTile),
                      ],
                      if (voiceChannels.isNotEmpty) ...[
                        _compactCategoryHeader('VOICE CHANNELS'),
                        ...voiceChannels.map(_compactChannelTile),
                      ],
                      if (guild?.channels.isEmpty ?? true)
                        const Padding(
                          padding: AppSpacing.all24,
                          child: Text(
                            'No channels on this server yet.',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                                color: AppColors.discordTextMuted,
                                fontSize: 13),
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _compactCategoryHeader(String title) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 12, 12, 4),
      child: Text(
        title,
        style: const TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w700,
          color: AppColors.discordTextMuted,
          letterSpacing: 0.6,
        ),
      ),
    );
  }

  Widget _compactChannelTile(ChannelModel c) {
    final bool selected = c.id == currentChannel?.id;
    final bool isInThisVoice = activeVoiceChannel?.id == c.id;
    final bool isBotInThis =
        c.isVoice && c.id == currentGuild?.connectedVoiceChannelId;
    return Container(
      height: 38,
      margin: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
      decoration: BoxDecoration(
        color: selected || isInThisVoice
            ? AppColors.discordChannelSelected
            : Colors.transparent,
        borderRadius: BorderRadius.circular(4),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(4),
        onTap: () async {
          if (c.id != currentChannel?.id) {
            await onSelectChannel(c);
          }
          onOpenConversation?.call();
        },
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8),
          child: Row(
            children: [
              Icon(
                c.isVoice
                    ? (isInThisVoice ? Icons.volume_up : Icons.volume_down_outlined)
                    : (c.isAnnouncement ? Icons.campaign : Icons.tag),
                size: 17,
                color: isInThisVoice
                    ? AppColors.discordGreen
                    : (selected
                        ? AppColors.discordTextActive
                        : AppColors.discordTextMuted),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  c.name,
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight:
                        selected || isInThisVoice ? FontWeight.w600 : FontWeight.w500,
                    color: isInThisVoice
                        ? AppColors.discordGreen
                        : (selected
                            ? AppColors.discordTextActive
                            : AppColors.discordTextNormal),
                  ),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (isBotInThis) ...[
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                  decoration: BoxDecoration(
                    color: AppColors.gold,
                    borderRadius: BorderRadius.circular(3),
                  ),
                  child: const Text('BOT',
                      style: TextStyle(
                          fontSize: 9,
                          fontWeight: FontWeight.bold,
                          color: AppColors.darkCanvas)),
                ),
                const SizedBox(width: 4),
              ],
              if (c.isVoice && c.userCount > 0)
                Text('${c.userCount}',
                    style: const TextStyle(
                        fontSize: 12, color: AppColors.discordTextMuted)),
              if (!c.isVoice && c.nsfw)
                const Text(' NSFW', style: AppTypography.caption11),
              if (!c.isVoice && !c.canSend)
                const Icon(Icons.lock_outline,
                    size: 13, color: AppColors.discordTextMuted),
              const SizedBox(width: 2),
              Icon(Icons.chevron_right,
                  size: 16,
                  color: selected
                      ? AppColors.discordTextNormal
                      : AppColors.discordTextMuted),
            ],
          ),
        ),
      ),
    );
  }

  Widget _compactVoiceBar() {
    return Container(
      padding: AppSpacing.h8v4,
      decoration: const BoxDecoration(
        color: AppColors.darkSurface,
        border: Border(top: BorderSide(color: AppColors.jade, width: 1)),
      ),
      child: Row(
        children: [
          Icon(Icons.sensors,
              size: 16,
              color: localSpeaking ? AppColors.jade : AppColors.discordTextMuted),
          const SizedBox(width: 6),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  activeVoiceChannel!.name,
                  style: const TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.bold,
                      color: AppColors.discordGreen),
                  overflow: TextOverflow.ellipsis,
                ),
                Text('P2P · $voiceQuality',
                    style: const TextStyle(
                        fontSize: 10, color: AppColors.discordTextMuted)),
              ],
            ),
          ),
          IconButton(
            icon: Icon(isMicMuted ? Icons.mic_off : Icons.mic, size: 18),
            color: isMicMuted ? AppColors.crimson : AppColors.jade,
            tooltip: isMicMuted ? 'Unmute' : 'Mute',
            onPressed: onToggleMic,
          ),
          IconButton(
            icon: Icon(isDeafened ? Icons.headset_off : Icons.headset,
                size: 18),
            color: isDeafened ? AppColors.crimson : AppColors.discordTextActive,
            tooltip: isDeafened ? 'Undeafen' : 'Deafen',
            onPressed: onToggleDeafen,
          ),
          IconButton(
            icon: const Icon(Icons.call_end, size: 18, color: AppColors.crimson),
            tooltip: 'Disconnect',
            onPressed: onLeaveVoice,
          ),
        ],
      ),
    );
  }

  Widget _buildCompactServerIcon(GuildModel g, bool selected) {
    return Tooltip(
      message: g.name,
      child: SizedBox(
        width: 56,
        height: 52,
        child: Stack(
          alignment: Alignment.centerLeft,
          children: [
            if (selected)
              Positioned(
                left: 0,
                child: Container(
                  width: 3,
                  height: 26,
                  decoration: const BoxDecoration(
                    color: AppColors.gold,
                    borderRadius:
                        BorderRadius.horizontal(right: Radius.circular(3)),
                  ),
                ),
              ),
            Center(
              child: InkWell(
                onTap: () async {
                  if (!isDmMode && g.id == currentGuild?.id) return;
                  await onSelectGuild(g);
                },
                customBorder: const CircleBorder(),
                child: Container(
                  width: 42,
                  height: 42,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: selected
                        ? AppColors.darkCardHover
                        : AppColors.darkCard,
                    border: selected
                        ? Border.all(color: AppColors.gold, width: 2)
                        : null,
                  ),
                  child: ClipOval(
                    child: g.icon != null && g.icon!.isNotEmpty
                        ? Image.network(
                            g.icon!,
                            fit: BoxFit.cover,
                            cacheWidth: 88,
                            errorBuilder: (_, __, ___) => Center(
                              child: Text(
                                g.name.isNotEmpty
                                    ? g.name[0].toUpperCase()
                                    : 'S',
                                style: const TextStyle(
                                    fontWeight: FontWeight.bold,
                                    fontSize: 15,
                                    color: AppColors.discordTextActive),
                              ),
                            ),
                          )
                        : Center(
                            child: Text(
                              g.name.isNotEmpty
                                  ? g.name[0].toUpperCase()
                                  : 'S',
                              style: const TextStyle(
                                  fontWeight: FontWeight.bold,
                                  fontSize: 15,
                                  color: AppColors.discordTextActive),
                            ),
                          ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
