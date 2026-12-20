import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/profile_model.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_text_field.dart';
import '../../widgets/skeleton_loader.dart';
import 'edit_nameplate_dialog.dart';
import 'wuxia_nameplate_card.dart';
import '../../core/theme/app_typography.dart';
import '../me/me_section_tabs.dart';

class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  ProfileModel? _profile;
  bool _isLoading = true;
  String? _errorMessage;
  bool _promptedForIgn = false;

  String? _selectedDuration;
  final TextEditingController _vacReasonCtrl = TextEditingController();
  bool _isVacationPrivate = false;
  bool _isSubmittingVacation = false;

  List<Map<String, dynamic>> _myGuilds = const [];
  String? _resolvedMainGuildId;
  String? _requestingGuildId;

  final List<String> _durationOptions = const [
    '1 day',
    '2 days',
    '3 days',
    '4 days',
    '5 days',
    '6 days',
    '1 week',
    '10 days',
    '2 weeks',
    '3 weeks',
    '4 weeks',
  ];

  @override
  void initState() {
    super.initState();
    _fetchProfile();
  }

  @override
  void dispose() {
    _vacReasonCtrl.dispose();
    super.dispose();
  }

  Future<void> _fetchProfile() async {
    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });

    try {
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.userProfile);
      if (res != null && mounted) {
        final Map<String, dynamic> data = res as Map<String, dynamic>;
        final ProfileModel prof = ProfileModel.fromJson(data);
        setState(() {
          _profile = prof;
          _isLoading = false;
        });
        unawaited(AuthController.instance.refreshUser());

        await _fetchMyGuilds();

        if (!_promptedForIgn && prof.gameUsername.trim().isEmpty) {
          _promptedForIgn = true;
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (mounted) {
              _showFirstTimeIgnDialog();
            }
          });
        }
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _errorMessage = e.toString();
          _isLoading = false;
        });
      }
    }
  }

  Future<void> _fetchMyGuilds() async {
    try {
      final dynamic res = await ApiClient.instance
          .get('/api/guild-rewards/my-guilds', useCache: false);
      if (!mounted || res is! Map) return;
      final List<dynamic> raw = (res['guilds'] as List<dynamic>?) ?? const [];
      final List<Map<String, dynamic>> guilds = raw
          .whereType<Map>()
          .map((g) => Map<String, dynamic>.from(g))
          .toList();
      setState(() {
        _myGuilds = guilds;
        _resolvedMainGuildId = res['resolvedMainGuildId']?.toString();
      });
    } catch (e) {
      debugPrint(e.toString());
    }
  }

  Map<String, dynamic>? _resolveMainGuild() {
    final List<Map<String, dynamic>> approved =
        _myGuilds.where((g) => g['approved'] == true).toList();
    if (approved.isEmpty) return null;
    for (final Map<String, dynamic> g in approved) {
      if (g['id']?.toString() == _resolvedMainGuildId) return g;
    }
    return approved.first;
  }

  Future<void> _requestGuildMembership(String guildId) async {
    setState(() => _requestingGuildId = guildId);
    try {
      await ApiClient.instance.post(
        '/api/guilds/$guildId/activity/membership/request',
        body: const <String, dynamic>{},
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content:
                  Text('Request sent. A server admin needs to accept you.')),
        );
      }
      await _fetchMyGuilds();
    } catch (e) {
      debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not send the guild request.')),
        );
      }
    } finally {
      if (mounted) setState(() => _requestingGuildId = null);
    }
  }

  Future<void> _setMainGuild(String guildId) async {
    try {
      await ApiClient.instance.post(
        '/api/guild-rewards/main-guild',
        body: <String, dynamic>{'guildId': guildId},
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Main guild tag saved.')),
        );
      }
      await _fetchMyGuilds();
    } catch (e) {
      debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not save your main guild.')),
        );
      }
    }
  }

  // Kept for reference; the guild card now lives in Me > My guild (M2).
  // ignore: unused_element
  Widget _buildGuildCard() {
    final Map<String, dynamic>? mainGuild = _resolveMainGuild();
    final List<Map<String, dynamic>> approved =
        _myGuilds.where((g) => g['approved'] == true).toList();
    final List<Map<String, dynamic>> joinable = _myGuilds
        .where((g) => g['joined'] == true && g['approved'] != true)
        .toList();

    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Row(
            children: [
              Icon(Icons.shield_outlined, size: 20, color: AppColors.gold),
              SizedBox(width: 8),
              Text(
                'Guild',
                style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.bold,
                    color: AppColors.onAccentLight),
              ),
            ],
          ),
          const SizedBox(height: 16),
          if (mainGuild != null)
            Container(
              padding: AppSpacing.h12v8,
              decoration: BoxDecoration(
                color: AppColors.gold.withValues(alpha: 0.1),
                borderRadius: BorderRadius.circular(10),
                border:
                    Border.all(color: AppColors.gold.withValues(alpha: 0.45)),
              ),
              child: Row(
                children: [
                  const Icon(Icons.shield,
                      size: 16, color: AppColors.goldLight),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      mainGuild['name']?.toString() ?? 'Guild',
                      style: const TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.bold,
                          color: AppColors.goldLight),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  const Text(
                    'APPROVED',
                    style: TextStyle(
                        fontSize: 10,
                        fontWeight: FontWeight.w800,
                        letterSpacing: 0.6,
                        color: AppColors.gold),
                  ),
                ],
              ),
            )
          else
            const Text(
              'You are not an accepted guild member yet.',
              style: AppTypography.body13Secondary,
            ),
          if (approved.length > 1) ...[
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: mainGuild?['id']?.toString(),
              isExpanded: true,
              dropdownColor: AppColors.darkSurface,
              decoration: const InputDecoration(
                labelText: 'Main guild tag',
                prefixIcon:
                    Icon(Icons.star_outline, color: AppColors.gold, size: 18),
                border: OutlineInputBorder(),
              ),
              items: approved
                  .map((g) => DropdownMenuItem<String>(
                        value: g['id']?.toString(),
                        child: Text(g['name']?.toString() ?? 'Guild'),
                      ))
                  .toList(),
              onChanged: _requestingGuildId != null
                  ? null
                  : (value) {
                      if (value != null) _setMainGuild(value);
                    },
            ),
          ],
          if (joinable.isNotEmpty) ...[
            const SizedBox(height: 8),
            ...joinable.map(_guildRequestRow),
          ] else if (mainGuild == null) ...[
            const SizedBox(height: 10),
            const Text(
              'Join a MoonStomper Discord server first, then request guild membership here or from Guild Rewards.',
              style: AppTypography.caption12,
            ),
          ],
        ],
      ),
    );
  }

  Widget _guildRequestRow(Map<String, dynamic> guild) {
    final String guildId = guild['id']?.toString() ?? '';
    final String status = guild['membershipStatus']?.toString() ?? 'none';
    final bool pending = status == 'pending';
    final String label = pending
        ? 'Waiting'
        : status == 'rejected'
            ? 'Ask again'
            : 'Request to join';
    final String hint = pending
        ? 'Waiting for a server admin to review your request.'
        : status == 'rejected'
            ? 'Your last request was declined. You can ask again.'
            : 'Ask the server admin to accept you for guild rewards.';
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  guild['name']?.toString() ?? guildId,
                  style: const TextStyle(
                      fontSize: 13.5,
                      fontWeight: FontWeight.bold,
                      color: AppColors.textPrimaryDark),
                  overflow: TextOverflow.ellipsis,
                ),
                const SizedBox(height: 2),
                Text(hint, style: AppTypography.caption12),
              ],
            ),
          ),
          const SizedBox(width: 10),
          OutlinedButton(
            onPressed: pending || _requestingGuildId != null
                ? null
                : () => _requestGuildMembership(guildId),
            style: OutlinedButton.styleFrom(
              foregroundColor: AppColors.gold,
              side: const BorderSide(color: AppColors.gold),
              padding: AppSpacing.h12v8,
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(8)),
            ),
            child: Text(_requestingGuildId == guildId ? 'Sending...' : label),
          ),
        ],
      ),
    );
  }

  void _showFirstTimeIgnDialog() {
    final AuthController auth = AuthController.instance;
    final String discordName = auth.user?.username ?? '';
    final TextEditingController customIgnCtrl = TextEditingController();

    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (ctx) {
        return AlertDialog(
          backgroundColor: AppColors.darkSurface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
            side: const BorderSide(color: AppColors.gold, width: 1.5),
          ),
          title: const Row(
            children: [
              Icon(Icons.badge, color: AppColors.gold, size: 24),
              SizedBox(width: 10),
              Text(
                'Set your IGN first',
                style: AppTypography.heading18Bold,
              ),
            ],
          ),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'You must have an In-Game Name before you can access your Wanderer Nameplate.',
                style: AppTypography.body13Secondary,
              ),
              const SizedBox(height: 18),
              ElevatedButton.icon(
                icon: const Icon(Icons.discord, size: 18),
                label: Text('Use Discord Username ($discordName)'),
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppColors.gold,
                  foregroundColor: AppColors.onAccent,
                  padding: AppSpacing.v12,
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(8)),
                ),
                onPressed: () async {
                  if (discordName.isEmpty) return;
                  Navigator.pop(ctx);
                  await _saveIgn(discordName);
                },
              ),
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 14),
                child: Row(
                  children: [
                    Expanded(child: Divider(color: AppColors.darkBorder)),
                    Padding(
                      padding: AppSpacing.h12,
                      child: Text('OR',
                          style: TextStyle(
                              fontSize: 11,
                              color: AppColors.textMutedDark,
                              fontWeight: FontWeight.bold)),
                    ),
                    Expanded(child: Divider(color: AppColors.darkBorder)),
                  ],
                ),
              ),
              AppTextField(
                label: 'Custom In-Game Name (IGN)',
                hint: 'Enter Custom IGN...',
                controller: customIgnCtrl,
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Later', style: AppTypography.mutedText),
            ),
            ElevatedButton(
              style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.darkCardHover,
                foregroundColor: AppColors.gold,
                side: const BorderSide(color: AppColors.gold),
              ),
              onPressed: () async {
                final String ign = customIgnCtrl.text.trim();
                if (ign.isEmpty) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text('IGN cannot be empty')),
                  );
                  return;
                }
                Navigator.pop(ctx);
                await _saveIgn(ign);
              },
              child: const Text('Save Custom IGN'),
            ),
          ],
        );
      },
    );
  }

  Future<void> _saveIgn(String ign) async {
    setState(() => _isLoading = true);
    try {
      await ApiClient.instance.post(
        ApiEndpoints.userProfileUpdate,
        body: <String, dynamic>{'game_username': ign},
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('In-game name saved.')),
        );
      }
      await _fetchProfile();
    } catch (e) {
      debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to set IGN. Try again.')),
        );
        setState(() => _isLoading = false);
      }
    }
  }

  void _showEditProfileDialog() {
    if (_profile == null) return;
    showDialog(
      context: context,
      builder: (ctx) => EditNameplateDialog(
        profile: _profile!,
        onSaved: _fetchProfile,
      ),
    );
  }

  Future<void> _endVacation() async {
    final bool? confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppColors.darkSurface,
        title: const Text('End leave early?'),
        content: const Text(
            'Are you ready to return to active martial guild duties?'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: AppColors.crimson),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('End leave',
                style: TextStyle(color: AppColors.onAccentLight)),
          ),
        ],
      ),
    );

    if (confirm != true) return;

    setState(() => _isLoading = true);
    try {
      final dynamic res =
          await ApiClient.instance.post(ApiEndpoints.userVacationEnd);
      final String msg = (res is Map && res['message'] != null)
          ? res['message'].toString()
          : 'Leave ended. Welcome back.';
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(msg)));
      }
      await _fetchProfile();
    } catch (e) {
      debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text('Failed to end vacation. Try again.')));
        setState(() => _isLoading = false);
      }
    }
  }

  void _showExtendVacationDialog() {
    final TextEditingController durationCtrl = TextEditingController();

    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppColors.darkSurface,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        title: const Text('Extend leave'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'How much longer do you need?',
              style: AppTypography.body13Secondary,
            ),
            const SizedBox(height: 12),
            AppTextField(
              label: 'Extension Duration',
              hint: 'e.g., 2d, 1w, 5 days',
              controller: durationCtrl,
            ),
          ],
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.gold,
                foregroundColor: AppColors.onAccent),
            onPressed: () async {
              final String dur = durationCtrl.text.trim();
              if (dur.isEmpty) return;
              Navigator.pop(ctx);
              setState(() => _isLoading = true);
              try {
                final dynamic res = await ApiClient.instance.post(
                  ApiEndpoints.userVacationExtend,
                  body: <String, dynamic>{'duration': dur},
                );
                final String msg = (res is Map && res['message'] != null)
                    ? res['message'].toString()
                    : 'Leave extended.';
                if (mounted) {
                  ScaffoldMessenger.of(context)
                      .showSnackBar(SnackBar(content: Text(msg)));
                }
                await _fetchProfile();
              } catch (e) {
                debugPrint(e.toString());
                if (mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(SnackBar(
                      content: Text('Failed to extend vacation. Try again.')));
                  setState(() => _isLoading = false);
                }
              }
            },
            child: const Text('Extend'),
          ),
        ],
      ),
    );
  }

  Future<void> _submitVacation() async {
    if (_selectedDuration == null || _selectedDuration!.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Please select a vacation duration')),
      );
      return;
    }

    setState(() => _isSubmittingVacation = true);
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.userVacationStart,
        body: <String, dynamic>{
          'duration': _selectedDuration,
          'reason': _vacReasonCtrl.text.trim(),
          'isPrivate': _isVacationPrivate,
        },
      );
      final String msg = (res is Map && res['message'] != null)
          ? res['message'].toString()
          : 'Leave recorded.';
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(msg)));
      }
      _vacReasonCtrl.clear();
      _selectedDuration = null;
      _isVacationPrivate = false;
      await _fetchProfile();
    } catch (e) {
      debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text('Failed to file vacation. Try again.')));
      }
    } finally {
      if (mounted) setState(() => _isSubmittingVacation = false);
    }
  }

  Widget _buildMeLinksCard(String guildName) {
    return AppCard(
      child: Column(
        children: <Widget>[
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.groups_outlined, color: AppColors.gold),
            title: const Text('My guild and rewards'),
            subtitle: Text(
              guildName.isNotEmpty
                  ? guildName
                  : 'Current guild, points and join requests',
              style: AppTypography.caption12Muted,
            ),
            trailing: const Icon(Icons.chevron_right, size: 18),
            onTap: () => context.go('/me/guild'),
          ),
          const Divider(height: 1),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading:
                const Icon(Icons.notifications_outlined, color: AppColors.gold),
            title: const Text('Notifications'),
            subtitle: const Text('Inbox, quiet hours and categories',
                style: AppTypography.caption12Muted),
            trailing: const Icon(Icons.chevron_right, size: 18),
            onTap: () => context.go('/me/notifications'),
          ),
          const Divider(height: 1),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.settings_outlined, color: AppColors.gold),
            title: const Text('Settings'),
            subtitle: const Text('Appearance, offline data and devices',
                style: AppTypography.caption12Muted),
            trailing: const Icon(Icons.chevron_right, size: 18),
            onTap: () => context.go('/me/settings'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    const Widget tabsRow = Padding(
      padding: EdgeInsets.fromLTRB(16, 16, 16, 0),
      child: MeSectionTabs(
        current: MeSection.profile,
        padding: EdgeInsets.zero,
      ),
    );
    if (_isLoading && _profile == null) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: const <Widget>[
          tabsRow,
          Expanded(
            child: Center(
              child: Padding(
                padding: EdgeInsets.all(32.0),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    SkeletonLoader(width: 100, height: 100, borderRadius: 50),
                    SizedBox(height: 16),
                    SkeletonLoader(width: 200, height: 24),
                    SizedBox(height: 12),
                    SkeletonLoader(width: double.infinity, height: 16),
                  ],
                ),
              ),
            ),
          ),
        ],
      );
    }

    final AuthController auth = AuthController.instance;
    final ProfileModel profile = _profile ??
        ProfileModel(
          userId: auth.user?.userId ?? '',
          gameUsername: auth.user?.username ?? 'Celestial Wanderer',
          sect: 'Wanderer',
          level: 60,
          primaryWeapon: 'Sword',
          secondaryWeapon: 'Mo Blade',
          bio: 'Wanderer roaming the martial realms of Where Winds Meet.',
        );

    final VacationStatus vac = profile.vacation;
    final LeaveStatus leave = profile.leave;
    final Map<String, dynamic>? mainGuild = _resolveMainGuild();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        tabsRow,
        Expanded(
          child: RefreshIndicator(
            onRefresh: _fetchProfile,
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 24),
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 880),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const SizedBox(height: 8),
                      if (_errorMessage != null) ...[
                        Container(
                          padding: AppSpacing.h14v10,
                          margin: AppSpacing.bottom16,
                          decoration: BoxDecoration(
                            color: AppColors.goldGlow,
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(
                                color: AppColors.gold.withValues(alpha: 0.5)),
                          ),
                          child: Row(
                            children: [
                              const Icon(Icons.info_outline,
                                  size: 16, color: AppColors.gold),
                              const SizedBox(width: 10),
                              const Expanded(
                                child: Text(
                                  'Using cached local profile. Connect to server to sync cloud changes.',
                                  style: TextStyle(
                                      fontSize: 12.5, color: AppColors.gold),
                                ),
                              ),
                              TextButton(
                                onPressed: _fetchProfile,
                                child: const Text('Retry Sync',
                                    style: AppTypography.caption12),
                              ),
                            ],
                          ),
                        ),
                      ],
                      WuxiaNameplateCard(
                        profile: profile,
                        username: auth.user?.username ?? 'wanderer',
                        isSelf: true,
                        onEdit: _showEditProfileDialog,
                        guildTag: mainGuild?['name']?.toString(),
                      ),
                      const SizedBox(height: 24),
                      _buildMeLinksCard(mainGuild?['name']?.toString() ?? ''),
                      const SizedBox(height: 24),
                      AppCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Row(
                              children: [
                                Icon(Icons.beach_access,
                                    size: 20, color: AppColors.gold),
                                SizedBox(width: 8),
                                Flexible(
                                  child: Text(
                                    'Leave management',
                                    style: TextStyle(
                                        fontSize: 16,
                                        fontWeight: FontWeight.bold,
                                        color: AppColors.onAccentLight),
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 16),
                            if (vac.isOnVacation) ...[
                              Container(
                                padding: AppSpacing.all16,
                                decoration: BoxDecoration(
                                  color: AppColors.crimsonGlow,
                                  borderRadius: BorderRadius.circular(10),
                                  border: Border.all(
                                      color: AppColors.crimson
                                          .withValues(alpha: 0.6)),
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    const Row(
                                      children: [
                                        Icon(Icons.beach_access,
                                            size: 18, color: AppColors.crimson),
                                        SizedBox(width: 8),
                                        Text(
                                          'Currently on leave',
                                          style: TextStyle(
                                              fontWeight: FontWeight.bold,
                                              color: AppColors.crimson,
                                              fontSize: 14),
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 8),
                                    Text(
                                      'Ends: ${vac.endDateFormatted}  •  ${vac.durationRaw.isNotEmpty ? vac.durationRaw : ""}',
                                      style: AppTypography.body13Primary,
                                    ),
                                    const SizedBox(height: 4),
                                    Text(
                                      vac.isPrivate
                                          ? 'Reason: Private'
                                          : (vac.reason.isNotEmpty
                                              ? 'Reason: ${vac.reason}'
                                              : 'Reason: None provided'),
                                      style: const TextStyle(
                                          fontSize: 12,
                                          color: AppColors.textSecondaryDark,
                                          fontStyle: FontStyle.italic),
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(height: 14),
                              Wrap(
                                spacing: 12,
                                runSpacing: 8,
                                children: [
                                  ElevatedButton.icon(
                                    icon: const Icon(Icons.login, size: 16),
                                    label: const Text('End leave and return'),
                                    style: ElevatedButton.styleFrom(
                                      backgroundColor: AppColors.crimson,
                                      foregroundColor: AppColors.onAccentLight,
                                      padding: AppSpacing.h16v12,
                                      shape: RoundedRectangleBorder(
                                          borderRadius:
                                              BorderRadius.circular(8)),
                                    ),
                                    onPressed: _endVacation,
                                  ),
                                  OutlinedButton.icon(
                                    icon:
                                        const Icon(Icons.access_time, size: 16),
                                    label: const Text('Extend leave'),
                                    style: OutlinedButton.styleFrom(
                                      foregroundColor: AppColors.gold,
                                      side: const BorderSide(
                                          color: AppColors.gold),
                                      padding: AppSpacing.h16v12,
                                      shape: RoundedRectangleBorder(
                                          borderRadius:
                                              BorderRadius.circular(8)),
                                    ),
                                    onPressed: _showExtendVacationDialog,
                                  ),
                                ],
                              ),
                            ] else if (leave.isOnLeave) ...[
                              Container(
                                padding: AppSpacing.all16,
                                decoration: BoxDecoration(
                                  color: AppColors.azureGlow,
                                  borderRadius: BorderRadius.circular(10),
                                  border: Border.all(
                                      color: AppColors.azure
                                          .withValues(alpha: 0.6)),
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    const Row(
                                      children: [
                                        Icon(Icons.assignment_ind,
                                            size: 18, color: AppColors.azure),
                                        SizedBox(width: 8),
                                        Text(
                                          'Currently on Leave of Absence',
                                          style: TextStyle(
                                              fontWeight: FontWeight.bold,
                                              color: AppColors.azure,
                                              fontSize: 14),
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 8),
                                    Text(
                                      'Scheduled Return: ${leave.returnDate.isNotEmpty ? leave.returnDate : "—"}',
                                      style: AppTypography.body13Primary,
                                    ),
                                    const SizedBox(height: 4),
                                    Text(
                                      leave.reason.isNotEmpty
                                          ? 'Reason: ${leave.reason}'
                                          : 'Reason: None provided',
                                      style: const TextStyle(
                                          fontSize: 12,
                                          color: AppColors.textSecondaryDark,
                                          fontStyle: FontStyle.italic),
                                    ),
                                  ],
                                ),
                              ),
                            ] else ...[
                              Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  DropdownButtonFormField<String>(
                                    initialValue: _selectedDuration,
                                    isExpanded: true,
                                    dropdownColor: AppColors.darkSurface,
                                    decoration: const InputDecoration(
                                      labelText: 'Duration',
                                      prefixIcon: Icon(Icons.calendar_month,
                                          color: AppColors.gold, size: 18),
                                      border: OutlineInputBorder(),
                                    ),
                                    hint: const Text('Select duration...',
                                        style: AppTypography.mutedText),
                                    items: _durationOptions
                                        .map((d) => DropdownMenuItem(
                                            value: d, child: Text(d)))
                                        .toList(),
                                    onChanged: (val) =>
                                        setState(() => _selectedDuration = val),
                                  ),
                                  const SizedBox(height: 12),
                                  AppTextField(
                                    label: 'Reason',
                                    hint: 'Why are you going on vacation?',
                                    controller: _vacReasonCtrl,
                                  ),
                                  const SizedBox(height: 10),
                                  Row(
                                    children: [
                                      Checkbox(
                                        value: _isVacationPrivate,
                                        activeColor: AppColors.gold,
                                        checkColor: AppColors.onAccent,
                                        onChanged: (val) => setState(() =>
                                            _isVacationPrivate = val ?? false),
                                      ),
                                      const Icon(Icons.lock,
                                          size: 14,
                                          color: AppColors.textSecondaryDark),
                                      const SizedBox(width: 4),
                                      const Flexible(
                                        child: Text(
                                          'Keep reason private (guild leaders see time only)',
                                          style: TextStyle(
                                              fontSize: 12.5,
                                              color:
                                                  AppColors.textSecondaryDark),
                                        ),
                                      ),
                                    ],
                                  ),
                                  const SizedBox(height: 14),
                                  AppButton(
                                    label: _isSubmittingVacation
                                        ? 'Filing...'
                                        : 'Record leave',
                                    variant: AppButtonVariant.primary,
                                    onPressed: _isSubmittingVacation
                                        ? null
                                        : _submitVacation,
                                  ),
                                ],
                              ),
                            ],
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}
