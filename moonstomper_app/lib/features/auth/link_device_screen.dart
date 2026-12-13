import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_text_field.dart';

/// Link this device (L2): moved out of the login screen into Settings.
/// Two methods per mockup 10: enter the 12-digit code (paste fills it and
/// a complete code checks automatically) or open MoonStomper in a browser.
class LinkDeviceScreen extends StatefulWidget {
  final VoidCallback? onLinked;

  const LinkDeviceScreen({super.key, this.onLinked});

  @override
  State<LinkDeviceScreen> createState() => _LinkDeviceScreenState();
}

class _LinkDeviceScreenState extends State<LinkDeviceScreen> {
  final AuthController _auth = AuthController.instance;
  final TextEditingController _codeController = TextEditingController();
  int _tab = 0;
  bool _busy = false;
  bool _submitted = false;
  String? _error;

  @override
  void dispose() {
    _codeController.dispose();
    super.dispose();
  }

  Future<void> _submit(String raw) async {
    if (_busy || _submitted) return;
    final String code = raw.replaceAll(RegExp(r'\D'), '');
    if (code.length != 12) {
      setState(() => _error = 'Enter the full 12-digit code.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final bool success = await _auth.redeemDeviceCode(code);
    if (!mounted) return;
    setState(() => _busy = false);
    if (success) {
      setState(() => _submitted = true);
      if (widget.onLinked != null) {
        widget.onLinked!();
      } else if (Navigator.of(context).canPop()) {
        Navigator.of(context).pop();
      }
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Device linked.')));
    } else {
      setState(
        () => _error =
            _auth.errorMessage ?? 'Invalid or expired code. Please try again.',
      );
    }
  }

  Future<void> _pasteAndSubmit() async {
    final bool success = await _auth.checkClipboardForCode();
    if (!mounted) return;
    if (success) {
      setState(() => _submitted = true);
      if (widget.onLinked != null) {
        widget.onLinked!();
      } else if (Navigator.of(context).canPop()) {
        Navigator.of(context).pop();
      }
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Device linked.')));
    } else {
      setState(
        () => _error =
            'No 12-digit code found in the clipboard. Paste the full code instead.',
      );
    }
  }

  Future<void> _openInBrowser() async {
    final Uri uri = Uri.parse(_auth.browserLoginUrl);
    final bool launched = await launchUrl(
      uri,
      mode: LaunchMode.externalApplication,
    );
    if (launched) return;
    await Clipboard.setData(ClipboardData(text: _auth.browserLoginUrl));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        content: Text('Sign-in link copied. Open it in any browser.'),
        duration: Duration(seconds: 3),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Link this device'),
        leading: IconButton(
          tooltip: 'Back',
          onPressed: () => Navigator.of(context).maybePop(),
          icon: const Icon(Icons.arrow_back),
        ),
      ),
      body: SingleChildScrollView(
        padding: AppSpacing.all16,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 520),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                const Text(
                  'Use the code from your other device, or open MoonStomper in your browser to finish.',
                  style: TextStyle(fontSize: 13.5, height: 1.4),
                ),
                const SizedBox(height: 16),
                SegmentedButton<int>(
                  segments: const <ButtonSegment<int>>[
                    ButtonSegment<int>(
                      value: 0,
                      label: Text('Enter code'),
                      icon: Icon(Icons.pin_outlined),
                    ),
                    ButtonSegment<int>(
                      value: 1,
                      label: Text('Open in browser'),
                      icon: Icon(Icons.open_in_new),
                    ),
                  ],
                  selected: <int>{_tab},
                  onSelectionChanged: (Set<int> selection) =>
                      setState(() => _tab = selection.first),
                ),
                const SizedBox(height: 16),
                if (_tab == 1) _buildBrowserTab() else _buildCodeTab(),
                const SizedBox(height: 16),
                _neverShareWarning(),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildCodeTab() {
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          const Text(
            'Enter the 12-digit code',
            style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          const Text(
            'Paste works. Paste a full 12-digit code and we fill it for you. A complete code is checked automatically.',
            style: TextStyle(fontSize: 13, height: 1.4),
          ),
          const SizedBox(height: 14),
          AppTextField(
            label: '12-digit code',
            hint: '1234 5678 9012',
            controller: _codeController,
            prefixIcon: const Icon(Icons.lock_outline),
            keyboardType: TextInputType.number,
            autofillHints: const <String>[AutofillHints.oneTimeCode],
            onChanged: (String value) {
              final String digits = value.replaceAll(RegExp(r'\D'), '');
              if (digits.length == 12 && !_submitted) {
                _submit(digits);
              }
            },
          ),
          if (_error != null && _error!.isNotEmpty) ...<Widget>[
            const SizedBox(height: 10),
            Text(
              _error!,
              style: const TextStyle(
                color: AppColors.crimson,
                fontSize: 13,
                height: 1.35,
              ),
            ),
          ],
          const SizedBox(height: 16),
          AppButton(
            label: 'Link this device',
            icon: Icons.link,
            isLoading: _busy,
            onPressed: _busy ? null : () => _submit(_codeController.text),
          ),
          const SizedBox(height: 8),
          AppButton(
            label: 'Paste code',
            icon: Icons.content_paste,
            variant: AppButtonVariant.secondary,
            onPressed: _busy ? null : _pasteAndSubmit,
          ),
        ],
      ),
    );
  }

  Widget _buildBrowserTab() {
    const List<List<String>> steps = <List<String>>[
      <String>[
        'Open MoonStomper in your browser',
        'On your phone or computer browser',
      ],
      <String>['Confirm it is you', 'Sign in with Discord if asked'],
      <String>['Come back here', 'This device links automatically'],
    ];
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          const Text(
            'Open in browser',
            style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          const Text(
            'No typing a long code. Your other device checks that it really is you.',
            style: TextStyle(fontSize: 13, height: 1.4),
          ),
          const SizedBox(height: 14),
          for (int i = 0; i < steps.length; i++)
            ListTile(
              leading: CircleAvatar(child: Text('${i + 1}')),
              title: Text(steps[i][0]),
              subtitle: Text(steps[i][1]),
            ),
          const SizedBox(height: 12),
          AppButton(
            label: 'Continue in browser',
            icon: Icons.open_in_new,
            onPressed: _openInBrowser,
          ),
          const SizedBox(height: 8),
          AppButton(
            label: 'Use a code instead',
            variant: AppButtonVariant.secondary,
            onPressed: () => setState(() => _tab = 0),
          ),
        ],
      ),
    );
  }

  Widget _neverShareWarning() {
    return Container(
      padding: AppSpacing.all12,
      decoration: BoxDecoration(
        color: AppColors.gold.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.gold.withValues(alpha: 0.4)),
      ),
      child: const Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Icon(Icons.shield_outlined, size: 20, color: AppColors.gold),
          SizedBox(width: 10),
          Expanded(
            child: Text(
              'Never share a link code. Anyone with it can link their device as you. MoonStomper staff will never ask for it.',
              style: TextStyle(fontSize: 13, height: 1.4),
            ),
          ),
        ],
      ),
    );
  }
}
