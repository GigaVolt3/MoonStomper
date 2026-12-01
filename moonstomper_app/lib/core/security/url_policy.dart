class UrlPolicy {
  UrlPolicy._();




  static const Set<String> updateDownloadHosts = <String>{
    'moonstepdownload.voltz-01.workers.dev',
  };



  static bool isAllowedUpdateUrl(
    String raw, {
    Set<String> allowedHosts = updateDownloadHosts,
  }) {
    final Uri? uri = Uri.tryParse(raw.trim());
    if (uri == null) return false;
    if (uri.scheme.toLowerCase() != 'https') return false;
    if (uri.host.isEmpty) return false;
    if (uri.userInfo.isNotEmpty) return false;
    if (uri.hasPort && uri.port != 443) return false;
    final String host = uri.host.toLowerCase();
    return allowedHosts.map((String h) => h.toLowerCase()).contains(host);
  }



  static bool sameOrigin(String a, String b) {
    final String? originA = _originOf(a);
    final String? originB = _originOf(b);
    return originA != null && originB != null && originA == originB;
  }






  static String? normalizeBaseUrl(String raw) {
    final Uri? uri = Uri.tryParse(raw.trim());
    if (uri == null) return null;
    final String scheme = uri.scheme.toLowerCase();
    if (scheme != 'http' && scheme != 'https') return null;
    if (uri.host.isEmpty) return null;
    if (uri.userInfo.isNotEmpty) return null;
    if (uri.hasQuery || uri.hasFragment) return null;
    return raw.trim().replaceAll(RegExp(r'/+$'), '');
  }

  static String? _originOf(String raw) {
    final Uri? uri = Uri.tryParse(raw.trim());
    if (uri == null || uri.host.isEmpty) return null;
    final String scheme = uri.scheme.toLowerCase();
    if (scheme != 'http' && scheme != 'https') return null;
    final int port = uri.hasPort ? uri.port : (scheme == 'https' ? 443 : 80);
    return '$scheme://${uri.host.toLowerCase()}:$port';
  }
}
