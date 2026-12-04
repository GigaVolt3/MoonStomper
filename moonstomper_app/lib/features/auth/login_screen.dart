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
import '../../widgets/app_text_field.dart';

enum _OtpFlowKind { signup, reset }

enum _AuthViewMode { main, forgot, otpSignup, pairCode }

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  _AuthViewMode _viewMode = _AuthViewMode.main;

  final AuthController _auth = AuthController.instance;

  final TextEditingController _codeController = TextEditingController();
  final TextEditingController _siIdentifierController = TextEditingController();
  final TextEditingController _siPasswordController = TextEditingController();
  final TextEditingController _rpDiscordController = TextEditingController();

  final TextEditingController _suDiscordController = TextEditingController();
  final TextEditingController _suUsernameController = TextEditingController();
  final TextEditingController _suDisplayController = TextEditingController();
  final TextEditingController _suPasswordController = TextEditingController();
  final TextEditingController _suPassword2Controller = TextEditingController();

  final List<TextEditingController> _otpControllers =
      List<TextEditingController>.generate(6, (_) => TextEditingController());
  final List<FocusNode> _otpFocusNodes =
      List<FocusNode>.generate(6, (_) => FocusNode());
  final TextEditingController _otpNewPassController = TextEditingController();
  final TextEditingController _otpNewPass2Controller = TextEditingController();

  bool _isDiscordLoading = false;
  bool _isDemoLoading = false;
  bool _isAccountBusy = false;
  bool _showIdHelp = false;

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
    _codeController.dispose();
    _siIdentifierController.dispose();
    _siPasswordController.dispose();
    _rpDiscordController.dispose();
    _suDiscordController.dispose();
    _suUsernameController.dispose();
    _suDisplayController.dispose();
    _suPasswordController.dispose();
    _suPassword2Controller.dispose();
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
    context.go('/community-chat');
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

  Future<void> _handleDeviceLogin() async {
    final String code = _codeController.text.trim();
    if (code.isEmpty) return;

    final bool success = await _auth.redeemDeviceCode(code);
    if (success) _routeAfterAuth();
  }

  Future<void> _handlePasteAndLogin() async {
    final bool success = await _auth.checkClipboardForCode();
    if (success) _routeAfterAuth();
  }

  void _copyDiscordLoginLink() {
    final String url = _auth.browserLoginUrl;
    Clipboard.setData(ClipboardData(text: url));
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        content: Text(
          'Sign-in link copied!\nOpen in any browser (Chrome, Firefox, Edge, or Incognito) to sign in with your desired Discord account.',
        ),
        duration: Duration(seconds: 4),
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
    return _otpControllers.map((TextEditingController c) => c.text.trim()).join();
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
        _dmInstructions = dmFailure.instructions ??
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

  Future<void> _handleSignInSubmit() async {
    final String id = _siIdentifierController.text.trim();
    final String password = _siPasswordController.text;
    if (id.isEmpty || password.isEmpty) {
      setState(
          () => _localError = 'Enter your username or Discord ID and password.');
      return;
    }
    setState(() {
      _isAccountBusy = true;
      _localError = null;
    });
    final AccountAuthResult res = await _auth.loginWithPassword(
      identifier: id,
      password: password,
    );
    if (!mounted) return;
    setState(() => _isAccountBusy = false);
    if (res.ok) {
      _routeAfterAuth();
    } else {
      setState(() => _localError = res.error);
    }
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
    final AccountAuthResult res =
        await _auth.requestPasswordReset(discordId: id);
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
      _openOtpPanel(
        kind: _OtpFlowKind.reset,
        resendAfter: 0,
        dmFailure: res,
      );
    } else {
      setState(() => _localError = res.error);
    }
  }

  Future<void> _handleSignupSubmit() async {
    final String discordId = _suDiscordController.text.trim();
    final String username = _suUsernameController.text.trim();
    final String displayName = _suDisplayController.text.trim();
    final String password = _suPasswordController.text;
    final String password2 = _suPassword2Controller.text;

    if (discordId.isEmpty) {
      setState(() => _localError = 'Enter your Discord User ID or username.');
      return;
    }
    if (username.isEmpty) {
      setState(() => _localError = 'Choose an app username.');
      return;
    }
    if (password.length < 8) {
      setState(
          () => _localError = 'Password must be at least 8 characters.');
      return;
    }
    if (password != password2) {
      setState(() => _localError = 'Passwords do not match.');
      return;
    }

    setState(() {
      _isAccountBusy = true;
      _localError = null;
    });
    final AccountAuthResult res = await _auth.requestSignupOtp(
      discordId: discordId,
      username: username,
      displayName: displayName,
      password: password,
    );
    if (!mounted) return;
    setState(() => _isAccountBusy = false);
    if (res.ok) {
      _openOtpPanel(
        kind: _OtpFlowKind.signup,
        discordUserId: res.discordUserId,
        discordLabel: res.discordLabel,
        resendAfter: res.resendAfterSeconds,
      );
    } else if (res.code == 'DM_CLOSED' ||
        (res.inviteUrl != null && res.inviteUrl!.isNotEmpty)) {
      _openOtpPanel(
        kind: _OtpFlowKind.signup,
        resendAfter: 0,
        dmFailure: res,
      );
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

    if (_otpKind == _OtpFlowKind.reset) {
      final String pass = _otpNewPassController.text;
      final String pass2 = _otpNewPass2Controller.text;
      if (pass.length < 8) {
        setState(
            () => _localError = 'New password must be at least 8 characters.');
        return;
      }
      if (pass != pass2) {
        setState(() => _localError = 'New passwords do not match.');
        return;
      }
    }

    setState(() {
      _isAccountBusy = true;
      _localError = null;
    });

    final AccountAuthResult res = _otpKind == _OtpFlowKind.reset
        ? await _auth.verifyPasswordReset(
            discordUserId: _pendingDiscordUserId!,
            otp: code,
            password: _otpNewPassController.text,
          )
        : await _auth.verifySignupOtp(
            discordUserId: _pendingDiscordUserId!,
            otp: code,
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

    final AccountAuthResult res = _otpKind == _OtpFlowKind.reset
        ? await _auth.requestPasswordReset(
            discordId: _pendingResetIdentifier ?? _rpDiscordController.text,
          )
        : await _auth.requestSignupOtp(
            discordId: _suDiscordController.text,
            username: _suUsernameController.text,
            displayName: _suDisplayController.text,
            password: _suPasswordController.text,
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
    final Color surface =
        isDark ? AppColors.darkSurface : AppColors.lightSurface;
    final Color border = isDark ? AppColors.darkBorder : AppColors.lightBorder;
    final Color secondaryText =
        isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;
    final Color mutedText =
        isDark ? AppColors.textMutedDark : AppColors.textMutedLight;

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
                      width: 80,
                      height: 80,
                      decoration: BoxDecoration(
                        gradient: const RadialGradient(
                          colors: [
                            AppColors.goldLight,
                            AppColors.goldDark,
                          ],
                        ),
                        shape: BoxShape.circle,
                        boxShadow: [
                          BoxShadow(
                            color: AppColors.gold.withValues(alpha: 0.35),
                            blurRadius: 28,
                            spreadRadius: 4,
                          ),
                        ],
                      ),
                      child: const Center(
                        child: Text(
                          '🌙',
                          style: TextStyle(fontSize: 42),
                        ),
                      ),
                    ),
                    const SizedBox(height: 18),
                    ShaderMask(
                      shaderCallback: (Rect bounds) => LinearGradient(
                        colors: [
                          isDark
                              ? AppColors.textPrimaryDark
                              : AppColors.textPrimaryLight,
                          AppColors.goldLight,
                        ],
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                      ).createShader(bounds),
                      child: const Text(
                        'MoonStomper',
                        style: TextStyle(
                          fontSize: 32,
                          fontWeight: FontWeight.w800,
                          letterSpacing: -0.8,
                          color: Colors.white,
                        ),
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Where Winds Meet Community Portal · Discord Mirror',
                      style: TextStyle(
                        fontSize: 13.5,
                        color: secondaryText,
                        fontWeight: FontWeight.w400,
                      ),
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 22),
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
                    if (_isDiscordLoading) ...[
                      _buildDiscordLoadingCard(),
                    ],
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
                          duration: const Duration(milliseconds: 220),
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
      case _AuthViewMode.otpSignup:
        return KeyedSubtree(
          key: const ValueKey<String>('view_otp_signup'),
          child: _buildSignUpTab(secondaryText),
        );
      case _AuthViewMode.pairCode:
        return KeyedSubtree(
          key: const ValueKey<String>('view_pair_code'),
          child: _buildCodeTab(),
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
        Wrap(
          alignment: WrapAlignment.center,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 6,
          children: [
            const Text('Discord', style: AppTypography.heading15Bold),
            Text(
              '· Recommended',
              style: TextStyle(fontSize: 12, color: secondaryText),
            ),
          ],
        ),
        const SizedBox(height: 10),
        AppButton(
          label: 'Continue with Discord',
          icon: Icons.sports_esports,
          customBackgroundColor: AppColors.discordBlurple,
          customForegroundColor: Colors.white,
          isLoading: _isDiscordLoading,
          onPressed: _handleDiscordLogin,
        ),
        const SizedBox(height: 6),
        Text(
          'Initial sign-up syncs your Discord Player Card automatically. Copy Link for 2nd Browser below if needed.',
          style: TextStyle(fontSize: 11.5, color: secondaryText, height: 1.35),
          textAlign: TextAlign.center,
        ),
        Center(
          child: InkWell(
            onTap: _copyDiscordLoginLink,
            borderRadius: BorderRadius.circular(6),
            child: const Padding(
              padding: AppSpacing.h8v4,
              child: Text(
                'Copy Discord browser link',
                style: TextStyle(
                  fontSize: 11.5,
                  color: AppColors.goldLight,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
        ),
        const SizedBox(height: 12),
        Row(
          children: [
            Expanded(child: Divider(color: border, height: 1)),
            Flexible(
              flex: 0,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8),
                child: Text(
                  'or password',
                  style: TextStyle(fontSize: 11.5, color: secondaryText),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ),
            Expanded(child: Divider(color: border, height: 1)),
          ],
        ),
        const SizedBox(height: 12),
        AppTextField(
          label: 'Username or Discord ID',
          hint: 'wanderer or 123456789012345678',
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
        const SizedBox(height: 12),
        AppButton(
          label: 'Sign In',
          icon: Icons.login,
          isLoading: _isAccountBusy,
          onPressed: _handleSignInSubmit,
        ),
        const SizedBox(height: 4),
        Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            TextButton(
              onPressed: _isAccountBusy
                  ? null
                  : () => setState(() {
                        _viewMode = _AuthViewMode.forgot;
                        _localError = null;
                      }),
              child: const Text('Forgot password?'),
            ),
            TextButton(
              onPressed: _isAccountBusy
                  ? null
                  : () => setState(() {
                        _viewMode = _AuthViewMode.otpSignup;
                        _localError = null;
                      }),
              child: const Text('Verify with Discord ID'),
            ),
          ],
        ),
        Divider(color: border, height: 18),
        Wrap(
          alignment: WrapAlignment.center,
          spacing: 12,
          runSpacing: 4,
          children: [
            TextButton.icon(
              onPressed: _isDemoLoading ? null : _handleDemoLogin,
              icon: const Icon(Icons.flash_on_outlined, size: 15),
              label: Text(_isDemoLoading ? 'Starting...' : 'Quick Demo'),
            ),
            TextButton.icon(
              onPressed: () => setState(() {
                _viewMode = _AuthViewMode.pairCode;
                _localError = null;
              }),
              icon: const Icon(Icons.pin_outlined, size: 15),
              label: const Text('Pair Code'),
            ),
          ],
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
        border:
            Border.all(color: AppColors.discordBlurple.withValues(alpha: 0.5)),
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
                  valueColor:
                      AlwaysStoppedAnimation<Color>(AppColors.discordBlurple),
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
          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: _copyDiscordLoginLink,
                  icon: const Icon(Icons.link, size: 15),
                  label: const Text('Copy Browser Link'),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: AppColors.goldLight,
                    side: BorderSide(
                      color: AppColors.gold.withValues(alpha: 0.5),
                    ),
                    padding: AppSpacing.v10,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: _handlePasteAndLogin,
                  icon: const Icon(Icons.content_paste, size: 15),
                  label: const Text('Auto-Paste Code'),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: AppColors.discordBlurple,
                    side: BorderSide(
                      color: AppColors.discordBlurple.withValues(alpha: 0.5),
                    ),
                    padding: AppSpacing.v10,
                  ),
                ),
              ),
            ],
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
          child: const Text('Back to Sign In'),
        ),
      ],
    );
  }

  Widget _buildSignUpTab(Color secondaryText) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Text(
          'Create Permanent Account',
          style: AppTypography.heading16Bold,
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 6),
        Text(
          'Verify once via Discord Bot DM OTP to keep your profile, DMs, and groups forever.',
          style: TextStyle(fontSize: 12.5, color: secondaryText, height: 1.4),
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 14),
        Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Expanded(
              child: AppTextField(
                label: 'Discord User ID or Username',
                hint: '123456789012345678',
                controller: _suDiscordController,
                prefixIcon: const Icon(Icons.fingerprint),
              ),
            ),
            const SizedBox(width: 8),
            Tooltip(
              message: 'How to find your Discord User ID',
              child: IconButton(
                onPressed: () => setState(() => _showIdHelp = !_showIdHelp),
                icon: Icon(
                  _showIdHelp ? Icons.help : Icons.help_outline,
                  color: AppColors.goldLight,
                ),
                tooltip: 'How to copy your Discord User ID',
              ),
            ),
          ],
        ),
        if (_showIdHelp) ...[
          const SizedBox(height: 8),
          Container(
            padding: AppSpacing.all12,
            decoration: BoxDecoration(
              color: AppColors.violetGlow,
              borderRadius: BorderRadius.circular(10),
              border: Border.all(
                color: AppColors.violet.withValues(alpha: 0.45),
              ),
            ),
            child: const Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'How to copy your Discord User ID',
                  style: TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5),
                ),
                SizedBox(height: 4),
                Text(
                  '1. Open Discord → User Settings → Advanced.\n'
                  '2. Enable Developer Mode.\n'
                  '3. Right-click or tap your profile → Copy User ID.',
                  style: TextStyle(fontSize: 12, height: 1.4),
                ),
              ],
            ),
          ),
        ],
        const SizedBox(height: 10),
        AppTextField(
          label: 'App Username',
          hint: 'wanderer',
          controller: _suUsernameController,
          prefixIcon: const Icon(Icons.alternate_email),
        ),
        const SizedBox(height: 10),
        AppTextField(
          label: 'Display Name (optional)',
          hint: 'Wandering Blade',
          controller: _suDisplayController,
          prefixIcon: const Icon(Icons.badge_outlined),
        ),
        const SizedBox(height: 10),
        AppTextField(
          label: 'Password',
          hint: '8+ chars with letter & number',
          controller: _suPasswordController,
          obscureText: true,
          prefixIcon: const Icon(Icons.lock_outline),
        ),
        const SizedBox(height: 10),
        AppTextField(
          label: 'Confirm Password',
          hint: 'Repeat password',
          controller: _suPassword2Controller,
          obscureText: true,
          prefixIcon: const Icon(Icons.lock_reset),
        ),
        const SizedBox(height: 14),
        AppButton(
          label: 'Send OTP via Discord DM',
          icon: Icons.mark_chat_unread_outlined,
          isLoading: _isAccountBusy,
          onPressed: _handleSignupSubmit,
        ),
        const SizedBox(height: 8),
        TextButton(
          onPressed: _isAccountBusy
              ? null
              : () => setState(() {
                    _viewMode = _AuthViewMode.main;
                    _localError = null;
                  }),
          child: const Text('Back to Sign In'),
        ),
      ],
    );
  }

  Widget _buildOtpPanel(bool isDark, Color secondaryText) {
    final bool isReset = _otpKind == _OtpFlowKind.reset;
    final Color boxFill = isDark ? AppColors.darkCanvas : AppColors.lightCanvas;
    final Color boxBorder =
        isDark ? AppColors.darkBorderLight : AppColors.lightBorderLight;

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
                      isReset ? 'Reset Your Password' : 'Check Your Discord DMs',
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
                  padding: EdgeInsets.symmetric(horizontal: index == 0 || index == 5 ? 2 : 3),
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
                        contentPadding:
                            const EdgeInsets.symmetric(vertical: 12),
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

  Widget _buildCodeTab() {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Text(
          '12-Digit Pairing Code',
          style: AppTypography.heading15Bold,
        ),
        const SizedBox(height: 4),
        const Text(
          'Enter the code generated from the web portal login.',
          style: AppTypography.caption12Secondary,
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 16),
        AppTextField(
          label: 'Pairing Code',
          hint: '123456789012',
          controller: _codeController,
          prefixIcon: const Icon(Icons.lock_outline),
        ),
        const SizedBox(height: 14),
        Row(
          children: [
            Expanded(
              child: OutlinedButton.icon(
                onPressed: _handlePasteAndLogin,
                icon: const Icon(Icons.content_paste, size: 14),
                label: const Text('Paste Code', style: AppTypography.caption12),
                style: OutlinedButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: 11),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(10),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: ElevatedButton(
                onPressed: _auth.isLoading ? null : _handleDeviceLogin,
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppColors.gold,
                  foregroundColor: Colors.black,
                  padding: const EdgeInsets.symmetric(vertical: 11),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(10),
                  ),
                ),
                child: const Text(
                  'Submit',
                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 8),
        TextButton(
          onPressed: () => setState(() {
            _viewMode = _AuthViewMode.main;
            _localError = null;
          }),
          child: const Text('Back to Sign In'),
        ),
      ],
    );
  }
}
