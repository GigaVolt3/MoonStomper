import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import 'downloads_repository.dart';
import '../me/me_section_tabs.dart';
import '../../core/theme/app_typography.dart';


class DownloadsScreen extends StatefulWidget {
  final DownloadsRepository? repository;

  const DownloadsScreen({super.key, this.repository});

  @override
  State<DownloadsScreen> createState() => _DownloadsScreenState();
}

class _DownloadsScreenState extends State<DownloadsScreen> {
  late final DownloadsRepository _repo;
  DownloadInfo? _info;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _repo = widget.repository ?? DownloadsRepository();
    _load();
  }

  Future<void> _load() async {
    if (!mounted) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final DownloadInfo info = await _repo.load();
      if (!mounted) return;
      setState(() {
        _info = info;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString().replaceFirst('Exception: ', '');
        _loading = false;
      });
    }
  }

  Future<void> _open(String url, String label) async {
    try {
      final Uri uri = Uri.parse(url);
      final bool launched = await launchUrl(
        uri,
        mode: LaunchMode.externalApplication,
      );
      if (!launched) throw const FormatException('No app can open this link.');
    } catch (e) {
      if (!mounted) return;
      await Clipboard.setData(ClipboardData(text: url));
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('$label link copied. Open it in your browser.'),
          backgroundColor: AppColors.error,
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: SingleChildScrollView(
        padding: AppSpacing.all16,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            const MeSectionTabs(
              current: MeSection.settings,
              padding: EdgeInsets.zero,
            ),
            const SizedBox(height: 8),
            Text(
              'Get the app',
              style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                    fontWeight: FontWeight.bold,
                  ),
            ),
            const SizedBox(height: 4),
            const Text(
              'Same account everywhere. Pick your device, or use the web app with no install.',
              style: AppTypography.secondaryText,
            ),
            const SizedBox(height: 20),
            if (_loading)
              const Center(child: CircularProgressIndicator())
            else if (_error != null)
              _errorState()
            else if (_info != null)
              LayoutBuilder(
                builder: (BuildContext context, BoxConstraints constraints) {
                  final double cardWidth = constraints.maxWidth >= 1000
                      ? (constraints.maxWidth - 32) / 3
                      : constraints.maxWidth;
                  return Wrap(
                    spacing: 16,
                    runSpacing: 16,
                    children: <Widget>[
                      SizedBox(
                        width: cardWidth,
                        child: _buildCard(
                          title: 'PC Client',
                          icon: Icons.desktop_windows,
                          build: _info!.pc,
                          description:
                              'High-performance Windows client with events, brackets, low-latency media and voice.',
                          actionLabel: 'Download Windows Installer (.exe)',
                          url: _info!.pcUrl,
                          steps: const <String>[
                            'Run MoonStomper-Setup.exe (per-user install, no admin prompt).',
                            'Launch MoonStomper from Start Menu or Desktop.',
                          ],
                          legacyFile: _info!.legacyPc?.file,
                          legacyUrl: _info!.legacyPcUrl,
                        ),
                      ),
                      SizedBox(
                        width: cardWidth,
                        child: _buildCard(
                          title: 'Mobile App',
                          icon: Icons.smartphone,
                          build: _info!.mobile,
                          description:
                              'Android client with community chat, notifications, guild events and voice channels.',
                          actionLabel: 'Download Android APK (.apk)',
                          url: _info!.mobileUrl,
                          steps: const <String>[
                            'Open MoonStomper.apk on your Android phone.',
                            'Allow install from this source once, then tap install.',
                          ],
                          legacyFile: _info!.legacyMobile?.file,
                          legacyUrl: _info!.legacyMobileUrl,
                          variant: AppButtonVariant.secondary,
                        ),
                      ),
                      SizedBox(
                        width: cardWidth,
                        child: AppCard(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: <Widget>[
                              Row(
                                children: <Widget>[
                                  const Icon(Icons.public, color: AppColors.gold),
                                  const SizedBox(width: 8),
                                  Text(
                                    'Use the web app',
                                    style: Theme.of(context).textTheme.titleMedium,
                                  ),
                                ],
                              ),
                              const SizedBox(height: 10),
                              const Text(
                                'Install MoonStomper from your browser in three steps. This also works on iPhone.',
                              ),
                              const SizedBox(height: 16),
                              AppButton(
                                label: 'Open Web App',
                                icon: Icons.open_in_new,
                                variant: AppButtonVariant.secondary,
                                onPressed: () => _open(
                                  ApiEndpoints.webAppShell,
                                  'Web app',
                                ),
                              ),
                              const SizedBox(height: 12),
                              const Text(
                                '1. Open MoonStomper in your browser.\n2. Use the browser menu - Install app or Add to Home Screen.\n3. Sign in once to sync your account.',
                                style: AppTypography.caption12,
                              ),
                            ],
                          ),
                        ),
                      ),
                      SizedBox(
                        width: constraints.maxWidth,
                        child: _buildUpdatesCard(),
                      ),
                    ],
                  );
                },
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildCard({
    required String title,
    required IconData icon,
    required DownloadBuild build,
    required String description,
    required String actionLabel,
    required String url,
    required List<String> steps,
    String? legacyFile,
    String? legacyUrl,
    AppButtonVariant variant = AppButtonVariant.primary,
  }) {
    final Color badgeColor =
        build.isWebpageBased ? AppColors.violet : AppColors.jade;
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              Icon(icon, color: AppColors.gold),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  title,
                  style: Theme.of(context).textTheme.titleMedium,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            children: <Widget>[
              if (build.versionLabel.isNotEmpty)
                _chip(build.versionLabel, AppColors.azure),
              _chip(
                build.bytes > 0
                    ? Formatters.formatBytes(build.bytes)
                    : 'Size unavailable',
                AppColors.cyan,
              ),
              _chip(
                build.isWebpageBased ? 'Webpage Shell' : 'Native App',
                badgeColor,
              ),
              if (build.missing) _chip('Not published', AppColors.crimson),
            ],
          ),
          const SizedBox(height: 12),
          Text(description),
          const SizedBox(height: 16),
          SizedBox(
            width: double.infinity,
            child: AppButton(
              label: actionLabel,
              icon: Icons.download,
              variant: variant,
              onPressed: () => _open(url, title),
            ),
          ),
          const SizedBox(height: 12),
          ...steps.map(
            (String step) => Padding(
              padding: AppSpacing.bottom4,
              child: Text('• $step', style: AppTypography.caption12),
            ),
          ),
          if (legacyFile != null && legacyFile.isNotEmpty) ...<Widget>[
            const Divider(height: 20),
            TextButton(
              onPressed: () => _open(legacyUrl!, 'Legacy build'),
              child: Text('Legacy version: $legacyFile'),
            ),
          ],
        ],
      ),
    );
  }

  Widget _chip(String label, Color color) {
    return Container(
      padding: AppSpacing.h8v3,
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.14),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: color.withValues(alpha: 0.35)),
      ),
      child: Text(
        label,
        style: TextStyle(fontSize: 11, color: color, fontWeight: FontWeight.w600),
      ),
    );
  }

  Widget _buildUpdatesCard() {
    final String version = _info!.pc.versionLabel.isNotEmpty
        ? _info!.pc.versionLabel
        : _info!.mobile.versionLabel;
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              const Icon(Icons.system_update, color: AppColors.gold),
              const SizedBox(width: 8),
              Text(
                'Updates',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(width: 8),
              if (version.isNotEmpty) _chip(version, AppColors.jade),
            ],
          ),
          const SizedBox(height: 10),
          const Text(
            'The PC app and APK check for updates on their own. The web app updates itself.',
          ),
          const SizedBox(height: 14),
          AppButton(
            label: 'Check for updates',
            icon: Icons.refresh,
            variant: AppButtonVariant.secondary,
            onPressed: _load,
          ),
        ],
      ),
    );
  }

  Widget _errorState() {
    return AppCard(
      child: Column(
        children: <Widget>[
          const Icon(Icons.cloud_off, size: 44, color: AppColors.crimson),
          const SizedBox(height: 10),
          const Text('Could not reach update server.'),
          const SizedBox(height: 4),
          Text(_error ?? '', textAlign: TextAlign.center),
          const SizedBox(height: 16),
          AppButton(label: 'Retry', icon: Icons.refresh, onPressed: _load),
        ],
      ),
    );
  }
}
