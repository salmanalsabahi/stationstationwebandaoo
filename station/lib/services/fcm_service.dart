import 'dart:async';
import 'dart:io' show Platform;
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'api_client.dart';

@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  try {
    await Firebase.initializeApp();
  } catch (_) {
    // Ignore if Firebase options / google-services.json are not configured yet
  }
}

class FcmPushPayload {
  final String title;
  final String body;
  final String type;

  const FcmPushPayload({
    required this.title,
    required this.body,
    required this.type,
  });
}

class FcmService {
  static const MethodChannel _nativeNotifyChannel = MethodChannel('com.example.station/notifications');
  bool _initialized = false;
  bool get isAvailable => _initialized;

  final StreamController<FcmPushPayload> _foregroundController =
      StreamController<FcmPushPayload>.broadcast();
  Stream<FcmPushPayload> get foregroundMessages => _foregroundController.stream;

  StreamSubscription<String>? _tokenRefreshSub;
  StreamSubscription<RemoteMessage>? _onMessageSub;

  Future<void> init() async {
    if (_initialized) return;
    try {
      await Firebase.initializeApp();
      _initialized = true;
    } catch (e) {
      debugPrint('[Dawrak FCM] Firebase not active yet (missing google-services.json): $e');
      _initialized = false;
      return;
    }

    try {
      FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);
      final messaging = FirebaseMessaging.instance;

      await messaging.requestPermission(
        alert: true,
        badge: true,
        sound: true,
        provisional: false,
      );

      await messaging.setForegroundNotificationPresentationOptions(
        alert: true,
        badge: true,
        sound: true,
      );

      _onMessageSub = FirebaseMessaging.onMessage.listen((RemoteMessage message) {
        final title = message.notification?.title ?? message.data['title']?.toString() ?? 'إشعار شركة النفط اليمنية';
        final body = message.notification?.body ?? message.data['body']?.toString() ?? '';
        final type = message.data['type']?.toString() ?? 'general';
        if (title.isNotEmpty || body.isNotEmpty) {
          _foregroundController.add(FcmPushPayload(title: title, body: body, type: type));
          if (!kIsWeb && Platform.isAndroid) {
            _nativeNotifyChannel.invokeMethod('show', {'title': title, 'body': body}).catchError((_) {});
          }
        }
      });
    } catch (e) {
      debugPrint('[Dawrak FCM] Messaging setup error: $e');
    }
  }

  Future<void> syncToken(ApiClient api) async {
    if (!_initialized) return;
    try {
      final messaging = FirebaseMessaging.instance;
      final token = await messaging.getToken();
      final platform = _detectPlatform();
      if (token != null && token.isNotEmpty) {
        await api.registerDeviceToken(token, platform: platform);
      }

      await _tokenRefreshSub?.cancel();
      _tokenRefreshSub = messaging.onTokenRefresh.listen((newToken) {
        if (newToken.isNotEmpty) {
          api.registerDeviceToken(newToken, platform: platform).catchError((_) {});
        }
      });
    } catch (e) {
      debugPrint('[Dawrak FCM] Token sync skipped: $e');
    }
  }

  Future<void> unregisterToken(ApiClient api) async {
    if (!_initialized) return;
    try {
      final token = await FirebaseMessaging.instance.getToken();
      if (token != null && token.isNotEmpty) {
        await api.unregisterDeviceToken(token);
      }
      await _tokenRefreshSub?.cancel();
      _tokenRefreshSub = null;
    } catch (_) {
      // Ignore unregister errors on logout
    }
  }

  String _detectPlatform() {
    if (kIsWeb) return 'web';
    try {
      if (Platform.isIOS) return 'ios';
    } catch (_) {}
    return 'android';
  }

  void dispose() {
    _tokenRefreshSub?.cancel();
    _onMessageSub?.cancel();
    _foregroundController.close();
  }
}
