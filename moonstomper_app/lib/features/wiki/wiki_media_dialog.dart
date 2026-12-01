import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/utils/responsive.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_text_field.dart';

class WikiMediaDialog extends StatefulWidget {
  final void Function(String mediaUrl, String filename)? onSelectMedia;

  const WikiMediaDialog({
    super.key,
    this.onSelectMedia,
  });

  @override
  State<WikiMediaDialog> createState() => _WikiMediaDialogState();
}

class _WikiMediaDialogState extends State<WikiMediaDialog> {
  bool _isLoading = true;
  String? _errorMessage;
  List<Map<String, dynamic>> _mediaItems = <Map<String, dynamic>>[];
  String _searchQuery = '';
  bool _isUploading = false;

  @override
  void initState() {
    super.initState();
    _fetchMedia();
  }

  Future<void> _fetchMedia() async {
    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });

    try {
      final dynamic res = await ApiClient.instance.get(
        _searchQuery.isNotEmpty
            ? '${ApiEndpoints.wikiMediaList}?search=${Uri.encodeComponent(_searchQuery)}'
            : ApiEndpoints.wikiMediaList,
      );

      if (res is Map && res['items'] is List) {
        final List<dynamic> list = res['items'] as List<dynamic>;
        setState(() {
          _mediaItems = list
              .map((item) => Map<String, dynamic>.from(item as Map))
              .toList();
          _isLoading = false;
        });
      } else if (res is List) {
        setState(() {
          _mediaItems = res
              .map((item) => Map<String, dynamic>.from(item as Map))
              .toList();
          _isLoading = false;
        });
      } else {
        setState(() {
          _mediaItems = <Map<String, dynamic>>[];
          _isLoading = false;
        });
      }
    } catch (e) {
      setState(() {
        _errorMessage = 'Failed to load media assets: $e';
        _isLoading = false;
      });
    }
  }

  Future<void> _uploadFromPathDialog() async {
    final TextEditingController pathCtrl = TextEditingController();
    String? localError;

    final String? path = await showDialog<String>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (context, setSubState) => AlertDialog(
          backgroundColor: AppColors.darkBackground,
          title: const Row(
            children: [
              Icon(Icons.upload_file, color: AppColors.gold, size: 20),
              SizedBox(width: 8),
              Text('Upload Media File', style: TextStyle(fontSize: 16)),
            ],
          ),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Enter local file path on your desktop (e.g. C:\\Images\\guide_boss.png):',
                style: TextStyle(
                    fontSize: 12.5, color: AppColors.textSecondaryDark),
              ),
              const SizedBox(height: 10),
              AppTextField(
                controller: pathCtrl,
                hint: 'C:\\path\\to\\image.png',
              ),
              if (localError != null) ...[
                const SizedBox(height: 8),
                Text(localError!,
                    style: const TextStyle(
                        color: AppColors.crimson, fontSize: 12)),
              ],
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            ElevatedButton(
              style: ElevatedButton.styleFrom(
                  backgroundColor: AppColors.gold,
                  foregroundColor: Colors.black),
              onPressed: () {
                final String p = pathCtrl.text.trim();
                if (p.isEmpty) {
                  setSubState(() => localError = 'Please provide a file path');
                  return;
                }
                final File f = File(p);
                if (!f.existsSync()) {
                  setSubState(() =>
                      localError = 'File does not exist at specified path');
                  return;
                }
                Navigator.pop(ctx, p);
              },
              child: const Text('Upload'),
            ),
          ],
        ),
      ),
    );

    if (path == null) return;

    setState(() => _isUploading = true);

    try {
      final File file = File(path);
      final List<int> bytes = await file.readAsBytes();
      final String filename = path.split(RegExp(r'[\\/]')).last;

      final dynamic res = await ApiClient.instance.uploadMultipart(
        ApiEndpoints.wikiMediaUpload,
        fileBytes: bytes,
        filename: filename,
        fieldName: 'file',
      );

      if (mounted) {
        if (res is Map && res['error'] != null) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
                content: Text('Upload failed: ${res['error']}'),
                backgroundColor: AppColors.crimson),
          );
        } else {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
                content: Text('Successfully uploaded $filename'),
                backgroundColor: AppColors.jade),
          );
          _fetchMedia();
        }
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text('Upload error: $e'),
              backgroundColor: AppColors.crimson),
        );
      }
    } finally {
      if (mounted) {
        setState(() => _isUploading = false);
      }
    }
  }

  Future<void> _deleteMedia(String id, String filename) async {
    final bool? confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppColors.darkBackground,
        title: Text('Delete $filename?'),
        content: const Text(
          'Are you sure you want to delete this media asset? Any articles referencing this URL may display broken images.',
          style: TextStyle(fontSize: 13, color: AppColors.textSecondaryDark),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.crimson,
                foregroundColor: Colors.white),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );

    if (confirm != true) return;

    try {
      final dynamic res =
          await ApiClient.instance.delete(ApiEndpoints.wikiMediaDelete(id));
      if (mounted) {
        if (res is Map && res['error'] != null) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
                content: Text('Delete failed: ${res['error']}'),
                backgroundColor: AppColors.crimson),
          );
        } else {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
                content: Text('Media deleted'),
                backgroundColor: AppColors.jade),
          );
          _fetchMedia();
        }
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text('Delete error: $e'),
              backgroundColor: AppColors.crimson),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      backgroundColor: AppColors.darkBackground,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: const BorderSide(color: AppColors.darkBorder),
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 820, maxHeight: 680),
        child: Padding(
          padding: const EdgeInsets.all(24.0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [

              Row(
                children: [
                  const Icon(Icons.perm_media_outlined,
                      color: AppColors.gold, size: 24),
                  const SizedBox(width: 10),
                  const Expanded(
                    child: Text(
                      'Wiki Media & Asset Library',
                      style:
                          TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
                    ),
                  ),


                  AppButton(
                    label: Responsive.isCompact(context)
                        ? 'Upload (Desktop)'
                        : (_isUploading ? 'Uploading...' : 'Upload Media File'),
                    icon: Icons.upload,
                    variant: AppButtonVariant.primary,
                    isLoading: _isUploading,
                    onPressed: Responsive.isCompact(context) || _isUploading
                        ? null
                        : _uploadFromPathDialog,
                  ),
                  const SizedBox(width: 8),
                  IconButton(
                    icon: const Icon(Icons.close, size: 20),
                    onPressed: () => Navigator.pop(context),
                  ),
                ],
              ),
              const SizedBox(height: 14),


              Row(
                children: [
                  Expanded(
                    child: TextField(
                      decoration: InputDecoration(
                        hintText: 'Search media by filename...',
                        prefixIcon: const Icon(Icons.search,
                            size: 18, color: AppColors.textSecondaryDark),
                        filled: true,
                        fillColor: AppColors.darkCard,
                        contentPadding: const EdgeInsets.symmetric(
                            horizontal: 14, vertical: 10),
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(8),
                          borderSide:
                              const BorderSide(color: AppColors.darkBorder),
                        ),
                      ),
                      onChanged: (val) {
                        _searchQuery = val.trim();
                        _fetchMedia();
                      },
                    ),
                  ),
                  const SizedBox(width: 8),
                  IconButton(
                    icon: const Icon(Icons.refresh, size: 20),
                    onPressed: _fetchMedia,
                  ),
                ],
              ),
              const SizedBox(height: 16),
              const Divider(height: 1, color: AppColors.darkBorder),
              const SizedBox(height: 16),


              Expanded(
                child: _buildMediaGrid(),
              ),

              const SizedBox(height: 14),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  AppButton(
                    label: 'Done',
                    variant: AppButtonVariant.secondary,
                    onPressed: () => Navigator.pop(context),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildMediaGrid() {
    if (_isLoading) {
      return const Center(
          child: CircularProgressIndicator(color: AppColors.gold));
    }

    if (_errorMessage != null) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.error_outline, color: AppColors.crimson, size: 36),
            const SizedBox(height: 8),
            Text(_errorMessage!,
                style: const TextStyle(color: AppColors.crimson, fontSize: 13)),
            const SizedBox(height: 12),
            AppButton(
                label: 'Retry',
                icon: Icons.refresh,
                variant: AppButtonVariant.secondary,
                onPressed: _fetchMedia),
          ],
        ),
      );
    }

    if (_mediaItems.isEmpty) {
      return const Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.photo_library_outlined,
                size: 48, color: AppColors.textMutedDark),
            SizedBox(height: 10),
            Text(
              'No media files found in library.\nClick "Upload Media File" above to upload screenshots, diagrams, and banners.',
              textAlign: TextAlign.center,
              style: TextStyle(
                  color: AppColors.textSecondaryDark,
                  fontSize: 13.5,
                  height: 1.5),
            ),
          ],
        ),
      );
    }

    return GridView.builder(
      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: 3,
        crossAxisSpacing: 12,
        mainAxisSpacing: 12,
        childAspectRatio: 1.15,
      ),
      itemCount: _mediaItems.length,
      itemBuilder: (context, index) {
        final Map<String, dynamic> item = _mediaItems[index];
        final String id = item['id']?.toString() ?? '';
        final String filename = item['filename']?.toString() ?? 'Asset';
        String url = item['url']?.toString() ?? '';
        final int sizeBytes = (item['size_bytes'] as num?)?.toInt() ?? 0;
        final String sizeLabel = sizeBytes > 1024 * 1024
            ? '${(sizeBytes / (1024 * 1024)).toStringAsFixed(1)} MB'
            : '${(sizeBytes / 1024).toStringAsFixed(0)} KB';

        if (url.startsWith('/')) {
          url = '${ApiClient.instance.baseUrl}$url';
        }

        return Container(
          decoration: BoxDecoration(
            color: AppColors.darkCard,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: AppColors.darkBorder),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [

              Expanded(
                child: ClipRRect(
                  borderRadius:
                      const BorderRadius.vertical(top: Radius.circular(8)),
                  child: Container(
                    color: AppColors.wikiMediaBackdrop,
                    child: Image.network(
                      url,
                      fit: BoxFit.cover,
                      errorBuilder: (_, __, ___) => const Center(
                        child: Icon(Icons.image,
                            size: 36, color: AppColors.textMutedDark),
                      ),
                    ),
                  ),
                ),
              ),

              Padding(
                padding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      filename,
                      style: const TextStyle(
                          fontWeight: FontWeight.bold, fontSize: 12),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    const SizedBox(height: 2),
                    Text(sizeLabel,
                        style: const TextStyle(
                            fontSize: 10.5, color: AppColors.textMutedDark)),
                    const SizedBox(height: 6),
                    Row(
                      children: [
                        if (widget.onSelectMedia != null)
                          Expanded(
                            child: AppButton(
                              label: 'Insert',
                              icon: Icons.add,
                              variant: AppButtonVariant.primary,
                              onPressed: () {
                                widget.onSelectMedia!(url, filename);
                                Navigator.pop(context);
                              },
                            ),
                          )
                        else ...[
                          Expanded(
                            child: OutlinedButton.icon(
                              icon: const Icon(Icons.copy, size: 12),
                              label: const Text('Copy URL',
                                  style: TextStyle(fontSize: 10.5)),
                              style: OutlinedButton.styleFrom(
                                padding: EdgeInsets.zero,
                                foregroundColor: AppColors.goldLight,
                                side: const BorderSide(
                                    color: AppColors.darkBorderLight),
                              ),
                              onPressed: () {
                                Clipboard.setData(ClipboardData(text: url));
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(
                                      content:
                                          Text('Image URL copied to clipboard'),
                                      duration: Duration(seconds: 1)),
                                );
                              },
                            ),
                          ),
                          const SizedBox(width: 6),
                          IconButton(
                            icon: const Icon(Icons.delete_outline,
                                size: 16, color: AppColors.crimson),
                            tooltip: 'Delete asset',
                            padding: EdgeInsets.zero,
                            constraints: const BoxConstraints(
                                minWidth: 28, minHeight: 28),
                            onPressed: () => _deleteMedia(id, filename),
                          ),
                        ],
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}
