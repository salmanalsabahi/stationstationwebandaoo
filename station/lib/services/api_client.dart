import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;
import '../models/dawrak_models.dart';
import 'local_storage_service.dart';

class ApiException implements Exception {
  final int statusCode;
  final String code;
  final String message;

  const ApiException({
    required this.statusCode,
    required this.code,
    required this.message,
  });

  @override
  String toString() => message;
}

class NetworkUnavailableException implements Exception {
  final String message;
  const NetworkUnavailableException([
    this.message = 'تعذر الاتصال بالخادم. تحقق من اتصال الإنترنت وحاول مجدداً.',
  ]);

  @override
  String toString() => message;
}

class ApiClient {
  final LocalStorageService storage;
  final http.Client _httpClient;

  ApiClient(this.storage, {http.Client? client}) : _httpClient = client ?? http.Client();

  String get baseUrl => storage.serverUrl;

  Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    String? idempotencyKey,
    String? overrideBaseUrl,
    Duration timeout = const Duration(seconds: 12),
  }) async {
    final targetBase = (overrideBaseUrl ?? baseUrl).trim().replaceAll(RegExp(r'/+$'), '');
    final uri = Uri.tryParse('$targetBase$path');
    if (uri == null || !uri.hasScheme || !uri.hasAuthority) {
      throw const NetworkUnavailableException('رابط السيرفر غير صالح. أدخل رابطاً يبدأ بـ https://');
    }

    final headers = <String, String>{
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    };
    final token = storage.authToken;
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }
    if (idempotencyKey != null && idempotencyKey.isNotEmpty) {
      headers['Idempotency-Key'] = idempotencyKey;
    }

    http.Response response;
    try {
      final encoded = body != null ? jsonEncode(body) : null;
      switch (method) {
        case 'GET':
          response = await _httpClient.get(uri, headers: headers).timeout(timeout);
          break;
        case 'POST':
          response = await _httpClient.post(uri, headers: headers, body: encoded).timeout(timeout);
          break;
        case 'PATCH':
          response = await _httpClient.patch(uri, headers: headers, body: encoded).timeout(timeout);
          break;
        case 'PUT':
          response = await _httpClient.put(uri, headers: headers, body: encoded).timeout(timeout);
          break;
        case 'DELETE':
          response = await _httpClient.delete(uri, headers: headers, body: encoded).timeout(timeout);
          break;
        default:
          throw UnsupportedError('Unsupported HTTP method: $method');
      }
    } on SocketException {
      throw const NetworkUnavailableException();
    } on TimeoutException {
      throw const NetworkUnavailableException('انتهت مهلة الاتصال بالسيرفر (إنترنت ضعيف أو السيرفر لا يستجيب).');
    } on http.ClientException {
      throw const NetworkUnavailableException();
    }

    Map<String, dynamic> decoded;
    try {
      final raw = utf8.decode(response.bodyBytes);
      final parsed = jsonDecode(raw);
      decoded = parsed is Map<String, dynamic> ? parsed : <String, dynamic>{};
    } catch (_) {
      throw ApiException(
        statusCode: response.statusCode,
        code: 'INVALID_RESPONSE',
        message: 'استجابة غير متوقعة من الخادم (${response.statusCode}). حاول مرة أخرى لاحقاً.',
      );
    }

    if (response.statusCode < 200 || response.statusCode >= 300 || decoded['ok'] == false) {
      throw ApiException(
        statusCode: response.statusCode,
        code: (decoded['code'] ?? 'API_ERROR').toString(),
        message: (decoded['message'] ?? 'تعذر تنفيذ الطلب حالياً.').toString(),
      );
    }

    return decoded;
  }

  // ---------------------------------------------------------------------------
  // Health & Auth
  // ---------------------------------------------------------------------------

  Future<Map<String, dynamic>> checkHealth(String customUrl) {
    return _request('GET', '/api/v1/health', overrideBaseUrl: customUrl, timeout: const Duration(seconds: 8));
  }

  Future<({String token, AuthUser user})> login({
    required String phone,
    required String password,
  }) async {
    final res = await _request('POST', '/api/v1/auth/login', body: {
      'phone': phone.trim(),
      'password': password,
    });
    return (
      token: res['token'].toString(),
      user: AuthUser.fromJson(res['user'] as Map<String, dynamic>),
    );
  }

  Future<({String token, AuthUser user})> registerDriver({
    required String name,
    required String phone,
    required String password,
  }) async {
    final res = await _request('POST', '/api/v1/auth/register', body: {
      'name': name.trim(),
      'phone': phone.trim(),
      'password': password,
    });
    return (
      token: res['token'].toString(),
      user: AuthUser.fromJson(res['user'] as Map<String, dynamic>),
    );
  }

  Future<AuthUser> fetchMe() async {
    final res = await _request('GET', '/api/v1/auth/me');
    return AuthUser.fromJson(res['user'] as Map<String, dynamic>);
  }

  Future<void> logout() async {
    try {
      await _request('POST', '/api/v1/auth/logout');
    } catch (_) {
      // Clear local session even if server unreachable
    }
  }

  // ---------------------------------------------------------------------------
  // Driver Endpoints
  // ---------------------------------------------------------------------------

  Future<List<Vehicle>> fetchVehicles() async {
    final res = await _request('GET', '/api/v1/vehicles');
    return (res['vehicles'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(Vehicle.fromJson)
        .toList();
  }

  Future<Vehicle> addVehicle({
    required String type,
    required String plateNumber,
    required String fuelType,
  }) async {
    final res = await _request('POST', '/api/v1/vehicles', body: {
      'type': type,
      'plateNumber': plateNumber.trim(),
      'fuelType': fuelType,
    });
    return Vehicle.fromJson(res['vehicle'] as Map<String, dynamic>);
  }

  Future<void> deleteVehicle(int vehicleId) async {
    await _request('DELETE', '/api/v1/vehicles/$vehicleId');
  }

  Future<({List<PublicStation> stations, BookingRules rules})> fetchPublicStations() async {
    final res = await _request('GET', '/api/v1/stations');
    final stations = (res['stations'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(PublicStation.fromJson)
        .toList();
    final rules = res['rules'] is Map<String, dynamic>
        ? BookingRules.fromJson(res['rules'] as Map<String, dynamic>)
        : BookingRules.defaults();
    await storage.saveStationsCache(stations, rules);
    return (stations: stations, rules: rules);
  }

  Future<({BookingDetail booking, String message})> createBooking({
    required int stationId,
    required int vehicleId,
    required String idempotencyKey,
  }) async {
    final res = await _request(
      'POST',
      '/api/v1/bookings',
      body: {'stationId': stationId, 'vehicleId': vehicleId},
      idempotencyKey: idempotencyKey,
    );
    final booking = BookingDetail.fromJson(res['booking'] as Map<String, dynamic>);
    await storage.saveActiveBooking(booking);
    return (booking: booking, message: (res['message'] ?? 'تم تثبيت الحجز.').toString());
  }

  Future<BookingDetail?> fetchActiveBooking() async {
    final res = await _request('GET', '/api/v1/bookings/active');
    final booking = res['booking'] is Map<String, dynamic>
        ? BookingDetail.fromJson(res['booking'] as Map<String, dynamic>)
        : null;
    await storage.saveActiveBooking(booking);
    return booking;
  }

  Future<List<BookingHistoryItem>> fetchBookingHistory() async {
    final res = await _request('GET', '/api/v1/bookings');
    return (res['bookings'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(BookingHistoryItem.fromJson)
        .toList();
  }

  Future<String> cancelBooking(int bookingId) async {
    final res = await _request('POST', '/api/v1/bookings/$bookingId/cancel');
    await storage.saveActiveBooking(null);
    return (res['message'] ?? 'تم إلغاء الحجز.').toString();
  }

  Future<({List<AppNotification> notifications, int unreadCount})> fetchNotifications() async {
    final res = await _request('GET', '/api/v1/notifications');
    final items = (res['notifications'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(AppNotification.fromJson)
        .toList();
    return (notifications: items, unreadCount: (res['unreadCount'] as num?)?.toInt() ?? 0);
  }

  Future<void> markAllNotificationsRead() async {
    await _request('POST', '/api/v1/notifications/read-all');
  }

  Future<List<BroadcastItem>> fetchBroadcasts() async {
    final res = await _request('GET', '/api/v1/broadcasts');
    return (res['broadcasts'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(BroadcastItem.fromJson)
        .toList();
  }

  Future<void> registerDeviceToken(String token, {String platform = 'android'}) async {
    await _request('POST', '/api/v1/notifications/device-token', body: {
      'token': token,
      'platform': platform,
    });
  }

  Future<void> unregisterDeviceToken(String token) async {
    try {
      await _request('DELETE', '/api/v1/notifications/device-token', body: {'token': token});
    } catch (_) {
      // Ignore unregister failure on logout or offline
    }
  }

  Future<List<ComplaintItem>> fetchComplaints() async {
    final res = await _request('GET', '/api/v1/complaints');
    return (res['complaints'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(ComplaintItem.fromJson)
        .toList();
  }

  Future<String> submitComplaint({
    int? stationId,
    int? bookingId,
    required String message,
  }) async {
    final res = await _request('POST', '/api/v1/complaints', body: {
      if (stationId != null) 'stationId': stationId,
      if (bookingId != null) 'bookingId': bookingId,
      'message': message.trim(),
    });
    return (res['message'] ?? 'تم استلام شكواك.').toString();
  }

  // ---------------------------------------------------------------------------
  // Station Staff & Manager Endpoints
  // ---------------------------------------------------------------------------

  Future<StationOverview> fetchStationOverview() async {
    final res = await _request('GET', '/api/v1/station/overview');
    return StationOverview.fromJson(res);
  }

  Future<Map<String, dynamic>> previewAllocation(Map<String, dynamic> input) async {
    final res = await _request('POST', '/api/v1/station/allocations/preview', body: input);
    return (res['plan'] as Map<String, dynamic>?) ?? {};
  }

  Future<String> createAllocation(Map<String, dynamic> input) async {
    final res = await _request('POST', '/api/v1/station/allocations', body: input);
    return (res['message'] ?? 'تم فتح الحصة بنجاح.').toString();
  }

  Future<String> controlAllocation({
    required int allocationId,
    required String action, // pause | resume | emergency-stop | close
    String? reason,
  }) async {
    final res = await _request(
      'POST',
      '/api/v1/station/allocations/$allocationId/$action',
      body: {if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim()},
    );
    return (res['message'] ?? 'تم تنفيذ الإجراء.').toString();
  }

  Future<String> callBatch(int batchId) async {
    final res = await _request('POST', '/api/v1/station/batches/$batchId/call');
    return (res['message'] ?? 'تم نداء الدفعة.').toString();
  }

  Future<String> notifySingleBooking(int bookingId) async {
    final res = await _request('POST', '/api/v1/station/bookings/$bookingId/notify');
    return (res['message'] ?? 'تم إرسال إشعار الحضور للسائق بنجاح.').toString();
  }

  Future<({BookingDetail booking, String message})> verifyArrival({
    required String code,
    required String plateNumber,
  }) async {
    final res = await _request('POST', '/api/v1/station/bookings/verify', body: {
      'code': code.trim(),
      'plateNumber': plateNumber.trim(),
    });
    return (
      booking: BookingDetail.fromJson(res['booking'] as Map<String, dynamic>),
      message: (res['message'] ?? 'تم التحقق بنجاح.').toString(),
    );
  }

  Future<String> completeFueling({
    required int bookingId,
    required double liters,
    required String idempotencyKey,
    bool isManualException = false,
    String? exceptionReason,
  }) async {
    final res = await _request(
      'POST',
      '/api/v1/station/bookings/$bookingId/fuel',
      idempotencyKey: idempotencyKey,
      body: {
        'liters': liters,
        'isManualException': isManualException,
        if (exceptionReason != null && exceptionReason.trim().isNotEmpty)
          'exceptionReason': exceptionReason.trim(),
      },
    );
    return (res['message'] ?? 'تم تأكيد التعبئة.').toString();
  }

  Future<String> recordManualException({
    required int allocationId,
    required String plateNumber,
    required double liters,
    required String reason,
  }) async {
    final res = await _request('POST', '/api/v1/station/manual-exception', body: {
      'allocationId': allocationId,
      'plateNumber': plateNumber.trim(),
      'liters': liters,
      'reason': reason.trim(),
    });
    return (res['message'] ?? 'تم تسجيل الاستثناء اليدوي.').toString();
  }

  Future<MobileAppConfig> fetchAppConfig() async {
    final res = await _request('GET', '/api/v1/app-config');
    return MobileAppConfig.fromJson((res['config'] as Map<String, dynamic>?) ?? {});
  }
}
