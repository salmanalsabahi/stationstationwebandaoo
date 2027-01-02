import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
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
  static const String _currentAppVersion = '1.0.0';
  static const int _currentBuildNumber = 1;
  static const MethodChannel _platformChannel = MethodChannel('com.example.station/notifications');

  final GlobalKey<NavigatorState> _navigatorKey = GlobalKey<NavigatorState>();
  late final ApiClient _api;
  late final SyncService _syncService;

  bool _booting = true;
  bool _nightMode = false;
  bool _updateDialogShown = false;
  AuthUser? _user;

  @override
  void initState() {
    super.initState();
    _api = ApiClient(widget.storage);
    _syncService = SyncService(api: _api, storage: widget.storage);
    _nightMode = widget.storage.nightMode;
    _restoreSession();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _checkForAppUpdate();
    });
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

  bool _isNewerVersion(String remote, String current) {
    final rParts = remote.split('.').map((e) => int.tryParse(e.trim()) ?? 0).toList();
    final cParts = current.split('.').map((e) => int.tryParse(e.trim()) ?? 0).toList();
    final maxLen = rParts.length > cParts.length ? rParts.length : cParts.length;
    for (var i = 0; i < maxLen; i++) {
      final rVal = i < rParts.length ? rParts[i] : 0;
      final cVal = i < cParts.length ? cParts[i] : 0;
      if (rVal > cVal) return true;
      if (rVal < cVal) return false;
    }
    return false;
  }

  Future<void> _checkForAppUpdate() async {
    if (_updateDialogShown) return;
    try {
      final cfg = await _api.fetchAppConfig();
      final downloadUrl = cfg.bestDownloadUrl;
      if (downloadUrl == null || downloadUrl.isEmpty) return;

      final hasNewerBuild = cfg.latestBuild > _currentBuildNumber;
      final hasNewerSemver = _isNewerVersion(cfg.latestVersion, _currentAppVersion);
      if (!hasNewerBuild && !hasNewerSemver) return;

      final ctx = _navigatorKey.currentContext;
      if (ctx == null || !mounted || _updateDialogShown) return;
      _updateDialogShown = true;

      await showDialog<void>(
        context: ctx,
        barrierDismissible: !cfg.forceUpdate,
        builder: (dialogCtx) => PopScope(
          canPop: !cfg.forceUpdate,
          child: AlertDialog(
            title: Row(
              children: [
                Icon(Icons.system_update_rounded, color: DawrakColors.accent(dialogCtx)),
                const SizedBox(width: 8),
                const Expanded(child: Text('يتوفر تحديث جديد لتطبيق شركة النفط اليمنية')),
              ],
            ),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  'الإصدار الجديد: ${cfg.latestVersion} (البناء ${cfg.latestBuild})',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                if (cfg.releaseNotes.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: DawrakColors.softSurface(dialogCtx),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: DawrakColors.border(dialogCtx)),
                    ),
                    child: Text(cfg.releaseNotes, style: const TextStyle(fontSize: 13, height: 1.45)),
                  ),
                ],
                if (cfg.forceUpdate) ...[
                  const SizedBox(height: 10),
                  Text(
                    'هذا التحديث إجباري للاستمرار في استخدام التطبيق.',
                    style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w700,
                      color: DawrakColors.softDangerFg(dialogCtx),
                    ),
                  ),
                ],
              ],
            ),
            actions: [
              if (!cfg.forceUpdate)
                TextButton(
                  onPressed: () => Navigator.of(dialogCtx).pop(),
                  child: const Text('لاحقاً'),
                ),
              ElevatedButton.icon(
                onPressed: () async {
                  try {
                    await _platformChannel.invokeMethod('openUrl', {'url': downloadUrl});
                  } catch (_) {
                    // ignore launch errors
                  }
                },
                icon: const Icon(Icons.download_rounded, size: 18),
                label: const Text('تحديث التطبيق الآن'),
              ),
            ],
          ),
        ),
      );
    } catch (_) {
      // Ignore offline or server fetch failures on startup update check
    }
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      navigatorKey: _navigatorKey,
      title: 'شركة النفط اليمنية',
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
              Text('جاري تهيئة تطبيق شركة النفط اليمنية...'),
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
