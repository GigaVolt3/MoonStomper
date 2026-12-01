import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/security/url_policy.dart';

void main() {
  group('UrlPolicy update download allowlist', () {
    const Set<String> hosts = <String>{'moonstepdownload.voltz-01.workers.dev'};

    test('accepts https on an allowlisted host', () {
      expect(
        UrlPolicy.isAllowedUpdateUrl(
          'https://moonstepdownload.voltz-01.workers.dev/android',
          allowedHosts: hosts,
        ),
        isTrue,
      );
    });

    test('rejects plain http even on an allowlisted host', () {
      expect(
        UrlPolicy.isAllowedUpdateUrl(
          'http://moonstepdownload.voltz-01.workers.dev/android',
          allowedHosts: hosts,
        ),
        isFalse,
      );
    });

    test('rejects https on a host outside the allowlist', () {
      expect(
        UrlPolicy.isAllowedUpdateUrl(
          'https://attacker.tld/MoonStomper.apk',
          allowedHosts: hosts,
        ),
        isFalse,
      );
    });

    test('rejects non-http schemes and malformed URLs', () {
      expect(
        UrlPolicy.isAllowedUpdateUrl('file:///tmp/MoonStomper.apk',
            allowedHosts: hosts),
        isFalse,
      );
      expect(
        UrlPolicy.isAllowedUpdateUrl('moonstomper://auth?code=1',
            allowedHosts: hosts),
        isFalse,
      );
      expect(UrlPolicy.isAllowedUpdateUrl('not a url', allowedHosts: hosts),
          isFalse);
    });

    test('rejects embedded credentials and non-default ports', () {
      expect(
        UrlPolicy.isAllowedUpdateUrl(
          'https://user:pass@moonstepdownload.voltz-01.workers.dev/a',
          allowedHosts: hosts,
        ),
        isFalse,
      );
      expect(
        UrlPolicy.isAllowedUpdateUrl(
          'https://moonstepdownload.voltz-01.workers.dev:8443/a',
          allowedHosts: hosts,
        ),
        isFalse,
      );
    });

    test('host comparison is case insensitive and allows the default port', () {
      expect(
        UrlPolicy.isAllowedUpdateUrl(
          'https://MoonStepDownload.Voltz-01.Workers.Dev:443/a',
          allowedHosts: hosts,
        ),
        isTrue,
      );
    });
  });

  group('UrlPolicy.sameOrigin', () {
    const String api = 'https://moonstomper.onrender.com';

    test('matches the exact origin', () {
      expect(
        UrlPolicy.sameOrigin('$api/api/media/1.png', '$api/'),
        isTrue,
      );
    });

    test('rejects a different host even when the path contains /api/', () {
      expect(
        UrlPolicy.sameOrigin('https://attacker.tld/api/x.png', api),
        isFalse,
      );
    });

    test('rejects a different scheme or port', () {
      expect(
        UrlPolicy.sameOrigin('http://moonstomper.onrender.com/api/x.png', api),
        isFalse,
      );
      expect(
        UrlPolicy.sameOrigin(
            'https://moonstomper.onrender.com:8443/api/x.png', api),
        isFalse,
      );
    });

    test('handles invalid and relative URLs safely', () {
      expect(UrlPolicy.sameOrigin('/api/x.png', api), isFalse);
      expect(UrlPolicy.sameOrigin('not a url', api), isFalse);
    });
  });

  group('UrlPolicy.normalizeBaseUrl', () {
    test('accepts http and https server URLs and strips trailing slashes', () {
      expect(
        UrlPolicy.normalizeBaseUrl('https://moonstomper.onrender.com///'),
        'https://moonstomper.onrender.com',
      );
      expect(
        UrlPolicy.normalizeBaseUrl('http://localhost:9303/'),
        'http://localhost:9303',
      );
    });

    test('rejects relative, credentialed, query and non-http URLs', () {
      expect(UrlPolicy.normalizeBaseUrl('/api'), isNull);
      expect(UrlPolicy.normalizeBaseUrl('moonstomper://auth'), isNull);
      expect(UrlPolicy.normalizeBaseUrl('https://user:pass@host.tld'), isNull);
      expect(UrlPolicy.normalizeBaseUrl('https://host.tld?x=1'), isNull);
      expect(UrlPolicy.normalizeBaseUrl('ftp://host.tld'), isNull);
    });
  });
}
