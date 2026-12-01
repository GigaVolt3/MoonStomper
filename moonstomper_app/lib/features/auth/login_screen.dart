import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import '../../core/constants/app_version.dart';
import '../../core/theme/app_colors.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_text_field.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> with SingleTickerProviderStateMixin {
  late TabController _tabController;
  final TextEditingController _codeController = TextEditingController();
  final AuthController _auth = AuthController.instance;
  bool _isDiscordLoading = false;
  bool _isDemoLoading = false;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 3, vsync: this);
  }

  @override
  void dispose() {
    _tabController.dispose();
    _codeController.dispose();
    super.dispose();
  }

  Future<void> _handleDiscordLogin() async {
    setState(() => _isDiscordLoading = true);
    final bool success = await _auth.loginWithDiscord();
    if (mounted) {
      setState(() => _isDiscordLoading = false);
      if (success) {
        context.go('/community-chat');
      }
    }
  }

  Future<void> _handleDemoLogin() async {
    setState(() => _isDemoLoading = true);
    final bool success = await _auth.demoLogin();
    if (mounted) {
      setState(() => _isDemoLoading = false);
      if (success) {
        context.go('/community-chat');
      }
    }
  }

  Future<void> _handleDeviceLogin() async {
    final String code = _codeController.text.trim();
    if (code.isEmpty) return;

    final bool success = await _auth.redeemDeviceCode(code);
    if (success && mounted) {
      context.go('/community-chat');
    }
  }

  Future<void> _handlePasteAndLogin() async {
    final bool success = await _auth.checkClipboardForCode();
    if (success && mounted) {
      context.go('/community-chat');
    }
  }

  void _copyDiscordLoginLink() {
    final String url = _auth.browserLoginUrl;
    Clipboard.setData(ClipboardData(text: url));
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text('Sign-in link copied!\nOpen in any browser (Chrome, Firefox, Edge, or Incognito) to sign in with your desired Discord account.'),
        duration: const Duration(seconds: 4),
        backgroundColor: AppColors.darkSurface,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.darkCanvas,
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.symmetric(horizontal: 24.0, vertical: 32.0),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: AnimatedBuilder(
              animation: _auth,
              builder: (context, _) {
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
                      shaderCallback: (bounds) => const LinearGradient(
                        colors: [AppColors.textPrimaryDark, AppColors.goldLight],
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
                    const Text(
                      'Where Winds Meet Community Portal · Discord Mirror',
                      style: TextStyle(
                        fontSize: 13.5,
                        color: AppColors.textSecondaryDark,
                        fontWeight: FontWeight.w400,
                      ),
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 24),


                    if (_auth.errorMessage != null) ...[
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                        margin: const EdgeInsets.only(bottom: 20),
                        decoration: BoxDecoration(
                          color: AppColors.crimsonGlow,
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: AppColors.crimson.withValues(alpha: 0.6)),
                        ),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Icon(Icons.error_outline, color: AppColors.crimson, size: 20),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Text(
                                _auth.errorMessage!,
                                style: const TextStyle(color: AppColors.crimson, fontSize: 13, height: 1.3),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],


                    if (_isDiscordLoading) ...[
                      Container(
                        padding: const EdgeInsets.all(16),
                        margin: const EdgeInsets.only(bottom: 20),
                        decoration: BoxDecoration(
                          color: AppColors.discordBlurple.withValues(alpha: 0.12),
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: AppColors.discordBlurple.withValues(alpha: 0.5)),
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
                                    valueColor: AlwaysStoppedAnimation<Color>(AppColors.discordBlurple),
                                  ),
                                ),
                                SizedBox(width: 14),
                                Expanded(
                                  child: Text(
                                    'Waiting for Discord sign-in in your browser...\nThe app will automatically resume when approved.',
                                    style: TextStyle(fontSize: 13, color: AppColors.discordTextActive, height: 1.35),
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
                                      side: BorderSide(color: AppColors.gold.withValues(alpha: 0.5)),
                                      padding: const EdgeInsets.symmetric(vertical: 10),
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
                                      side: BorderSide(color: AppColors.discordBlurple.withValues(alpha: 0.5)),
                                      padding: const EdgeInsets.symmetric(vertical: 10),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ],


                    Container(
                      decoration: BoxDecoration(
                        color: AppColors.darkSurface,
                        borderRadius: BorderRadius.circular(20),
                        border: Border.all(color: AppColors.darkBorder),
                        boxShadow: [
                          BoxShadow(
                            color: Colors.black.withValues(alpha: 0.4),
                            blurRadius: 24,
                            offset: const Offset(0, 8),
                          ),
                        ],
                      ),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [

                          Container(
                            margin: const EdgeInsets.all(8),
                            padding: const EdgeInsets.all(4),
                            decoration: BoxDecoration(
                              color: AppColors.darkCanvas,
                              borderRadius: BorderRadius.circular(14),
                            ),
                            child: TabBar(
                              controller: _tabController,
                              indicator: BoxDecoration(
                                color: AppColors.darkCard,
                                borderRadius: BorderRadius.circular(10),
                                border: Border.all(color: AppColors.gold.withValues(alpha: 0.4)),
                              ),
                              indicatorSize: TabBarIndicatorSize.tab,
                              dividerColor: Colors.transparent,
                              labelColor: AppColors.goldLight,
                              unselectedLabelColor: AppColors.textSecondaryDark,
                              labelStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                              tabs: const [
                                Tab(
                                  icon: Icon(Icons.sports_esports_outlined, size: 18),
                                  text: 'Discord',
                                ),
                                Tab(
                                  icon: Icon(Icons.flash_on_outlined, size: 18),
                                  text: 'Quick Demo',
                                ),
                                Tab(
                                  icon: Icon(Icons.pin_outlined, size: 18),
                                  text: 'Pair Code',
                                ),
                              ],
                            ),
                          ),


                          Padding(
                            padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
                            child: SizedBox(
                              height: 285,
                              child: TabBarView(
                                controller: _tabController,
                                children: [

                                  _buildDiscordTab(),


                                  _buildDemoTab(),


                                  _buildCodeTab(),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 18),


                    Text(
                      'MoonStomper · Production ${AppVersion.displayVersion}',
                      style: const TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w500,
                        color: AppColors.textMutedDark,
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

  Widget _buildDiscordTab() {
    return SingleChildScrollView(
      physics: const BouncingScrollPhysics(),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
      children: [
        const Text(
          'Sign in with Discord',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
        ),
        const SizedBox(height: 6),
        const Text(
          'Access your linked Where Winds Meet servers, voice stages, and community chat seamlessly.',
          style: TextStyle(fontSize: 12.5, color: AppColors.textSecondaryDark, height: 1.4),
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 24),
        AppButton(
          label: 'Continue with Discord',
          icon: Icons.sports_esports,
          customBackgroundColor: AppColors.discordBlurple,
          customForegroundColor: Colors.white,
          isLoading: _isDiscordLoading,
          onPressed: _handleDiscordLogin,
        ),
        const SizedBox(height: 8),
        InkWell(
          onTap: _copyDiscordLoginLink,
          borderRadius: BorderRadius.circular(6),
          child: const Padding(
            padding: EdgeInsets.symmetric(horizontal: 8, vertical: 4),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.copy, size: 13, color: AppColors.goldLight),
                SizedBox(width: 6),
                Flexible(
                  child: Text(
                    'Copy Link for 2nd Browser / Account',
                    style: TextStyle(fontSize: 12, color: AppColors.goldLight, fontWeight: FontWeight.w600),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 10),
        const Row(
          mainAxisAlignment: MainAxisAlignment.center,
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.shield_outlined, size: 13, color: AppColors.jade),
            SizedBox(width: 6),
            Flexible(
              child: Text(
                'Official OAuth2 Loopback · Zero token exposure',
                style: TextStyle(fontSize: 11, color: AppColors.textMutedDark),
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ),
      ],
    ),
    );
  }

  Widget _buildDemoTab() {
    return SingleChildScrollView(
      physics: const BouncingScrollPhysics(),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
      children: [
        const Icon(Icons.explore_outlined, color: AppColors.gold, size: 36),
        const SizedBox(height: 12),
        const Text(
          'Explore Community Demo',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
        ),
        const SizedBox(height: 6),
        const Text(
          'Preview public channels, martial events, and tournament brackets as a guest wanderer.',
          style: TextStyle(fontSize: 12.5, color: AppColors.textSecondaryDark, height: 1.4),
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 20),
        AppButton(
          label: 'Launch Instant Demo',
          icon: Icons.play_arrow_rounded,
          variant: AppButtonVariant.primary,
          isLoading: _isDemoLoading,
          onPressed: _handleDemoLogin,
        ),
        const SizedBox(height: 12),
        const Text(
          'Demo sessions expire automatically after 10 minutes.',
          style: TextStyle(fontSize: 11, color: AppColors.textMutedDark),
          textAlign: TextAlign.center,
        ),
      ],
    ),
    );
  }

  Widget _buildCodeTab() {
    return SingleChildScrollView(
      physics: const BouncingScrollPhysics(),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
      children: [
        const Text(
          '12-Digit Pairing Code',
          style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
        ),
        const SizedBox(height: 4),
        const Text(
          'Enter the code generated from the web portal login.',
          style: TextStyle(fontSize: 12, color: AppColors.textSecondaryDark),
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
                label: const Text('Paste Code', style: TextStyle(fontSize: 12)),
                style: OutlinedButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: 11),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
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
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                ),
                child: const Text('Submit', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
              ),
            ),
          ],
        ),
      ],
    ),
    );
  }
}
