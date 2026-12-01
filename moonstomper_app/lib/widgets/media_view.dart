import 'package:flutter/material.dart';
import '../core/api/api_client.dart';
import '../core/api/api_endpoints.dart';
import '../core/security/url_policy.dart';
import '../core/theme/app_colors.dart';
import '../state/auth_controller.dart';

class MediaImageView extends StatefulWidget {
  final String imageUrl;
  final String? caption;
  final double maxHeight;
  final double? maxWidth;
  final BoxFit fit;
  final BorderRadius? borderRadius;

  const MediaImageView({
    super.key,
    required this.imageUrl,
    this.caption,
    this.maxHeight = 280,
    this.maxWidth,
    this.fit = BoxFit.cover,
    this.borderRadius,
  });


  static bool isVideoUrl(String rawUrl) {
    if (rawUrl.isEmpty) return false;
    final String clean = rawUrl.trim().toLowerCase().split('?').first.split('#').first;
    return clean.endsWith('.mp4') || clean.endsWith('.webm') || clean.endsWith('.mov') || clean.endsWith('.mkv');
  }


  static bool isUnfurlableGifPage(String rawUrl) {
    if (rawUrl.isEmpty) return false;
    final String clean = rawUrl.trim().toLowerCase();
    return clean.contains('tenor.com/view/') || clean.contains('giphy.com/gifs/');
  }


  static bool isImageUrl(String rawUrl) {
    if (rawUrl.isEmpty) return false;
    final String clean = rawUrl.trim().toLowerCase();


    final String pathOnly = clean.split('?').first.split('#').first;
    if (pathOnly.endsWith('.png') ||
        pathOnly.endsWith('.jpg') ||
        pathOnly.endsWith('.jpeg') ||
        pathOnly.endsWith('.gif') ||
        pathOnly.endsWith('.webp') ||
        pathOnly.endsWith('.svg') ||
        pathOnly.endsWith('.bmp') ||
        pathOnly.endsWith('.ico') ||
        pathOnly.endsWith('.jfif') ||
        pathOnly.endsWith('.avif') ||
        pathOnly.endsWith('.mp4') ||
        pathOnly.endsWith('.webm') ||
        pathOnly.endsWith('.mov')) {
      return true;
    }


    return clean.contains('cdn.discordapp.com/attachments/') ||
        clean.contains('media.discordapp.net/attachments/') ||
        clean.contains('cdn.discordapp.com/emojis/') ||
        clean.contains('cdn.discordapp.com/avatars/') ||
        clean.contains('cdn.discordapp.com/banners/') ||
        clean.contains('cdn.discordapp.com/app-assets/') ||
        clean.contains('cdn.discordapp.com/stickers/') ||
        clean.contains('/api/wiki/media/') ||
        clean.contains('/api/media/') ||
        clean.contains('/v1/media/') ||
        clean.contains('/api/stickers/') ||
        clean.contains('/api/user/storage/file/') ||
        clean.contains('images.unsplash.com') ||
        clean.contains('i.imgur.com') ||
        clean.contains('i.gyazo.com') ||
        clean.contains('media.tenor.com') ||
        clean.contains('c.tenor.com') ||
        clean.contains('tenor.com/view/') ||
        clean.contains('giphy.com/gifs/') ||
        clean.contains('i.giphy.com') ||
        clean.contains('media.giphy.com') ||
        clean.contains('giphy.com/media');
  }

  @override
  State<MediaImageView> createState() => _MediaImageViewState();
}

class _MediaImageViewState extends State<MediaImageView> {
  static final Map<String, String> _unfurlCache = <String, String>{};
  String? _directUrl;
  bool _isUnfurling = false;

  @override
  void initState() {
    super.initState();
    _checkUnfurl();
  }

  @override
  void didUpdateWidget(MediaImageView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.imageUrl != widget.imageUrl) {
      _checkUnfurl();
    }
  }

  void _checkUnfurl() {
    final String raw = widget.imageUrl.trim();
    if (MediaImageView.isUnfurlableGifPage(raw)) {
      if (_unfurlCache.containsKey(raw)) {
        _directUrl = _unfurlCache[raw];
      } else {
        _isUnfurling = true;
        _unfurlUrl(raw);
      }
    } else {
      _directUrl = raw;
    }
  }

  Future<void> _unfurlUrl(String raw) async {
    try {
      final dynamic res = await ApiClient.instance.get(
        '${ApiEndpoints.betaUnfurl}?url=${Uri.encodeComponent(raw)}',
        useCache: true,
      );
      if (res is Map<String, dynamic> && res['url'] != null) {
        final String direct = res['url'].toString();
        _unfurlCache[raw] = direct;
        if (mounted) {
          setState(() {
            _directUrl = direct;
            _isUnfurling = false;
          });
        }
        return;
      }
    } catch (_) {}

    if (mounted) {
      setState(() {
        _directUrl = raw;
        _isUnfurling = false;
      });
    }
  }


  String _resolveUrl(String target) {
    final String trimmed = target.trim();
    if (trimmed.startsWith('/')) {
      final String base = ApiClient.instance.baseUrl.replaceAll(RegExp(r'/+$'), '');
      return '$base$trimmed';
    }
    if (trimmed.startsWith('//')) {
      return 'https:$trimmed';
    }
    return trimmed;
  }

  @override
  Widget build(BuildContext context) {
    final BorderRadius radius = widget.borderRadius ?? BorderRadius.circular(10);
    final String targetUrl = _directUrl ?? widget.imageUrl;
    final String fullUrl = _resolveUrl(targetUrl);
    final bool isVideo = MediaImageView.isVideoUrl(fullUrl);



    final Map<String, String>? headers = UrlPolicy.sameOrigin(fullUrl, ApiClient.instance.baseUrl)
        ? ApiClient.instance.authHeaders
        : null;

    if (_isUnfurling) {
      return Container(
        height: 140,
        constraints: BoxConstraints(maxWidth: widget.maxWidth ?? double.infinity),
        decoration: BoxDecoration(
          borderRadius: radius,
          color: const Color(0xFF141820),
          border: Border.all(color: Colors.white.withValues(alpha: 0.1)),
        ),
        child: const Center(
          child: SizedBox(
            width: 22,
            height: 22,
            child: CircularProgressIndicator(strokeWidth: 2, color: AppColors.gold),
          ),
        ),
      );
    }

    if (isVideo) {
      return InkWell(
        onTap: () => AuthController.openUrlInBrowser(fullUrl),
        borderRadius: radius,
        child: Container(
          constraints: BoxConstraints(
            maxHeight: widget.maxHeight,
            maxWidth: widget.maxWidth ?? double.infinity,
          ),
          margin: const EdgeInsets.symmetric(vertical: 6),
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            borderRadius: radius,
            border: Border.all(color: AppColors.cyan.withValues(alpha: 0.3)),
            color: const Color(0xFF141820),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: AppColors.cyan.withValues(alpha: 0.15),
                  shape: BoxShape.circle,
                ),
                child: const Icon(Icons.play_arrow_rounded, color: AppColors.cyan, size: 24),
              ),
              const SizedBox(width: 12),
              Flexible(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      widget.caption ?? fullUrl.split('/').last.split('?').first,
                      style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Colors.white),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    const SizedBox(height: 3),
                    const Text(
                      'Video Stream • Click to play in browser',
                      style: TextStyle(fontSize: 11, color: AppColors.textSecondaryDark),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      );
    }

    return InkWell(
      onTap: () => _openLightbox(context, fullUrl, headers),
      borderRadius: radius,
      child: Container(
        constraints: BoxConstraints(
          maxHeight: widget.maxHeight,
          maxWidth: widget.maxWidth ?? double.infinity,
        ),
        margin: const EdgeInsets.symmetric(vertical: 6),
        decoration: BoxDecoration(
          borderRadius: radius,
          border: Border.all(color: Colors.white.withValues(alpha: 0.12)),
          color: const Color(0xFF141820),
        ),
        clipBehavior: Clip.antiAlias,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Flexible(
              child: Image.network(
                fullUrl,
                headers: headers,
                fit: widget.fit,
                loadingBuilder: (context, child, loadingProgress) {
                  if (loadingProgress == null) return child;
                  return Container(
                    height: 160,
                    alignment: Alignment.center,
                    color: AppColors.darkCard,
                    child: const SizedBox(
                      width: 24,
                      height: 24,
                      child: CircularProgressIndicator(strokeWidth: 2, color: AppColors.gold),
                    ),
                  );
                },
                errorBuilder: (context, error, stackTrace) {
                  return Container(
                    height: 90,
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                    alignment: Alignment.center,
                    color: AppColors.darkCard,
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        const Icon(Icons.broken_image_outlined, color: AppColors.textSecondaryDark, size: 20),
                        const SizedBox(width: 8),
                        Flexible(
                          child: Text(
                            widget.caption ?? 'Media unavailable',
                            style: const TextStyle(fontSize: 12, color: AppColors.textSecondaryDark),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        const SizedBox(width: 8),
                        IconButton(
                          icon: const Icon(Icons.open_in_new, size: 16, color: AppColors.gold),
                          tooltip: 'Open in browser',
                          onPressed: () => AuthController.openUrlInBrowser(fullUrl),
                        ),
                      ],
                    ),
                  );
                },
              ),
            ),
            if (widget.caption != null && widget.caption!.isNotEmpty)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                color: Colors.black.withValues(alpha: 0.65),
                child: Text(
                  widget.caption!,
                  style: const TextStyle(fontSize: 11, color: AppColors.textSecondaryDark, fontStyle: FontStyle.italic),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
          ],
        ),
      ),
    );
  }

  void _openLightbox(BuildContext context, String fullUrl, Map<String, String>? headers) {
    showDialog(
      context: context,
      builder: (ctx) {
        return Dialog(
          backgroundColor: Colors.transparent,
          insetPadding: const EdgeInsets.all(16),
          child: Stack(
            alignment: Alignment.center,
            children: [
              InteractiveViewer(
                maxScale: 4.0,
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(12),
                  child: Image.network(fullUrl, headers: headers, fit: BoxFit.contain),
                ),
              ),
              Positioned(
                top: 0,
                right: 0,
                child: IconButton(
                  icon: const Icon(Icons.close, color: Colors.white, size: 28),
                  style: IconButton.styleFrom(backgroundColor: Colors.black54),
                  onPressed: () => Navigator.pop(ctx),
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}
