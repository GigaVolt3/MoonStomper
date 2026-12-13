import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/constants/app_version.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/app_text_field.dart';

/// Quick Demo is a test affordance only: hidden in production builds,
/// compiled in only when explicitly requested (--dart-define=SHOW_DEMO_LOGIN=true).
const bool _showDemoLogin = bool.fromEnvironment('SHOW_DEMO_LOGIN');

enum _OtpFlowKind { reset }

enum _AuthViewMode { main, forgot }

class LoginScreen extends StatefulWidget {
  final String? nextRoute;

  const LoginScreen({super.key, this.nextRoute});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  _AuthViewMode _viewMode = _AuthViewMode.main;

  final AuthController _auth = AuthController.instance;

  final TextEditingController _siIdentifierController = TextEditingController();
  final TextEditingController _siPasswordController = TextEditingController();
  final TextEditingController _rpDiscordController = TextEditingController();

  final List<TextEditingController> _otpControllers =
      List<TextEditingController>.generate(6, (_) => TextEditingController());
  final List<FocusNode> _otpFocusNodes = List<FocusNode>.generate(
    6,
    (_) => FocusNode(),
  );
  final TextEditingController _otpNewPassController = TextEditingController();
  final TextEditingController _otpNewPass2Controller = TextEditingController();

  bool _isDiscordLoading = false;
  bool _isDemoLoading = false;
  bool _isAccountBusy = false;

  _OtpFlowKind? _otpKind;
  String? _pendingDiscordUserId;
  String? _pendingDiscordLabel;
  String? _pendingResetIdentifier;
  String? _localError;
  String? _dmErrorMsg;
  String? _dmInstructions;
  String? _dmInviteUrl;

  Timer? _resendTimer;
  int _resendSecondsLeft = 0;

  @override
  void dispose() {
    _resendTimer?.cancel();
    _siIdentifierController.dispose();
    _siPasswordController.dispose();
    _rpDiscordController.dispose();
    _otpNewPassController.dispose();
    _otpNewPass2Controller.dispose();
    for (final TextEditingController c in _otpControllers) {
      c.dispose();
    }
    for (final FocusNode f in _otpFocusNodes) {
      f.dispose();
    }
    super.dispose();
  }

  void _routeAfterAuth() {
    if (!mounted) return;
    context.go(widget.nextRoute ?? '/community-chat');
  }

  String _nextRouteLabel(String route) {
    final String path = Uri.tryParse(route)?.path ?? route;
    switch (path) {
      case '/codes':
        return 'Redeem Codes';
      case '/events':
        return 'Events & Raids';
      case '/tournaments':
        return 'Tournaments & Brackets';
      case '/wiki':
        return 'Game Wiki';
      case '/search':
        return 'Player Search';
      case '/downloads':
        return 'Get the app';
      case '/profile':
        return 'My Profile';
      default:
        return 'MoonStomper';
    }
  }

  Future<void> _handleDiscordLogin() async {
    setState(() {
      _isDiscordLoading = true;
      _localError = null;
    });
    final bool success = await _auth.loginWithDiscord();
    if (mounted) {
      setState(() => _isDiscordLoading = false);
      if (success) _routeAfterAuth();
    }
  }

  Future<void> _handleDemoLogin() async {
    setState(() {
      _isDemoLoading = true;
      _localError = null;
    });
    final bool success = await _auth.demoLogin();
    if (mounted) {
      setState(() => _isDemoLoading = false);
      if (success) _routeAfterAuth();
    }
  }

  void _copyDiscordLoginLink() {
    final String url = _auth.browserLoginUrl;
    Clipboard.setData(ClipboardData(text: url));
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        content: Text(
          'Sign-in link copied! Open it in any browser to sign in, then return here.',
        ),
        duration: Duration(seconds: 3),
        backgroundColor: AppColors.darkSurface,
      ),
    );
  }

  void _startResendCooldown(int seconds) {
    _resendTimer?.cancel();
    setState(() => _resendSecondsLeft = seconds.clamp(0, 600));
    if (_resendSecondsLeft <= 0) return;
    _resendTimer = Timer.periodic(const Duration(seconds: 1), (Timer timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      if (_resendSecondsLeft <= 1) {
        timer.cancel();
        setState(() => _resendSecondsLeft = 0);
      } else {
        setState(() => _resendSecondsLeft -= 1);
      }
    });
  }

  void _clearOtpBoxes() {
    for (final TextEditingController c in _otpControllers) {
      c.clear();
    }
  }

  String _currentOtpCode() {
    return _otpControllers
        .map((TextEditingController c) => c.text.trim())
        .join();
  }

  void _applyPastedOtp(String raw) {
    final String digits = raw.replaceAll(RegExp(r'\D'), '');
    if (digits.isEmpty) return;
    for (int i = 0; i < 6; i++) {
      _otpControllers[i].text = i < digits.length ? digits[i] : '';
    }
    final int target = digits.length >= 6 ? 5 : digits.length;
    if (mounted) _otpFocusNodes[target].requestFocus();
  }

  void _openOtpPanel({
    required _OtpFlowKind kind,
    String? discordUserId,
    String? discordLabel,
    int resendAfter = 60,
    AccountAuthResult? dmFailure,
  }) {
    _clearOtpBoxes();
    _otpNewPassController.clear();
    _otpNewPass2Controller.clear();
    setState(() {
      _otpKind = kind;
      _pendingDiscordUserId = discordUserId ?? _pendingDiscordUserId;
      _pendingDiscordLabel = discordLabel ?? _pendingDiscordLabel;
      _localError = null;
      if (dmFailure != null) {
        _dmErrorMsg = dmFailure.error;
        _dmInstructions =
            dmFailure.instructions ??
            'Join the MoonStomper Discord server, enable Direct Messages from server members, and request a new code.';
        _dmInviteUrl = dmFailure.inviteUrl;
      } else {
        _dmErrorMsg = null;
        _dmInstructions = null;
        _dmInviteUrl = null;
      }
    });
    _startResendCooldown(dmFailure != null ? 0 : resendAfter);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _otpFocusNodes.isNotEmpty) {
        _otpFocusNodes.first.requestFocus();
      }
    });
  }

  Future<bool> _handleSignInSubmit([StateSetter? sheetSetState]) async {
    void sync(VoidCallback fn) {
      setState(fn);
      if (sheetSetState != null) sheetSetState(fn);
    }

    final String id = _siIdentifierController.text.trim();
    final String password = _siPasswordController.text;
    if (id.isEmpty || password.isEmpty) {
      sync(
        () => _localError = 'Enter your username or Discord ID and password.',
      );
      return false;
    }
    sync(() {
      _isAccountBusy = true;
      _localError = null;
    });
    final AccountAuthResult res = await _auth.loginWithPassword(
      identifier: id,
      password: password,
    );
    if (!mounted) return false;
    sync(() => _isAccountBusy = false);
    if (res.ok) {
      _routeAfterAuth();
      return true;
    }
    sync(() => _localError = res.error);
    return false;
  }

  Future<void> _openPasswordSheet() async {
    await showAppSheet<void>(
      context,
      title: 'Use password',
      child: StatefulBuilder(
        builder: (BuildContext sheetContext, StateSetter setSheetState) {
          return SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                const Text(
                  'For accounts with a password. Discord sign-in is faster.',
                  style: TextStyle(fontSize: 13, height: 1.4),
                ),
                const SizedBox(height: 14),
                AppTextField(
                  label: 'Discord Username',
                  hint: 'your_discord_username',
                  controller: _siIdentifierController,
                  prefixIcon: const Icon(Icons.person_outline),
                ),
                const SizedBox(height: 10),
                AppTextField(
                  label: 'Password',
                  hint: 'Your password',
                  controller: _siPasswordController,
                  obscureText: true,
                  prefixIcon: const Icon(Icons.lock_outline),
                ),
                if (_localError != null && _localError!.isNotEmpty) ...<Widget>[
                  const SizedBox(height: 10),
                  Text(
                    _localError!,
                    style: const TextStyle(
                      color: AppColors.crimson,
                      fontSize: 13,
                      height: 1.35,
                    ),
                  ),
                ],
                const SizedBox(height: 16),
                AppButton(
                  label: 'Sign in',
                  icon: Icons.login,
                  isLoading: _isAccountBusy,
                  onPressed: () async {
                    final bool ok = await _handleSignInSubmit(setSheetState);
                    if (ok && sheetContext.mounted) {
                      Navigator.of(sheetContext).pop();
                    }
                  },
                ),
                const SizedBox(height: 8),
                TextButton(
                  onPressed: _isAccountBusy
                      ? null
                      : () {
                          Navigator.of(sheetContext).pop();
                          setState(() {
                            _viewMode = _AuthViewMode.forgot;
                            _localError = null;
                          });
                        },
                  child: const Text('Forgot password'),
                ),
                TextButton(
                  onPressed: _isAccountBusy
                      ? null
                      : () => Navigator.of(sheetContext).pop(),
                  child: const Text('Back'),
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  Future<void> _handleResetRequest() async {
    final String id = _rpDiscordController.text.trim();
    if (id.isEmpty) {
      setState(() => _localError = 'Enter your Discord User ID or username.');
      return;
    }
    setState(() {
      _isAccountBusy = true;
      _localError = null;
      _pendingResetIdentifier = id;
    });
    final AccountAuthResult res = await _auth.requestPasswordReset(
      discordId: id,
    );
    if (!mounted) return;
    setState(() => _isAccountBusy = false);
    if (res.ok) {
      _openOtpPanel(
        kind: _OtpFlowKind.reset,
        discordUserId: res.discordUserId,
        discordLabel: res.discordLabel,
        resendAfter: res.resendAfterSeconds,
      );
    } else if (res.code == 'DM_CLOSED' ||
        (res.inviteUrl != null && res.inviteUrl!.isNotEmpty)) {
      _openOtpPanel(kind: _OtpFlowKind.reset, resendAfter: 0, dmFailure: res);
    } else {
      setState(() => _localError = res.error);
    }
  }

  Future<void> _handleOtpVerify() async {
    final String code = _currentOtpCode();
    if (!RegExp(r'^\d{6}$').hasMatch(code)) {
      setState(() => _localError = 'Enter the 6-digit code from Discord.');
      return;
    }
    if (_pendingDiscordUserId == null || _pendingDiscordUserId!.isEmpty) {
      setState(() => _localError = 'Request a new code first.');
      return;
    }

    final String pass = _otpNewPassController.text;
    final String pass2 = _otpNewPass2Controller.text;
    if (pass.length < 8) {
      setState(
        () => _localError = 'New password must be at least 8 characters.',
      );
      return;
    }
    if (pass != pass2) {
      setState(() => _localError = 'New passwords do not match.');
      return;
    }

    setState(() {
      _isAccountBusy = true;
      _localError = null;
    });

    final AccountAuthResult res = await _auth.verifyPasswordReset(
      discordUserId: _pendingDiscordUserId!,
      otp: code,
      password: _otpNewPassController.text,
    );

    if (!mounted) return;
    setState(() => _isAccountBusy = false);
    if (res.ok) {
      _resendTimer?.cancel();
      _routeAfterAuth();
    } else {
      _clearOtpBoxes();
      setState(() => _localError = res.error);
      _otpFocusNodes.first.requestFocus();
    }
  }

  Future<void> _handleOtpResend() async {
    if (_resendSecondsLeft > 0 || _isAccountBusy) return;
    setState(() {
      _isAccountBusy = true;
      _localError = null;
      _dmErrorMsg = null;
    });

    final AccountAuthResult res = await _auth.requestPasswordReset(
      discordId: _pendingResetIdentifier ?? _rpDiscordController.text,
    );

    if (!mounted) return;
    setState(() => _isAccountBusy = false);
    if (res.ok) {
      _pendingDiscordUserId = res.discordUserId ?? _pendingDiscordUserId;
      _pendingDiscordLabel = res.discordLabel ?? _pendingDiscordLabel;
      _clearOtpBoxes();
      _startResendCooldown(res.resendAfterSeconds);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('A new code was sent to your Discord DMs.'),
          backgroundColor: AppColors.darkSurface,
        ),
      );
    } else if (res.code == 'DM_CLOSED' ||
        (res.inviteUrl != null && res.inviteUrl!.isNotEmpty)) {
      setState(() {
        _dmErrorMsg = res.error;
        _dmInstructions = res.instructions;
        _dmInviteUrl = res.inviteUrl;
      });
      _startResendCooldown(0);
    } else {
      setState(() => _localError = res.error);
    }
  }

  Future<void> _openInviteUrl(String url) async {
    final Uri? uri = Uri.tryParse(url);
    if (uri == null || !uri.hasScheme) return;
    final bool launched = await launchUrl(
      uri,
      mode: LaunchMode.externalApplication,
    );
    if (!launched) {
      await AuthController.openUrlInBrowser(url);
    }
  }

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color canvas = isDark ? AppColors.darkCanvas : AppColors.lightCanvas;
    final Color surface = isDark
        ? AppColors.darkSurface
        : AppColors.lightSurface;
    final Color border = isDark ? AppColors.darkBorder : AppColors.lightBorder;
    final Color secondaryText = isDark
        ? AppColors.textSecondaryDark
        : AppColors.textSecondaryLight;
    final Color mutedText = isDark
        ? AppColors.textMutedDark
        : AppColors.textMutedLight;

    return Scaffold(
      backgroundColor: canvas,
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.symmetric(horizontal: 20.0, vertical: 28.0),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: AnimatedBuilder(
              animation: _auth,
              builder: (BuildContext context, _) {
                final String? bannerError = _localError ?? _auth.errorMessage;
                return Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: 56,
                      height: 56,
                      decoration: BoxDecoration(
                        color: AppColors.gold.withValues(alpha: 0.14),
                        shape: BoxShape.circle,
                      ),
                      child: const Center(
                        child: Icon(
                          Icons.brightness_3,
                          size: 28,
                          color: AppColors.gold,
                        ),
                      ),
                    ),
                    const SizedBox(height: 14),
                    Text(
                      'Welcome to MoonStomper',
                      style: TextStyle(
                        fontSize: 24,
                        fontWeight: FontWeight.w700,
                        color: isDark
                            ? AppColors.textPrimaryDark
                            : AppColors.textPrimaryLight,
                      ),
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Codes, events, wiki and chat for Jade Lotus and friends.',
                      style: TextStyle(
                        fontSize: 13.5,
                        color: secondaryText,
                        fontWeight: FontWeight.w400,
                      ),
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 22),
                    if (widget.nextRoute != null) ...[
                      Container(
                        width: double.infinity,
                        padding: AppSpacing.h16v12,
                        margin: const EdgeInsets.only(bottom: 14),
                        decoration: BoxDecoration(
                          color: AppColors.gold.withValues(alpha: 0.12),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: AppColors.gold.withValues(alpha: 0.35),
                          ),
                        ),
                        child: Row(
                          children: [
                            const Icon(
                              Icons.info_outline,
                              size: 18,
                              color: AppColors.gold,
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Text(
                                'Sign in to continue to ${_nextRouteLabel(widget.nextRoute!)}.',
                                style: const TextStyle(
                                  fontSize: 12.5,
                                  fontWeight: FontWeight.w600,
                                  color: AppColors.gold,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                    if (bannerError != null && bannerError.isNotEmpty) ...[
                      Container(
                        padding: AppSpacing.h16v12,
                        margin: AppSpacing.bottom20,
                        decoration: BoxDecoration(
                          color: AppColors.crimsonGlow,
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: AppColors.crimson.withValues(alpha: 0.6),
                          ),
                        ),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Icon(
                              Icons.error_outline,
                              color: AppColors.crimson,
                              size: 20,
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Text(
                                bannerError,
                                style: const TextStyle(
                                  color: AppColors.crimson,
                                  fontSize: 13,
                                  height: 1.3,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                    if (_isDiscordLoading) ...[_buildDiscordLoadingCard()],
                    Container(
                      decoration: BoxDecoration(
                        color: surface,
                        borderRadius: BorderRadius.circular(20),
                        border: Border.all(color: border),
                        boxShadow: [
                          BoxShadow(
                            color: Colors.black.withValues(alpha: 0.3),
                            blurRadius: 24,
                            offset: const Offset(0, 8),
                          ),
                        ],
                      ),
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(20, 20, 20, 18),
                        child: AnimatedSwitcher(
                          duration: MediaQuery.of(context).disableAnimations
                              ? Duration.zero
                              : const Duration(milliseconds: 220),
                          child: _otpKind != null
                              ? _buildOtpPanel(isDark, secondaryText)
                              : _buildActiveViewBody(secondaryText, border),
                        ),
                      ),
                    ),
                    const SizedBox(height: 18),
                    Text(
                      'MoonStomper · Production ${AppVersion.displayVersion}',
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w500,
                        color: mutedText,
                      ),
                      textAlign: TextAlign.center,
                    ),
                  ],
                );
              },
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildActiveViewBody(Color secondaryText, Color border) {
    switch (_viewMode) {
      case _AuthViewMode.forgot:
        return KeyedSubtree(
          key: const ValueKey<String>('view_forgot'),
          child: _buildForgotView(secondaryText),
        );
      case _AuthViewMode.main:
        return KeyedSubtree(
          key: const ValueKey<String>('view_main'),
          child: _buildMainAuthView(secondaryText, border),
        );
    }
  }

  Widget _buildMainAuthView(Color secondaryText, Color border) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AppButton(
          label: 'Continue with Discord',
          icon: Icons.sports_esports,
          isLoading: _isDiscordLoading,
          onPressed: _handleDiscordLogin,
        ),
        const SizedBox(height: 8),
        AppButton(
          label: 'Use password',
          icon: Icons.lock_outline,
          variant: AppButtonVariant.secondary,
          onPressed: _openPasswordSheet,
        ),
        const SizedBox(height: 8),
        Wrap(
          alignment: WrapAlignment.center,
          spacing: 4,
          runSpacing: 4,
          children: [
            TextButton.icon(
              onPressed: () => context.go('/codes'),
              icon: const Icon(Icons.confirmation_number_outlined, size: 15),
              label: Text(
                widget.nextRoute == '/codes'
                    ? 'Back to Redeem Codes'
                    : 'Browse codes and wiki',
              ),
            ),
            TextButton.icon(
              onPressed: () => context.go('/downloads'),
              icon: const Icon(Icons.download_outlined, size: 15),
              label: const Text('Get the app'),
            ),
            if (_showDemoLogin)
              TextButton.icon(
                onPressed: _isDemoLoading ? null : _handleDemoLogin,
                icon: const Icon(Icons.flash_on_outlined, size: 15),
                label: Text(_isDemoLoading ? 'Starting...' : 'Quick Demo'),
              ),
          ],
        ),
        const SizedBox(height: 4),
        Text(
          'New here? Discord sign-in creates your account. We only use your Discord name and avatar, and we never post for you. You can browse codes and wiki as a guest first.',
          style: TextStyle(fontSize: 11.5, color: secondaryText, height: 1.35),
          textAlign: TextAlign.center,
        ),
      ],
    );
  }

  Widget _buildDiscordLoadingCard() {
    return Container(
      padding: AppSpacing.all16,
      margin: AppSpacing.bottom20,
      decoration: BoxDecoration(
        color: AppColors.discordBlurple.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(
          color: AppColors.discordBlurple.withValues(alpha: 0.5),
        ),
      ),
      child: Column(
        children: [
          const Row(
            children: [
              SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(
                  strokeWidth: 2.2,
                  valueColor: AlwaysStoppedAnimation<Color>(
                    AppColors.discordBlurple,
                  ),
                ),
              ),
              SizedBox(width: 14),
              Expanded(
                child: Text(
                  'Waiting for Discord sign-in in your browser...\nThe app will automatically resume when approved.',
                  style: TextStyle(
                    fontSize: 13,
                    color: AppColors.discordTextActive,
                    height: 1.35,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton.icon(
              onPressed: _copyDiscordLoginLink,
              icon: const Icon(Icons.link, size: 15),
              label: const Text('Copy Browser Link'),
              style: OutlinedButton.styleFrom(
                foregroundColor: AppColors.goldLight,
                side: BorderSide(color: AppColors.gold.withValues(alpha: 0.5)),
                padding: AppSpacing.v10,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildForgotView(Color secondaryText) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Text(
          'Reset Password',
          style: AppTypography.heading16Bold,
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 6),
        Text(
          'We will DM a 6-digit verification code to your registered Discord account.',
          style: TextStyle(fontSize: 12.5, color: secondaryText, height: 1.4),
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 14),
        AppTextField(
          label: 'Discord ID or Username',
          hint: '123456789012345678 or wanderer',
          controller: _rpDiscordController,
          prefixIcon: const Icon(Icons.badge_outlined),
        ),
        const SizedBox(height: 14),
        AppButton(
          label: 'Send Reset Code',
          icon: Icons.send_outlined,
          isLoading: _isAccountBusy,
          onPressed: _handleResetRequest,
        ),
        const SizedBox(height: 8),
        TextButton(
          onPressed: _isAccountBusy
              ? null
              : () => setState(() {
                  _viewMode = _AuthViewMode.main;
                  _localError = null;
                }),
          child: const Text('Back to sign in'),
        ),
      ],
    );
  }

  Widget _buildOtpPanel(bool isDark, Color secondaryText) {
    final bool isReset = _otpKind == _OtpFlowKind.reset;
    final Color boxFill = isDark ? AppColors.darkCanvas : AppColors.lightCanvas;
    final Color boxBorder = isDark
        ? AppColors.darkBorderLight
        : AppColors.lightBorderLight;

    return KeyedSubtree(
      key: const ValueKey<String>('otp_panel'),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  color: AppColors.violetGlow,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: const Icon(
                  Icons.mark_email_read_outlined,
                  color: AppColors.violet,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      isReset
                          ? 'Reset Your Password'
                          : 'Check Your Discord DMs',
                      style: AppTypography.heading15Bold,
                    ),
                    Text(
                      _pendingDiscordLabel != null
                          ? 'Sending to $_pendingDiscordLabel'
                          : 'Enter the 6-digit code from the MoonStomper bot.',
                      style: TextStyle(fontSize: 12, color: secondaryText),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          if (_dmErrorMsg != null) ...[
            Container(
              padding: AppSpacing.all12,
              margin: const EdgeInsets.only(bottom: 14),
              decoration: BoxDecoration(
                color: AppColors.crimsonGlow,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(
                  color: AppColors.crimson.withValues(alpha: 0.55),
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text(
                    'Discord DM Could Not Be Delivered',
                    style: TextStyle(
                      color: AppColors.crimson,
                      fontWeight: FontWeight.w700,
                      fontSize: 13,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    _dmErrorMsg!,
                    style: const TextStyle(fontSize: 12.5, height: 1.35),
                  ),
                  if (_dmInstructions != null &&
                      _dmInstructions!.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Text(
                      _dmInstructions!,
                      style: TextStyle(
                        fontSize: 11.5,
                        color: secondaryText,
                        height: 1.35,
                      ),
                    ),
                  ],
                  if (_dmInviteUrl != null &&
                      _dmInviteUrl!.startsWith('http')) ...[
                    const SizedBox(height: 10),
                    AppButton(
                      label: 'Join Discord Server to Receive OTP',
                      icon: Icons.open_in_new,
                      variant: AppButtonVariant.secondary,
                      onPressed: () => _openInviteUrl(_dmInviteUrl!),
                    ),
                  ],
                ],
              ),
            ),
          ],
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: List<Widget>.generate(6, (int index) {
              return Expanded(
                child: Padding(
                  padding: EdgeInsets.symmetric(
                    horizontal: index == 0 || index == 5 ? 2 : 3,
                  ),
                  child: Focus(
                    onKeyEvent: (FocusNode node, KeyEvent event) {
                      if (event is KeyDownEvent &&
                          event.logicalKey == LogicalKeyboardKey.backspace &&
                          _otpControllers[index].text.isEmpty &&
                          index > 0) {
                        _otpFocusNodes[index - 1].requestFocus();
                        return KeyEventResult.handled;
                      }
                      return KeyEventResult.ignored;
                    },
                    child: TextField(
                      controller: _otpControllers[index],
                      focusNode: _otpFocusNodes[index],
                      keyboardType: TextInputType.number,
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        fontSize: 20,
                        fontWeight: FontWeight.w800,
                      ),
                      inputFormatters: <TextInputFormatter>[
                        FilteringTextInputFormatter.digitsOnly,
                      ],
                      decoration: InputDecoration(
                        counterText: '',
                        filled: true,
                        fillColor: boxFill,
                        contentPadding: const EdgeInsets.symmetric(
                          vertical: 12,
                        ),
                        enabledBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(10),
                          borderSide: BorderSide(color: boxBorder),
                        ),
                        focusedBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(10),
                          borderSide: const BorderSide(
                            color: AppColors.goldLight,
                            width: 1.8,
                          ),
                        ),
                      ),
                      onChanged: (String val) {
                        if (val.length > 1) {
                          _applyPastedOtp(val);
                          return;
                        }
                        if (val.isNotEmpty && index < 5) {
                          _otpFocusNodes[index + 1].requestFocus();
                        }
                      },
                    ),
                  ),
                ),
              );
            }),
          ),
          if (isReset) ...[
            const SizedBox(height: 14),
            AppTextField(
              label: 'New Password',
              hint: '8+ characters',
              controller: _otpNewPassController,
              obscureText: true,
              prefixIcon: const Icon(Icons.lock_outline),
            ),
            const SizedBox(height: 10),
            AppTextField(
              label: 'Confirm New Password',
              hint: 'Repeat new password',
              controller: _otpNewPass2Controller,
              obscureText: true,
              prefixIcon: const Icon(Icons.lock_reset),
            ),
          ],
          const SizedBox(height: 16),
          AppButton(
            label: 'Verify & Continue',
            icon: Icons.verified_user_outlined,
            isLoading: _isAccountBusy,
            onPressed: _handleOtpVerify,
          ),
          const SizedBox(height: 8),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Flexible(
                child: TextButton(
                  onPressed: _resendSecondsLeft > 0 || _isAccountBusy
                      ? null
                      : _handleOtpResend,
                  child: Text(
                    _resendSecondsLeft > 0
                        ? 'Resend code in ${_resendSecondsLeft}s'
                        : 'Resend code',
                  ),
                ),
              ),
              Flexible(
                child: TextButton(
                  onPressed: _isAccountBusy
                      ? null
                      : () {
                          _resendTimer?.cancel();
                          setState(() {
                            _otpKind = null;
                            _dmErrorMsg = null;
                            _localError = null;
                          });
                        },
                  child: const Text('Back'),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
