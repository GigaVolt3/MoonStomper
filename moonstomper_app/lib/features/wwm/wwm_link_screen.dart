import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import 'wwm_controller.dart';

/// Opens the official Where Winds Meet data tool so the user can sign in.
/// A small JS bridge polls the page's Pinia store for the game token. The
/// token is handed straight to [WwmController.onLinked] and never logged.
class WwmLinkScreen extends StatefulWidget {
  const WwmLinkScreen({super.key});

  @override
  State<WwmLinkScreen> createState() => _WwmLinkScreenState();
}

class _WwmLinkScreenState extends State<WwmLinkScreen> {
  static const String _loginUrl =
      'https://www.wherewindsmeetgame.com/m/2025h5sjgj/en/';
  static const Duration _pollInterval = Duration(milliseconds: 1500);
  static const String _tokenSource =
      "(()=>{try{const a=document.querySelector('#app').__vue_app__;"
      "const p=a.config.globalProperties.\$pinia;"
      "for(const [k,s] of p._s){if(s.token)return s.token}"
      "}catch(e){}return null})()";

  InAppWebViewController? _webController;
  Timer? _pollTimer;
  bool _pageLoading = true;
  bool _linking = false;
  bool _linked = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _pollTimer = Timer.periodic(_pollInterval, (_) => _pollToken());
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _pollTimer = null;
    super.dispose();
  }

  String? _extractToken(dynamic raw) {
    if (raw is! String) return null;
    String token = raw.trim();
    if (token.length >= 2 && token.startsWith('"') && token.endsWith('"')) {
      try {
        final dynamic decoded = jsonDecode(token);
        if (decoded is String) token = decoded.trim();
      } catch (_) {}
    }
    if (token.isEmpty ||
        token == 'null' ||
        token == 'undefined' ||
        token == 'false') {
      return null;
    }
    return token;
  }

  Future<void> _pollToken() async {
    if (_linking || _linked) return;
    final InAppWebViewController? controller = _webController;
    if (controller == null) return;
    try {
      final dynamic result =
          await controller.evaluateJavascript(source: _tokenSource);
      final String? token = _extractToken(result);
      if (token != null && token.isNotEmpty) {
        await _handleToken(token);
      }
    } catch (_) {
      // Page still loading or bridge not available yet; retry next tick.
    }
  }

  Future<void> _handleToken(String token) async {
    if (_linking || _linked) return;
    _linking = true;
    _pollTimer?.cancel();
    _pollTimer = null;
    if (mounted) {
      setState(() => _error = null);
    }
    try {
      await WwmController.instance.onLinked(token);
      if (!mounted) return;
      _linked = true;
      if (context.canPop()) {
        context.pop(true);
      } else {
        Navigator.of(context).maybePop(true);
      }
    } catch (_) {
      if (!mounted) return;
      _linking = false;
      setState(() {
        _error =
            'Could not save your Where Winds Meet login. Please try again.';
      });
      _pollTimer ??= Timer.periodic(_pollInterval, (_) => _pollToken());
    }
  }

  void _cancel() {
    _pollTimer?.cancel();
    _pollTimer = null;
    if (context.canPop()) {
      context.pop(false);
    } else {
      Navigator.of(context).maybePop(false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final ThemeData theme = Theme.of(context);
    return Scaffold(
      backgroundColor: theme.scaffoldBackgroundColor,
      body: Column(
        children: <Widget>[
          ConstrainedBox(
            // Large text must not push the login page off the screen.
            constraints: BoxConstraints(
              maxHeight: MediaQuery.sizeOf(context).height * 0.3,
            ),
            child: SingleChildScrollView(
              padding: AppSpacing.all12,
              child: AppCard(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Icon(Icons.lock_outline, size: 20, color: AppColors.gold),
                    const SizedBox(width: AppSpacing.sm),
                    Expanded(
                      child: Text(
                        'Sign in to the official Where Winds Meet data tool below. '
                        'Your game token is read on this device only and is never sent to MoonStomper. '
                        'This screen closes by itself when you are done.',
                        style: theme.textTheme.bodySmall,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
              child: Container(
                width: double.infinity,
                padding: AppSpacing.all12,
                decoration: BoxDecoration(
                  color: AppColors.crimson.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(
                      color: AppColors.crimson.withValues(alpha: 0.4)),
                ),
                child: Text(
                  _error!,
                  style: theme.textTheme.bodySmall
                      ?.copyWith(color: AppColors.crimson),
                ),
              ),
            ),
          Expanded(
            child: Stack(
              children: <Widget>[
                InAppWebView(
                  initialUrlRequest: URLRequest(url: WebUri(_loginUrl)),
                  initialSettings: InAppWebViewSettings(
                    javaScriptEnabled: true,
                    domStorageEnabled: true,
                    cacheEnabled: true,
                    thirdPartyCookiesEnabled: true,
                    mediaPlaybackRequiresUserGesture: true,
                  ),
                  onWebViewCreated: (InAppWebViewController controller) {
                    _webController = controller;
                  },
                  onLoadStop: (InAppWebViewController controller, WebUri? url) {
                    if (mounted) setState(() => _pageLoading = false);
                  },
                  onReceivedError: (
                    InAppWebViewController controller,
                    WebResourceRequest request,
                    WebResourceError error,
                  ) {
                    if ((request.isForMainFrame ?? false) && mounted) {
                      setState(() {
                        _pageLoading = false;
                        _error =
                            'Could not load the login page. Check your connection and retry.';
                      });
                    }
                  },
                ),
                if (_pageLoading || _linking)
                  Positioned.fill(
                    child: ColoredBox(
                      color: Colors.black.withValues(alpha: 0.4),
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: <Widget>[
                            CircularProgressIndicator(),
                            SizedBox(height: AppSpacing.md),
                            Text('Loading...'),
                          ],
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
          SafeArea(
            top: false,
            child: Padding(
              padding: AppSpacing.all12,
              child: SizedBox(
                width: double.infinity,
                child: AppButton(
                  label: _linking ? 'Linking...' : 'Cancel',
                  variant: AppButtonVariant.secondary,
                  onPressed: _linking ? null : _cancel,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
