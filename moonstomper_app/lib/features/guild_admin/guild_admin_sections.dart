import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import 'guild_admin_parsers.dart';

/// Manage section body that switches between two existing tabs without
/// nesting a second TabBar. Used for Members (joining / away) and Insights
/// (analytics / command log) so the nine Manage sections stay one tap deep.
class GuildAdminSegmentedTab extends StatefulWidget {
  const GuildAdminSegmentedTab({
    super.key,
    required this.labels,
    required this.children,
  });

  final List<String> labels;
  final List<Widget> children;

  @override
  State<GuildAdminSegmentedTab> createState() => _GuildAdminSegmentedTabState();
}

class _GuildAdminSegmentedTabState extends State<GuildAdminSegmentedTab> {
  int _index = 0;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: <Widget>[
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
          child: Wrap(
            spacing: 8,
            runSpacing: 8,
            children: <Widget>[
              for (int i = 0; i < widget.labels.length; i++)
                AppButton(
                  label: widget.labels[i],
                  variant: i == _index
                      ? AppButtonVariant.primary
                      : AppButtonVariant.secondary,
                  onPressed: () => setState(() => _index = i),
                ),
            ],
          ),
        ),
        Expanded(child: widget.children[_index]),
      ],
    );
  }
}

/// Manage > Events: the existing full event editor link plus the two compact
/// creation actions from the web Manage > Events header.
class GuildAdminEventsTab extends StatelessWidget {
  const GuildAdminEventsTab({
    super.key,
    required this.onCreateEvent,
    required this.onCreateTournament,
    this.onOpenEventManagement,
  });

  final VoidCallback onCreateEvent;
  final VoidCallback onCreateTournament;
  final VoidCallback? onOpenEventManagement;

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color accent = isDark ? AppColors.gold : AppColors.goldOnLight;
    return SingleChildScrollView(
      padding: AppSpacing.all24,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 720),
          child: AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Icon(Icons.event, color: accent),
                    const SizedBox(width: AppSpacing.sm + AppSpacing.xxs),
                    const Expanded(
                      child: Text('Events', style: AppTypography.heading16Bold),
                    ),
                  ],
                ),
                const SizedBox(height: AppSpacing.sm),
                Text(
                  'Create and edit events, manage templates, and curate the emoji and sticker library. The full editor keeps every existing field.',
                  style: AppTypography.body13Secondary,
                ),
                const SizedBox(height: AppSpacing.lg),
                Row(
                  children: <Widget>[
                    Expanded(
                      child: AppButton(
                        label: 'Create event',
                        icon: Icons.add,
                        onPressed: onCreateEvent,
                      ),
                    ),
                    const SizedBox(width: AppSpacing.md),
                    Expanded(
                      child: AppButton(
                        label: 'Create tournament',
                        icon: Icons.emoji_events,
                        variant: AppButtonVariant.secondary,
                        onPressed: onCreateTournament,
                      ),
                    ),
                  ],
                ),
                if (onOpenEventManagement != null) ...<Widget>[
                  const SizedBox(height: AppSpacing.md),
                  AppButton(
                    label: 'Open event management',
                    icon: Icons.arrow_forward,
                    variant: AppButtonVariant.outline,
                    onPressed: onOpenEventManagement,
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Manage > Events and Manage > Rewards open the full-screen admin editors
/// that already exist; the section page says what lives there and keeps a
/// single primary action.
class GuildAdminLinkTab extends StatelessWidget {
  const GuildAdminLinkTab({
    super.key,
    required this.title,
    required this.description,
    required this.route,
    required this.actionLabel,
    required this.icon,
  });

  final String title;
  final String description;
  final String route;
  final String actionLabel;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: AppSpacing.all24,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 720),
          child: AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Icon(icon, color: AppColors.gold),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(title, style: AppTypography.heading16Bold),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Text(description, style: AppTypography.body13Secondary),
                const SizedBox(height: 16),
                AppButton(
                  label: actionLabel,
                  icon: Icons.arrow_forward,
                  onPressed: () => context.push(route),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Manage > Codes (read-only). The channel binding is a Discord command;
/// this page shows the real sync state instead of an unsavable switch.
class GuildAdminCodesTab extends StatefulWidget {
  const GuildAdminCodesTab({super.key});

  @override
  State<GuildAdminCodesTab> createState() => _GuildAdminCodesTabState();
}

class _GuildAdminCodesTabState extends State<GuildAdminCodesTab> {
  bool _loading = true;
  int _active = 0;
  bool _stale = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final dynamic res = await ApiClient.instance.get(
        '/api/codes?status=active',
        useCache: false,
      );
      final List<dynamic> codes =
          res is Map && res['codes'] is List ? res['codes'] as List : <dynamic>[];
      if (!mounted) return;
      setState(() {
        _active = codes.length;
        _stale = res is Map && res['stale'] == true;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e is ApiException ? e.message : 'Could not load redeem-code status.';
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_error != null) {
      return Center(
        child: Padding(
          padding: AppSpacing.all24,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              Text(_error!, textAlign: TextAlign.center, style: AppTypography.body13Secondary),
              const SizedBox(height: 12),
              AppButton(
                label: 'Retry',
                variant: AppButtonVariant.secondary,
                onPressed: _load,
              ),
            ],
          ),
        ),
      );
    }
    return SingleChildScrollView(
      padding: AppSpacing.all24,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 720),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Row(
                      children: <Widget>[
                        const Expanded(
                          child: Text('Code auto-post', style: AppTypography.heading16Bold),
                        ),
                        AppBadge(
                          label: _stale ? 'Sync stale' : 'Sync healthy',
                          variant: _stale ? AppBadgeVariant.warning : AppBadgeVariant.success,
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'The channel binding lives in Discord, not in this app. There is no dashboard binding endpoint, so this page never shows a switch that cannot save.',
                      style: AppTypography.body13Secondary,
                    ),
                    const SizedBox(height: 12),
                    Text('$_active active code${_active == 1 ? '' : 's'}', style: AppTypography.bodyMediumDark),
                  ],
                ),
              ),
              const SizedBox(height: AppSpacing.md),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text('Bind a channel', style: AppTypography.heading15Bold),
                    SizedBox(height: 4),
                    Text('Run /exchangecode enable in the text channel that should receive new codes.', style: AppTypography.body13Secondary),
                    SizedBox(height: 12),
                    Text('Check the current binding', style: AppTypography.heading15Bold),
                    SizedBox(height: 4),
                    Text('Run /exchangecode status to see the bound channel and last post.', style: AppTypography.body13Secondary),
                    SizedBox(height: 12),
                    Text('Turn auto-post off', style: AppTypography.heading15Bold),
                    SizedBox(height: 4),
                    Text('Run /exchangecode disable. History is kept.', style: AppTypography.body13Secondary),
                  ],
                ),
              ),
              const SizedBox(height: AppSpacing.md),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  AppButton(
                    label: 'Refresh status',
                    variant: AppButtonVariant.secondary,
                    onPressed: _load,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Manage > Settings: prefix, language, welcome copy, leave/log channels
/// and the server-wide Groq key. The key is rendered masked-only.
class GuildAdminSettingsTab extends StatelessWidget {
  const GuildAdminSettingsTab({
    super.key,
    required this.guildConfig,
    required this.prefixController,
    required this.languageController,
    required this.welcomeController,
    required this.leaveChannelController,
    required this.logChannelController,
    required this.groqKeyController,
    required this.onSave,
    required this.onClearKey,
    this.isSaving = false,
  });

  final Map<String, dynamic> guildConfig;
  final TextEditingController prefixController;
  final TextEditingController languageController;
  final TextEditingController welcomeController;
  final TextEditingController leaveChannelController;
  final TextEditingController logChannelController;
  final TextEditingController groqKeyController;
  final bool isSaving;
  final VoidCallback onSave;
  final VoidCallback onClearKey;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: AppSpacing.all24,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 720),
          child: AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                const Text('Server settings', style: AppTypography.heading16Bold),
                const SizedBox(height: 6),
                Text(
                  'These values are sent with the server settings payload. Channels are IDs from Discord.',
                  style: AppTypography.body13Secondary,
                ),
                const SizedBox(height: 16),
                TextField(
                  controller: prefixController,
                  decoration: const InputDecoration(labelText: 'Command prefix', hintText: '!'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: languageController,
                  decoration: const InputDecoration(labelText: 'Language code', hintText: 'en'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: welcomeController,
                  decoration: const InputDecoration(
                    labelText: 'Welcome message',
                    hintText: 'Welcome {user} to the server!',
                  ),
                  maxLines: 2,
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: leaveChannelController,
                  decoration: const InputDecoration(
                    labelText: 'Leave notice channel ID',
                    hintText: 'Optional channel ID',
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: logChannelController,
                  decoration: const InputDecoration(
                    labelText: 'Log channel ID',
                    hintText: 'Optional channel ID',
                  ),
                ),
                const SizedBox(height: 16),
                const Divider(),
                const Text('Server AI configuration', style: AppTypography.heading15Bold),
                const SizedBox(height: 8),
                if (guildConfig['groq_api_key_set'] == true)
                  Text(
                    'Stored key: ${GuildAdminParsers.storedKeyHint(guildConfig)}. Leave blank to keep it.',
                    style: AppTypography.caption12,
                  ),
                TextField(
                  controller: groqKeyController,
                  obscureText: true,
                  decoration: const InputDecoration(
                    labelText: 'Server-wide Groq API key',
                    hintText: 'gsk_...',
                  ),
                ),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: <Widget>[
                    AppButton(
                      label: 'Save settings',
                      icon: Icons.save,
                      isLoading: isSaving,
                      onPressed: isSaving ? null : onSave,
                    ),
                    if (guildConfig['groq_api_key_set'] == true)
                      AppButton(
                        label: 'Remove stored key',
                        icon: Icons.delete_outline,
                        variant: AppButtonVariant.outline,
                        onPressed: onClearKey,
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
