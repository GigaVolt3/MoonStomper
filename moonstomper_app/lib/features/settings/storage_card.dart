import 'package:flutter/material.dart';

import '../../core/cache/app_storage.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../core/utils/formatters.dart';
import '../../widgets/app_button.dart';

/// How much the app keeps on this device, the limit for it, and one button
/// that removes everything the server also has.
class StorageSection extends StatefulWidget {
  final AppStorage? storage;

  const StorageSection({super.key, this.storage});

  @override
  State<StorageSection> createState() => _StorageSectionState();
}

class _StorageSectionState extends State<StorageSection> {
  late final AppStorage _storage = widget.storage ?? AppStorage.instance;
  AppStorageUsage? _usage;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _measure();
  }

  Future<void> _measure() async {
    final AppStorageUsage usage = await _storage.measure();
    if (mounted) setState(() => _usage = usage);
  }

  Future<void> _run(Future<void> Function() work, String done) async {
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    setState(() => _busy = true);
    String message = done;
    try {
      await work();
      await _measure();
    } catch (_) {
      message = 'Could not clear the storage. Try again.';
    }
    if (!mounted) return;
    setState(() => _busy = false);
    messenger.showSnackBar(SnackBar(content: Text(message)));
  }

  Widget _line(String label, int bytes) => Padding(
        padding: AppSpacing.v4,
        child: Row(
          children: <Widget>[
            Expanded(child: Text(label, style: AppTypography.body13Secondary)),
            Text(Formatters.formatBytes(bytes), style: AppTypography.body13Secondary),
          ],
        ),
      );

  @override
  Widget build(BuildContext context) {
    final AppStorageUsage? usage = _usage;
    if (usage == null) {
      return Text('Checking the storage', style: AppTypography.body13Secondary);
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        Text('${Formatters.formatBytes(usage.total)} on this device',
            style: AppTypography.heading16Bold),
        const SizedBox(height: AppSpacing.xs),
        _line('Messages', usage.messages),
        _line('Guides', usage.guides),
        _line('Redeem codes', usage.codes),
        if (usage.oldUpdates > 0) _line('Old update files', usage.oldUpdates),
        const SizedBox(height: AppSpacing.sm),
        Row(
          children: <Widget>[
            const Expanded(child: Text('Keep at most')),
            DropdownButton<int>(
              value: _storage.limitMb,
              underline: const SizedBox.shrink(),
              items: <DropdownMenuItem<int>>[
                for (final int mb in AppStorage.limitChoices)
                  DropdownMenuItem<int>(value: mb, child: Text('$mb MB')),
              ],
              onChanged: _busy
                  ? null
                  : (int? mb) {
                      if (mb == null || mb == _storage.limitMb) return;
                      _run(() => _storage.setLimitMb(mb), 'The app now keeps at most $mb MB.');
                    },
            ),
          ],
        ),
        Text(
          'Messages and guides that you have not opened for 30 days are removed by '
          'themselves. When the limit is reached, the ones you opened longest ago go '
          'first. The server keeps everything, so it comes back when you open it.',
          style: AppTypography.body13Secondary,
        ),
        if (usage.unsent > 0) ...<Widget>[
          const SizedBox(height: AppSpacing.sm),
          Text(
            usage.unsent == 1
                ? '1 item is not on the server yet. Clearing keeps it.'
                : '${usage.unsent} items are not on the server yet. Clearing keeps them.',
            style: AppTypography.body13.copyWith(color: AppColors.gold),
          ),
        ],
        const SizedBox(height: AppSpacing.md),
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: AppButton(
            label: usage.total == 0
                ? 'Nothing to clear'
                : 'Clear ${Formatters.formatBytes(usage.total)}',
            icon: Icons.delete_outline,
            variant: AppButtonVariant.outline,
            isLoading: _busy,
            onPressed: _busy || usage.total == 0
                ? null
                : () => _run(_storage.clear, 'Storage cleared.'),
          ),
        ),
      ],
    );
  }
}
