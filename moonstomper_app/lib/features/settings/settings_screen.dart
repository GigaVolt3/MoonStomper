import 'dart:io';

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/cache/cache_database.dart';
import '../../core/cache/sync_service.dart';
import '../../core/storage/local_storage.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_typography.dart';
import '../../core/utils/responsive.dart';
import '../../state/auth_controller.dart';
import '../wiki/wiki_offline_cache.dart';
import '../../state/theme_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import 'settings_logic.dart';
import 'settings_widgets.dart';

/// M5: one Settings list. Appearance, a Notifications link, Chat
/// translation, Data and offline, Account and devices. Updates have their
/// own page (/me/updates). Owner
/// storage stays in Admin but remains reachable for owners.
class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  final CacheDatabase _cacheDb = CacheDatabase.instance;

  int _cacheSize = 0;
  bool _isClearingCache = false;
  bool _isManualSyncing = false;
  bool _startMinimized = false;

  bool _quickMaster = true;
  bool _quickInApp = true;
  bool _quickSound = true;
  bool _quickDnd = false;

  Map<String, String> _translateLangs = <String, String>{
    'en': 'English',
    'zh': 'Chinese (Simplified)',
  };
  String _translateTo = 'en';
  String _translateOut = '';
  bool _autoTranslate = false;

  @override
  void initState() {
    super.initState();
    _loadCacheStats();
    _loadQuickNotificationSettings();
    _loadTranslateLangs();
    _startMinimized = LocalStorage.instance.getBool('start_minimized') ?? false;
    _translateTo = LocalStorage.instance.getString('chat_translate_to') ?? 'en';
    _translateOut = LocalStorage.instance.getString('chat_translate_out') ?? '';
    _autoTranslate =
        LocalStorage.instance.getBool('chat_translate_auto') ?? false;
  }

  Future<void> _loadTranslateLangs() async {
    try {
      final dynamic res = await ApiClient.instance
          .get('/api/beta/translate/langs', useCache: false);
      if (res is Map && res['langs'] is Map && mounted) {
        final Map<String, String> langs = (res['langs'] as Map).map(
            (Object? key, Object? value) =>
                MapEntry(key.toString(), value.toString()));
        langs.remove('iw');
        if (langs.isNotEmpty) {
          setState(() {
            _translateLangs = langs;
            if (_translateTo.isNotEmpty &&
                !_translateLangs.containsKey(_translateTo)) {
              _translateTo = _translateLangs.keys.first;
            }
            if (_translateOut.isNotEmpty &&
                !_translateLangs.containsKey(_translateOut)) {
              _translateOut = '';
            }
          });
        }
      }
    } catch (_) {}
  }

  Future<void> _loadQuickNotificationSettings() async {
    try {
      final dynamic res = await ApiClient.instance
          .get(ApiEndpoints.notificationsSettings, useCache: false);
      if (res is Map<String, dynamic> && mounted) {
        final QuickNotificationSettings q = parseQuickNotificationSettings(res);
        setState(() {
          _quickMaster = q.master;
          _quickInApp = q.inApp;
          _quickSound = q.sound;
          _quickDnd = q.dnd;
        });
      }
    } catch (_) {}
  }

  /// Saves run one after another: two quick taps used to race, and the older
  /// answer could undo the newer choice.
  Future<void> _quickSaves = Future<void>.value();

  Future<void> _updateQuickNotificationSetting(String key, bool value) =>
      _quickSaves =
          _quickSaves.then((_) => _saveQuickNotificationSetting(key, value));

  Future<void> _saveQuickNotificationSetting(String key, bool value) async {
    final bool oldMaster = _quickMaster;
    final bool oldInApp = _quickInApp;
    final bool oldSound = _quickSound;
    final bool oldDnd = _quickDnd;
    setState(() {
      if (key == 'masterEnabled') _quickMaster = value;
      if (key == 'inAppEnabled') _quickInApp = value;
      if (key == 'soundEnabled') _quickSound = value;
      if (key == 'dnd') _quickDnd = value;
    });
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.notificationsSettings,
        body: buildQuickNotificationPayload(
          master: _quickMaster,
          inApp: _quickInApp,
          sound: _quickSound,
          dnd: _quickDnd,
        ),
      );
      if (res is Map<String, dynamic> && res['error'] != null) {
        throw Exception(res['error'].toString());
      }
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _quickMaster = oldMaster;
        _quickInApp = oldInApp;
        _quickSound = oldSound;
        _quickDnd = oldDnd;
      });
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          content: Text('Could not save notification setting. Try again.')));
    }
  }

  Future<void> _loadCacheStats() async {
    await _cacheDb.init();
    if (mounted) {
      setState(() {
        _cacheSize = _cacheDb.getCacheSizeBytes();
      });
    }
  }

  Future<void> _clearCache(String type) async {
    if (type == 'all') {
      final bool? ok = await showDialog<bool>(
        context: context,
        builder: (BuildContext ctx) => AlertDialog(
          title: const Text('Clear all saved data?'),
          content: const Text(
              'Messages, guides, drafts and images stored on this device are removed. Drafts that were not published cannot be restored.'),
          actions: <Widget>[
            TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: const Text('Cancel')),
            TextButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: const Text('Clear all')),
          ],
        ),
      );
      if (ok != true) return;
    }
    setState(() => _isClearingCache = true);
    try {
      if (type == 'messages') {
        await _cacheDb.clearMessageCache();
      } else if (type == 'wiki') {
        await _cacheDb.clearWikiCache();
        await WikiOfflineCache.clear();
      } else {
        await _cacheDb.clearAllCache();
        await WikiOfflineCache.clear();
      }
      await _loadCacheStats();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Saved data cleared.')),
        );
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text('Could not clear the saved data. Try again.')),
        );
      }
    } finally {
      if (mounted) setState(() => _isClearingCache = false);
    }
  }

  Future<void> _manualSyncNow() async {
    setState(() => _isManualSyncing = true);
    try {
      await SyncService.instance.syncWikiPages(throwOnError: true);
      await SyncService.instance.processOutbox(throwOnError: true);
      await _loadCacheStats();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Everything is up to date.')),
        );
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text(
                  'Could not update. Check your connection and try again.')),
        );
      }
    } finally {
      if (mounted) setState(() => _isManualSyncing = false);
    }
  }

  String _sizeLabel() {
    if (_cacheSize <= 0) return 'Empty';
    if (_cacheSize < 1024 * 1024)
      return '${(_cacheSize / 1024).toStringAsFixed(1)} KB';
    return '${(_cacheSize / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  Widget _sectionCard(String title, List<Widget> children, {String? trailing}) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: AppCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Row(
              children: <Widget>[
                Expanded(
                  child: Text(title, style: AppTypography.heading16Bold),
                ),
                if (trailing != null)
                  Text(trailing, style: AppTypography.caption12Muted),
              ],
            ),
            const SizedBox(height: 10),
            ...children,
          ],
        ),
      ),
    );
  }

  Widget _linkRow({
    required IconData icon,
    required String title,
    required String subtitle,
    required VoidCallback onTap,
    String? badge,
    bool danger = false,
  }) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: AppCard(
        onTap: onTap,
        semanticLabel: title,
        child: Row(
          children: <Widget>[
            Icon(icon,
                size: 20, color: danger ? AppColors.crimson : AppColors.gold),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(title,
                      style: const TextStyle(
                          fontSize: 14, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 2),
                  Text(subtitle,
                      style: AppTypography.caption12Muted,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis),
                ],
              ),
            ),
            if (badge != null)
              AppBadge(label: badge, variant: AppBadgeVariant.info),
            Icon(Icons.chevron_right, size: 18, color: AppColors.textMuted),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    // Icons would push the labels into breaking inside words.
    final bool largeText = MediaQuery.textScalerOf(context).scale(10) > 13;
    final ThemeController theme = ThemeController.instance;

    return ListView(
      padding: EdgeInsets.symmetric(
          horizontal: Responsive.isCompact(context) ? 16 : 24, vertical: 20),
      children: <Widget>[
        _sectionCard('Appearance', <Widget>[
          SegmentedButton<ThemeMode>(
            showSelectedIcon: !largeText,
            style: largeText
                ? SegmentedButton.styleFrom(padding: EdgeInsets.zero)
                : null,
            segments: <ButtonSegment<ThemeMode>>[
              ButtonSegment<ThemeMode>(
                  value: ThemeMode.light,
                  label: const Text('Light'),
                  icon: largeText
                      ? null
                      : const Icon(Icons.light_mode, size: 16)),
              ButtonSegment<ThemeMode>(
                  value: ThemeMode.dark,
                  label: const Text('Dark'),
                  icon: largeText
                      ? null
                      : const Icon(Icons.dark_mode, size: 16)),
              ButtonSegment<ThemeMode>(
                  value: ThemeMode.system,
                  label: const Text('System'),
                  icon: largeText
                      ? null
                      : const Icon(Icons.brightness_auto, size: 16)),
            ],
            selected: <ThemeMode>{theme.themeMode},
            onSelectionChanged: (Set<ThemeMode> value) =>
                theme.setThemeMode(value.first),
          ),
          const SizedBox(height: 6),
          Text('System follows your phone or computer setting.',
              style: AppTypography.caption12Muted),
        ]),
        _sectionCard('Notifications', <Widget>[
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Enable all notifications'),
            subtitle: const Text('Turns every alert on or off.'),
            value: _quickMaster,
            onChanged: (bool v) =>
                _updateQuickNotificationSetting('masterEnabled', v),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('In-app banners'),
            value: _quickInApp,
            onChanged: _quickMaster
                ? (bool v) => _updateQuickNotificationSetting('inAppEnabled', v)
                : null,
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Sound'),
            value: _quickSound,
            onChanged: _quickMaster
                ? (bool v) => _updateQuickNotificationSetting('soundEnabled', v)
                : null,
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Do not disturb'),
            value: _quickDnd,
            onChanged: (bool v) => _updateQuickNotificationSetting('dnd', v),
          ),
          _linkRow(
            icon: Icons.tune,
            title: 'Notification settings',
            subtitle: 'Quiet hours, categories, channels and voice overlay',
            onTap: () => context.go('/me/notifications'),
          ),
        ]),
        _sectionCard('Chat translation', <Widget>[
          DropdownButtonFormField<String>(
            initialValue: _translateLangs.containsKey(_translateTo) ||
                    _translateTo.isEmpty
                ? _translateTo
                : _translateLangs.keys.first,
            isExpanded: true,
            decoration: const InputDecoration(
              labelText: 'Translate incoming messages to',
              border: OutlineInputBorder(),
            ),
            items: <DropdownMenuItem<String>>[
              const DropdownMenuItem<String>(value: '', child: Text('Off')),
              ..._translateLangs.entries.map(
                  (MapEntry<String, String> entry) => DropdownMenuItem<String>(
                        value: entry.key,
                        child: Text(entry.value),
                      )),
            ],
            onChanged: (String? value) {
              if (value == null) return;
              setState(() => _translateTo = value);
              LocalStorage.instance.setString('chat_translate_to', value);
              ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
                  content: Text('Chat translation language saved.')));
            },
          ),
          const SizedBox(height: 10),
          DropdownButtonFormField<String>(
            initialValue: _translateLangs.containsKey(_translateOut) ||
                    _translateOut.isEmpty
                ? _translateOut
                : '',
            isExpanded: true,
            decoration: const InputDecoration(
              labelText: 'Send my messages translated to',
              border: OutlineInputBorder(),
            ),
            items: <DropdownMenuItem<String>>[
              const DropdownMenuItem<String>(value: '', child: Text('Off')),
              ..._translateLangs.entries.map(
                  (MapEntry<String, String> entry) => DropdownMenuItem<String>(
                        value: entry.key,
                        child: Text(entry.value),
                      )),
            ],
            onChanged: (String? value) {
              if (value == null) return;
              setState(() => _translateOut = value);
              LocalStorage.instance.setString('chat_translate_out', value);
              ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
                  content: Text('Outgoing translation language saved.')));
            },
          ),
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Auto-translate incoming messages'),
            subtitle: const Text('New messages are translated for you.'),
            value: _autoTranslate,
            onChanged: (bool? value) {
              if (value == null) return;
              setState(() => _autoTranslate = value);
              LocalStorage.instance.setBool('chat_translate_auto', value);
            },
          ),
          const SizedBox(height: 6),
          Text(
              'Incoming and outgoing languages can also be changed from the chat text bar. Original text stays one tap away.',
              style: AppTypography.caption12Muted),
        ]),
        _sectionCard('Data and offline', <Widget>[
          Text('Saved on this device: ${_sizeLabel()}',
              style: AppTypography.body13Primary),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: <Widget>[
              AppButton(
                label: 'Sync now',
                icon: Icons.sync,
                variant: AppButtonVariant.secondary,
                isLoading: _isManualSyncing,
                onPressed: _isManualSyncing ? null : _manualSyncNow,
              ),
              AppButton(
                label: 'Clear messages',
                icon: Icons.message_outlined,
                variant: AppButtonVariant.outline,
                isLoading: _isClearingCache,
                onPressed:
                    _isClearingCache ? null : () => _clearCache('messages'),
              ),
              AppButton(
                label: 'Clear wiki',
                icon: Icons.menu_book_outlined,
                variant: AppButtonVariant.outline,
                isLoading: _isClearingCache,
                onPressed: _isClearingCache ? null : () => _clearCache('wiki'),
              ),
              AppButton(
                label: 'Clear all',
                icon: Icons.delete_outline,
                variant: AppButtonVariant.danger,
                isLoading: _isClearingCache,
                onPressed: _isClearingCache ? null : () => _clearCache('all'),
              ),
            ],
          ),
        ]),
        _sectionCard('Account and devices', <Widget>[
          const AccountPasswordCard(),
          const SizedBox(height: 8),
          if (!kIsWeb && Platform.isWindows)
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Start minimized to system tray'),
              subtitle:
                  const Text('Start in the background when the PC starts.'),
              value: _startMinimized,
              onChanged: (bool v) {
                setState(() => _startMinimized = v);
                LocalStorage.instance.setBool('start_minimized', v);
              },
            ),
          _linkRow(
            icon: Icons.devices,
            title: 'Link a device',
            subtitle: 'Sign in on another phone or PC with a code',
            onTap: () => context.go('/me/settings/link-device'),
          ),
          _linkRow(
            icon: Icons.logout,
            title: 'Sign out',
            subtitle: 'Sign out on this device only',
            danger: true,
            onTap: () async {
              await AuthController.instance.logout();
              if (context.mounted) context.go('/login');
            },
          ),
        ]),
        const SizedBox(height: 24),
      ],
    );
  }
}
