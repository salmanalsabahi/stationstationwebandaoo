import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';
import '../models/dawrak_models.dart';

class LocalStorageService {
  static const String defaultServerUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://dawrak.yourdomain.com',
  );

  static const String _kServerUrl = 'dawrak_server_url';
  static const String _kAuthToken = 'dawrak_auth_token';
  static const String _kAuthUser = 'dawrak_auth_user';
  static const String _kNightMode = 'dawrak_night_mode';
  static const String _kCachedBooking = 'dawrak_cached_active_booking';
  static const String _kCachedBookingAt = 'dawrak_cached_active_booking_at';
  static const String _kCachedStations = 'dawrak_cached_stations';
  static const String _kCachedRules = 'dawrak_cached_rules';
  static const String _kOfflineQueue = 'dawrak_offline_sync_queue';
  static const String _kVoiceEnabled = 'dawrak_station_voice_enabled';

  final SharedPreferences _prefs;

  LocalStorageService(this._prefs);

  static Future<LocalStorageService> init() async {
    final prefs = await SharedPreferences.getInstance();
    return LocalStorageService(prefs);
  }

  String get serverUrl {
    final saved = _prefs.getString(_kServerUrl)?.trim();
    if (saved != null && saved.isNotEmpty) {
      return _normalizeUrl(saved);
    }
    return _normalizeUrl(defaultServerUrl);
  }

  Future<void> setServerUrl(String url) async {
    await _prefs.setString(_kServerUrl, _normalizeUrl(url));
  }

  String _normalizeUrl(String raw) {
    var clean = raw.trim();
    while (clean.endsWith('/')) {
      clean = clean.substring(0, clean.length - 1);
    }
    return clean;
  }

  String? get authToken => _prefs.getString(_kAuthToken);

  Future<void> saveSession(String token, AuthUser user) async {
    await _prefs.setString(_kAuthToken, token);
    await _prefs.setString(_kAuthUser, jsonEncode(user.toJson()));
  }

  AuthUser? get cachedUser {
    final raw = _prefs.getString(_kAuthUser);
    if (raw == null || raw.isEmpty) return null;
    try {
      return AuthUser.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      return null;
    }
  }

  Future<void> clearSession() async {
    await _prefs.remove(_kAuthToken);
    await _prefs.remove(_kAuthUser);
    await _prefs.remove(_kCachedBooking);
    await _prefs.remove(_kCachedBookingAt);
  }

  bool get nightMode => _prefs.getBool(_kNightMode) ?? false;

  Future<void> setNightMode(bool value) async {
    await _prefs.setBool(_kNightMode, value);
  }

  bool get voiceEnabled => _prefs.getBool(_kVoiceEnabled) ?? true;

  Future<void> setVoiceEnabled(bool value) async {
    await _prefs.setBool(_kVoiceEnabled, value);
  }

  // Driver offline QR ticket cache
  Future<void> saveActiveBooking(BookingDetail? booking) async {
    if (booking == null) {
      await _prefs.remove(_kCachedBooking);
      await _prefs.remove(_kCachedBookingAt);
      return;
    }
    await _prefs.setString(_kCachedBooking, jsonEncode(booking.toJson()));
    await _prefs.setString(_kCachedBookingAt, DateTime.now().toIso8601String());
  }

  BookingDetail? get cachedActiveBooking {
    final raw = _prefs.getString(_kCachedBooking);
    if (raw == null || raw.isEmpty) return null;
    try {
      return BookingDetail.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      return null;
    }
  }

  String? get cachedActiveBookingAt => _prefs.getString(_kCachedBookingAt);

  // Driver cached stations + rules
  Future<void> saveStationsCache(List<PublicStation> stations, BookingRules rules) async {
    await _prefs.setString(
      _kCachedStations,
      jsonEncode(stations.map((s) => s.toJson()).toList()),
    );
    await _prefs.setString(_kCachedRules, jsonEncode(rules.toJson()));
  }

  List<PublicStation> get cachedStations {
    final raw = _prefs.getString(_kCachedStations);
    if (raw == null || raw.isEmpty) return [];
    try {
      final list = jsonDecode(raw) as List<dynamic>;
      return list
          .whereType<Map<String, dynamic>>()
          .map(PublicStation.fromJson)
          .toList();
    } catch (_) {
      return [];
    }
  }

  BookingRules get cachedRules {
    final raw = _prefs.getString(_kCachedRules);
    if (raw == null || raw.isEmpty) return BookingRules.defaults();
    try {
      return BookingRules.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      return BookingRules.defaults();
    }
  }

  // Station Staff Offline Sync Queue
  List<OfflineAction> loadOfflineQueue() {
    final raw = _prefs.getString(_kOfflineQueue);
    if (raw == null || raw.isEmpty) return [];
    try {
      final list = jsonDecode(raw) as List<dynamic>;
      return list
          .whereType<Map<String, dynamic>>()
          .map(OfflineAction.fromJson)
          .toList();
    } catch (_) {
      return [];
    }
  }

  Future<void> saveOfflineQueue(List<OfflineAction> actions) async {
    await _prefs.setString(
      _kOfflineQueue,
      jsonEncode(actions.map((a) => a.toJson()).toList()),
    );
  }
}
