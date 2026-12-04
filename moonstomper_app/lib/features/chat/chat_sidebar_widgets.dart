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
    final List<ChannelModel> announcements =
        guild?.channels.where((c) => c.isAnnouncement).toList() ??
            <ChannelModel>[];
    final List<ChannelModel> textChannels =
        guild?.channels.where((c) => c.isText).toList() ?? <ChannelModel>[];
    final List<ChannelModel> voiceChannels =
        guild?.channels.where((c) => c.isVoice).toList() ?? <ChannelModel>[];

    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Material(
          color: AppColors.discordRail,
          child: SizedBox(
            width: 72,
            child: Column(
            children: [
              const SizedBox(height: 12),

              Tooltip(
                message: onSelectDms != null
                    ? 'Direct Messages & Group Chats'
                    : 'Portal Mode / Home',
                child: SizedBox(
                  height: 48,
                  child: Stack(
                    alignment: Alignment.centerLeft,
                    children: [
                      if (isDmMode)
                        Positioned(
                          left: 0,
                          child: Container(
                            width: 4,
                            height: 40,
                            decoration: const BoxDecoration(
                              color: Colors.white,
                              borderRadius: BorderRadius.horizontal(
                                  right: Radius.circular(4)),
                            ),
                          ),
                        ),
                      Center(
                        child: InkWell(
                          onTap: onSelectDms ?? onGoEvents,
                          borderRadius:
                              BorderRadius.circular(isDmMode ? 16 : 24),
                          child: Container(
                            width: 48,
                            height: 48,
                            decoration: BoxDecoration(
                              color: isDmMode || onSelectDms == null
                                  ? AppColors.discordBlurple
                                  : AppColors.discordSidebar,
                              borderRadius:
                                  BorderRadius.circular(isDmMode ? 16 : 24),
                            ),
                            child: Center(
                              child: onSelectDms != null
                                  ? Icon(
                                      Icons.chat_bubble_rounded,
                                      size: 22,
                                      color: isDmMode
                                          ? Colors.white
                                          : AppColors.discordTextActive,
                                    )
                                  : const Text(
                                      '🌙',
                                      style: TextStyle(fontSize: 24),
                                    ),
                            ),
                          ),
                        ),
                      ),
                      if (dmUnreadCount > 0)
                        Positioned(
                          right: 10,
                          bottom: 2,
                          child: Container(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 5, vertical: 1),
                            decoration: BoxDecoration(
                              color: AppColors.discordRed,
                              borderRadius: BorderRadius.circular(999),
                              border: Border.all(
                                  color: AppColors.discordRail, width: 2),
                            ),
                            child: Text(
                              dmUnreadCount > 99 ? '99+' : '$dmUnreadCount',
                              style: const TextStyle(
                                color: Colors.white,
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
              const SizedBox(height: 8),

              Container(
                width: 32,
                height: 2,
                decoration: BoxDecoration(
                  color: AppColors.discordChannelHover,
                  borderRadius: BorderRadius.circular(1),
                ),
              ),
              const SizedBox(height: 8),

              Expanded(
                child: ListView.separated(
                  padding: EdgeInsets.zero,
                  itemCount: guilds.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (context, idx) {
                    final GuildModel g = guilds[idx];
                    final bool isSelected = !isDmMode && g.id == guild?.id;

                    return Tooltip(
                      message: '${g.name} (${g.memberCount} members)',
                      child: SizedBox(
                        height: 48,
                        child: Stack(
                          alignment: Alignment.centerLeft,
                          children: [
                            if (isSelected)
                              Positioned(
                                left: 0,
                                child: Container(
                                  width: 4,
                                  height: 40,
                                  decoration: const BoxDecoration(
                                    color: Colors.white,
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
                                borderRadius:
                                    BorderRadius.circular(isSelected ? 16 : 24),
                                child: AnimatedContainer(
                                  duration: const Duration(milliseconds: 200),
                                  width: 48,
                                  height: 48,
                                  decoration: BoxDecoration(
                                    borderRadius: BorderRadius.circular(
                                        isSelected ? 16 : 24),
                                    color: isSelected
                                        ? AppColors.discordBlurple
                                        : AppColors.discordSidebar,
                                  ),
                                  child: ClipRRect(
                                    borderRadius: BorderRadius.circular(
                                        isSelected ? 16 : 24),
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
                                                  color: Colors.white,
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
                                                color: Colors.white,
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

              Tooltip(
                message: 'Discover Servers',
                child: InkWell(
                  onTap: onDiscoverServers,
                  borderRadius: BorderRadius.circular(24),
                  child: Container(
                    width: 48,
                    height: 48,
                    decoration: const BoxDecoration(
                      color: AppColors.discordSidebar,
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

        if (!hideChannelColumn)
          Container(
            width: 240,
            color: AppColors.discordSidebar,
          child: Column(
            children: [
              InkWell(
                onTap: onShowServerMenu,
                child: Container(
                  height: 48,
                  padding: AppSpacing.h16,
                  decoration: const BoxDecoration(
                    border: Border(
                      bottom: BorderSide(color: AppColors.chatSurface, width: 1.5),
                    ),
                  ),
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
                          size: 18, color: AppColors.discordTextNormal),
                    ],
                  ),
                ),
              ),

              Expanded(
                child: ListView(
                  padding: AppSpacing.v8,
                  children: [
                    if (announcements.isNotEmpty) ...[
                      _buildCategoryHeader('📢 ANNOUNCEMENTS'),
                      ...announcements
                          .map((ch) => _buildChannelTile(ch, channel)),
                      const SizedBox(height: 12),
                    ],
                    if (textChannels.isNotEmpty) ...[
                      _buildCategoryHeader('# TEXT CHANNELS'),
                      ...textChannels
                          .map((ch) => _buildChannelTile(ch, channel)),
                      const SizedBox(height: 12),
                    ],
                    if (voiceChannels.isNotEmpty) ...[
                      Row(
                        children: <Widget>[
                          Expanded(
                            child: _buildCategoryHeader('🔊 VOICE CHANNELS'),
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
                      const SizedBox(height: 12),
                    ],
                    if ((guild?.channels.isEmpty ?? true)) ...[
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
                  ],
                ),
              ),

              if (activeVoiceChannel != null) ...[
                Container(
                  padding:
                      AppSpacing.h12v8,
                  decoration: const BoxDecoration(
                    color: AppColors.chatSurface,
                    border: Border(
                        top: BorderSide(
                            color: AppColors.discordGreen, width: 2)),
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
                color: AppColors.discordUserTray,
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
                                color: Colors.white),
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
                                  color: AppColors.discordUserTray, width: 2),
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
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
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
      margin: const EdgeInsets.symmetric(horizontal: 8, vertical: 1.5),
      decoration: BoxDecoration(
        color:
            isSelected ? AppColors.discordChannelSelected : Colors.transparent,
        borderRadius: BorderRadius.circular(4),
      ),
      child: ListTile(
        dense: true,
        contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 0),
        visualDensity: const VisualDensity(vertical: -3.5),
        leading: Icon(
          ch.isAnnouncement ? Icons.campaign : Icons.tag,
          size: 18,
          color: isSelected
              ? AppColors.discordTextActive
              : AppColors.discordTextMuted,
        ),
        title: Row(
          children: [
            Expanded(
              child: Text(
                ch.name,
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: isSelected ? FontWeight.w600 : FontWeight.w500,
                  color: isSelected
                      ? AppColors.discordTextActive
                      : AppColors.discordTextNormal,
                ),
                overflow: TextOverflow.ellipsis,
              ),
            ),
            if (ch.nsfw) const Text(' 🔞', style: AppTypography.caption11),
            if (!ch.canSend)
              const Icon(Icons.lock_outline,
                  size: 13, color: AppColors.discordTextMuted),
          ],
        ),
        onTap: () {
          if (activeChan?.id != ch.id) {
            onSelectTextChannel(ch);
          }
        },
      ),
    );
  }

  Widget _buildVoiceChannelTile(
      ChannelModel ch, ChannelModel? activeChan, bool isBotInThis) {
    final bool isSelected = activeChan?.id == ch.id;
    final bool isInThisVoice = activeVoiceChannel?.id == ch.id;

    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 8, vertical: 1.5),
      decoration: BoxDecoration(
        color: isSelected || isInThisVoice
            ? AppColors.discordChannelSelected
            : Colors.transparent,
        borderRadius: BorderRadius.circular(4),
      ),
      child: ListTile(
        dense: true,
        contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 0),
        visualDensity: const VisualDensity(vertical: -3.5),
        leading: Icon(
          isInThisVoice ? Icons.volume_up : Icons.volume_down_outlined,
          size: 18,
          color: isInThisVoice
              ? AppColors.discordGreen
              : (isSelected
                  ? AppColors.discordTextActive
                  : AppColors.discordTextMuted),
        ),
        title: Row(
          children: [
            Expanded(
              child: Text(
                ch.name,
                style: TextStyle(
                  fontSize: 14,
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
                padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
                decoration: BoxDecoration(
                  color: AppColors.gold,
                  borderRadius: BorderRadius.circular(3),
                ),
                child: const Text('BOT',
                    style: TextStyle(
                        fontSize: 9.5,
                        fontWeight: FontWeight.bold,
                        color: Colors.black)),
              ),
              const SizedBox(width: 6),
            ],
            if (ch.userCount > 0)
              Text('${ch.userCount}',
                  style: const TextStyle(
                      fontSize: 12, color: AppColors.discordTextMuted)),
          ],
        ),
        onTap: () => onSelectVoiceChannel(ch),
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

  @override
  Widget build(BuildContext context) {
    final GuildModel? guild = currentGuild;
    final ChannelModel? channel = currentChannel;
    final List<ChannelModel> channels = guild?.channels ?? <ChannelModel>[];

    return Row(
      children: [
        Material(
          color: AppColors.discordRail,
          child: SizedBox(
            width: 56,
            child: Column(
            children: [
              const SizedBox(height: 8),
              SizedBox(
                width: 48,
                height: 48,
                child: Stack(
                  alignment: Alignment.centerLeft,
                  children: [
                    if (isDmMode)
                      Positioned(
                        left: 0,
                        child: Container(
                          width: 3,
                          height: 36,
                          decoration: const BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.horizontal(
                                right: Radius.circular(3)),
                          ),
                        ),
                      ),
                    Center(
                      child: InkWell(
                        onTap: onSelectDms ?? onGoEvents,
                        borderRadius: BorderRadius.circular(16),
                        child: Container(
                          width: 44,
                          height: 44,
                          decoration: BoxDecoration(
                            color: isDmMode || onSelectDms == null
                                ? AppColors.discordBlurple
                                : AppColors.discordSidebar,
                            borderRadius:
                                BorderRadius.circular(isDmMode ? 16 : 22),
                          ),
                          child: Center(
                            child: onSelectDms != null
                                ? Icon(
                                    Icons.chat_bubble_rounded,
                                    size: 20,
                                    color: isDmMode
                                        ? Colors.white
                                        : AppColors.discordTextActive,
                                  )
                                : const Text('🌙', style: AppTypography.emoji20),
                          ),
                        ),
                      ),
                    ),
                    if (dmUnreadCount > 0)
                      Positioned(
                        right: 2,
                        bottom: 2,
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
                              color: Colors.white,
                              fontSize: 9,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 8),
              Container(width: 32, height: 2, color: AppColors.discordChannelHover),
              const SizedBox(height: 8),
              Expanded(
                child: ListView.separated(
                  padding: EdgeInsets.zero,
                  itemCount: guilds.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (context, idx) {
                    final GuildModel g = guilds[idx];
                    return _buildCompactServerIcon(
                        g, !isDmMode && g.id == guild?.id);
                  },
                ),
              ),
              InkWell(
                onTap: onDiscoverServers,
                borderRadius: BorderRadius.circular(16),
                child: Container(
                  width: 44,
                  height: 44,
                  decoration: const BoxDecoration(
                    color: AppColors.discordSidebar,
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(Icons.explore,
                      color: AppColors.discordGreen, size: 22),
                ),
              ),
              const SizedBox(height: 8),
            ],
          ),
          ),
        ),
        Expanded(
          child: Column(
            children: [
              if (!isDmMode)
                SizedBox(
                  height: 46,
                  child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  itemCount: channels.length + 1,
                  separatorBuilder: (_, __) => const SizedBox(width: 6),
                  itemBuilder: (context, idx) {
                    if (idx == 0) {
                      return Padding(
                        padding: const EdgeInsets.symmetric(vertical: 5),
                        child: InkWell(
                          onTap: guild == null ? null : onShowServerMenu,
                          borderRadius: BorderRadius.circular(8),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10),
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              color: AppColors.discordSidebar,
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                ConstrainedBox(
                                  constraints: const BoxConstraints(maxWidth: 110),
                                  child: Text(
                                    guild?.name ?? 'No server',
                                    style: const TextStyle(
                                        fontSize: 12,
                                        color: AppColors.discordTextActive),
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                const Icon(Icons.expand_more,
                                    size: 14, color: AppColors.discordTextMuted),
                              ],
                            ),
                          ),
                        ),
                      );
                    }
                    final ChannelModel c = channels[idx - 1];
                    final bool selected = c.id == channel?.id;
                    return Padding(
                      padding: const EdgeInsets.symmetric(vertical: 5),
                      child: InkWell(
                        onTap: () async {
                          if (c.id == channel?.id) return;
                          await onSelectChannel(c);
                        },
                        borderRadius: BorderRadius.circular(8),
                        child: Container(
                          padding: AppSpacing.h12,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            color: selected
                                ? AppColors.discordChannelSelected
                                : AppColors.discordSidebar,
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                c.isVoice
                                    ? Icons.volume_up
                                    : (c.isAnnouncement
                                        ? Icons.campaign
                                        : Icons.tag),
                                size: 14,
                                color: selected
                                    ? AppColors.discordTextActive
                                    : AppColors.discordTextMuted,
                              ),
                              const SizedBox(width: 6),
                              Text(
                                c.name,
                                style: TextStyle(
                                  fontSize: 12,
                                  color: selected
                                      ? AppColors.discordTextActive
                                      : AppColors.discordTextMuted,
                                ),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ],
                          ),
                        ),
                      ),
                    );
                  },
                ),
              ),
              if (!isDmMode) const SizedBox.shrink(),
              if (activeVoiceChannel != null) _compactVoiceBar(),
              Expanded(child: stage),
            ],
          ),
        ),
      ],
    );
  }

  Widget _compactVoiceBar() {
    return Container(
      padding: AppSpacing.h8v4,
      decoration: const BoxDecoration(
        color: AppColors.chatSurface,
        border: Border(top: BorderSide(color: AppColors.jade, width: 2)),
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
                      fontSize: 11, fontWeight: FontWeight.bold,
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
            color: isDeafened ? AppColors.crimson : Colors.white,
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
    return SizedBox(
      width: 48,
      height: 48,
      child: Stack(
        alignment: Alignment.centerLeft,
        children: [
          if (selected)
            Positioned(
              left: 0,
              child: Container(
                width: 3,
                height: 36,
                decoration: const BoxDecoration(
                  color: Colors.white,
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
              borderRadius:
                  BorderRadius.circular(selected ? 16 : 24),
              child: Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  borderRadius:
                      BorderRadius.circular(selected ? 16 : 24),
                  color: selected
                      ? AppColors.discordBlurple
                      : AppColors.discordSidebar,
                ),
                child: ClipRRect(
                  borderRadius:
                      BorderRadius.circular(selected ? 16 : 24),
                  child: g.icon != null && g.icon!.isNotEmpty
                      ? Image.network(
                          g.icon!,
                          fit: BoxFit.cover,
                          cacheWidth: 88,
                          errorBuilder: (_, __, ___) => Center(
                            child: Text(
                              g.name.isNotEmpty ? g.name[0].toUpperCase() : 'S',
                              style: const TextStyle(
                                  fontWeight: FontWeight.bold,
                                  fontSize: 16,
                                  color: Colors.white),
                            ),
                          ),
                        )
                      : Center(
                          child: Text(
                            g.name.isNotEmpty ? g.name[0].toUpperCase() : 'S',
                            style: const TextStyle(
                                fontWeight: FontWeight.bold,
                                fontSize: 16,
                                color: Colors.white),
                          ),
                        ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
