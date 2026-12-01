import 'dart:collection';

class _CacheEntry<T> {
  final T value;
  final DateTime expiry;
  final String? etag;

  _CacheEntry({required this.value, required this.expiry, this.etag});

  bool get isExpired => DateTime.now().isAfter(expiry);
}


class LruCache<K, V> {
  final int maxEntries;
  final Duration defaultTtl;
  final LinkedHashMap<K, _CacheEntry<V>> _entries = LinkedHashMap<K, _CacheEntry<V>>();

  LruCache({this.maxEntries = 100, this.defaultTtl = const Duration(minutes: 5)});

  V? get(K key) {
    final _CacheEntry<V>? entry = _entries[key];
    if (entry == null) return null;

    if (entry.isExpired) {
      _entries.remove(key);
      return null;
    }


    _entries.remove(key);
    _entries[key] = entry;
    return entry.value;
  }






  String? getEtag(K key) {
    final _CacheEntry<V>? entry = _entries[key];
    if (entry == null) return null;
    if (entry.isExpired) {
      _entries.remove(key);
      return null;
    }
    return entry.etag;
  }

  void put(K key, V value, {Duration? ttl, String? etag}) {
    if (_entries.length >= maxEntries && !_entries.containsKey(key)) {

      final K oldestKey = _entries.keys.first;
      _entries.remove(oldestKey);
    }

    _entries[key] = _CacheEntry<V>(
      value: value,
      expiry: DateTime.now().add(ttl ?? defaultTtl),
      etag: etag,
    );
  }

  void invalidate(K key) {
    _entries.remove(key);
  }

  void clear() {
    _entries.clear();
  }

  int get length => _entries.length;
}
