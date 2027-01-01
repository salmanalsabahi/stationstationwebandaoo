import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'models/dawrak_models.dart';
import 'screens/auth_screen.dart';
import 'screens/driver_home_screen.dart';
import 'screens/station_ops_screen.dart';
import 'screens/web_admin_redirect_screen.dart';
import 'services/api_client.dart';
import 'services/fcm_service.dart';
import 'services/local_storage_service.dart';
import 'services/sync_service.dart';
import 'theme/dawrak_theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final storage = await LocalStorageService.init();
  final fcm = FcmService();
  await fcm.init();
  runApp(DawrakApp(storage: storage, fcm: fcm));
}

class DawrakApp extends StatefulWidget {
  final LocalStorageService storage;
  final FcmService fcm;

  const DawrakApp({super.key, required this.storage, required this.fcm});

  @override
  State<DawrakApp> createState() => _DawrakAppState();
}

class _DawrakAppState extends State<DawrakApp> {
  late final ApiClient _api;
  late final SyncService _syncService;

  bool _booting = true;
  bool _nightMode = false;
  AuthUser? _user;

  @override
  void initState() {
    super.initState();
    _api = ApiClient(widget.storage);
    _syncService = SyncService(api: _api, storage: widget.storage);
    _nightMode = widget.storage.nightMode;
    _restoreSession();
  }

  @override
  void dispose() {
    widget.fcm.dispose();
    _syncService.dispose();
    super.dispose();
  }

  Future<void> _restoreSession() async {
    final token = widget.storage.authToken;
    final cachedUser = widget.storage.cachedUser;
    if (token == null || token.isEmpty) {
      setState(() => _booting = false);
      return;
    }

    try {
      final freshUser = await _api.fetchMe();
      await widget.storage.saveSession(token, freshUser);
      widget.fcm.syncToken(_api).catchError((_) {});
      if (mounted) {
        setState(() {
          _user = freshUser;
          _booting = false;
        });
      }
    } on NetworkUnavailableException {
      // Offline boot: keep cached user so drivers can still show QR and staff can use sync queue
      if (mounted) {
        setState(() {
          _user = cachedUser;
          _booting = false;
        });
      }
    } catch (_) {
      await widget.storage.clearSession();
      if (mounted) {
        setState(() {
          _user = null;
          _booting = false;
        });
      }
    }
  }

  Future<void> _toggleNightMode() async {
    final next = !_nightMode;
    setState(() => _nightMode = next);
    await widget.storage.setNightMode(next);
  }

  Future<void> _handleLogout() async {
    await widget.fcm.unregisterToken(_api);
    await _api.logout();
    await widget.storage.clearSession();
    if (mounted) {
      setState(() => _user = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'دورك',
      debugShowCheckedModeBanner: false,
      locale: const Locale('ar'),
      supportedLocales: const [Locale('ar')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      theme: DawrakTheme.lightTheme(),
      darkTheme: DawrakTheme.darkTheme(),
      themeMode: _nightMode ? ThemeMode.dark : ThemeMode.light,
      home: _buildHome(),
    );
  }

  Widget _buildHome() {
    if (_booting) {
      return const Scaffold(
        body: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              CircularProgressIndicator(),
              SizedBox(height: 14),
              Text('جاري تهيئة تطبيق دورك...'),
            ],
          ),
        ),
      );
    }

    final user = _user;
    if (user == null) {
      return AuthScreen(
        storage: widget.storage,
        api: _api,
        fcmService: widget.fcm,
        nightMode: _nightMode,
        onToggleNightMode: _toggleNightMode,
        onAuthenticated: (u) {
          widget.fcm.syncToken(_api).catchError((_) {});
          setState(() => _user = u);
        },
      );
    }

    if (user.isWebAdminOnly) {
      return WebAdminRedirectScreen(
        user: user,
        serverUrl: widget.storage.serverUrl,
        nightMode: _nightMode,
        onToggleNightMode: _toggleNightMode,
        onLogout: _handleLogout,
      );
    }

    if (user.isStationOps) {
      return StationOpsScreen(
        user: user,
        storage: widget.storage,
        api: _api,
        syncService: _syncService,
        fcmService: widget.fcm,
        nightMode: _nightMode,
        onToggleNightMode: _toggleNightMode,
        onLogout: _handleLogout,
      );
    }

    return DriverHomeScreen(
      user: user,
      storage: widget.storage,
      api: _api,
      fcmService: widget.fcm,
      nightMode: _nightMode,
      onToggleNightMode: _toggleNightMode,
      onLogout: _handleLogout,
    );
  }
}
