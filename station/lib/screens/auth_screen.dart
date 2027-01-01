import 'package:flutter/material.dart';
import '../models/dawrak_models.dart';
import '../services/api_client.dart';
import '../services/fcm_service.dart';
import '../services/local_storage_service.dart';
import '../theme/dawrak_theme.dart';
import '../widgets/server_settings_sheet.dart';
import 'settings_screen.dart';

class AuthScreen extends StatefulWidget {
  final LocalStorageService storage;
  final ApiClient api;
  final FcmService? fcmService;
  final bool nightMode;
  final VoidCallback onToggleNightMode;
  final ValueChanged<AuthUser> onAuthenticated;

  const AuthScreen({
    super.key,
    required this.storage,
    required this.api,
    this.fcmService,
    required this.nightMode,
    required this.onToggleNightMode,
    required this.onAuthenticated,
  });

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  bool _isRegister = false;
  bool _loading = false;
  bool _obscurePassword = true;
  String? _error;

  final _nameCtrl = TextEditingController();
  final _phoneCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();

  @override
  void dispose() {
    _nameCtrl.dispose();
    _phoneCtrl.dispose();
    _passwordCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final phone = _phoneCtrl.text.trim();
    final password = _passwordCtrl.text;
    final name = _nameCtrl.text.trim();

    if (_isRegister && name.length < 2) {
      setState(() => _error = 'يرجى إدخال الاسم الكامل بشكل صحيح.');
      return;
    }
    if (phone.length < 7) {
      setState(() => _error = 'يرجى إدخال رقم هاتف صحيح.');
      return;
    }
    if (password.length < 6) {
      setState(() => _error = 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.');
      return;
    }

    setState(() {
      _loading = true;
      _error = null;
    });

    try {
      final result = _isRegister
          ? await widget.api.registerDriver(name: name, phone: phone, password: password)
          : await widget.api.login(phone: phone, password: password);

      await widget.storage.saveSession(result.token, result.user);
      if (mounted) {
        widget.onAuthenticated(result.user);
      }
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) {
        setState(() => _loading = false);
      }
    }
  }

  Future<void> _openServerSettings() async {
    final updated = await showServerSettingsSheet(
      context,
      storage: widget.storage,
      api: widget.api,
    );
    if (updated == true && mounted) {
      setState(() => _error = null);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('تم تحديث رابط السيرفر بنجاح.')),
      );
    }
  }

  void _openSettingsScreen() {
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => SettingsScreen(
          storage: widget.storage,
          api: widget.api,
          fcmService: widget.fcmService,
          nightMode: widget.nightMode,
          onToggleNightMode: widget.onToggleNightMode,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final isDark = DawrakColors.isDark(context);
    final accent = DawrakColors.accent(context);
    final border = DawrakColors.border(context);

    return Scaffold(
      appBar: AppBar(
        title: Row(
          children: [
            Container(
              width: 30,
              height: 30,
              decoration: BoxDecoration(
                color: DawrakColors.amberAccent,
                borderRadius: BorderRadius.circular(9),
              ),
              alignment: Alignment.center,
              child: Text(
                'د',
                style: DawrakTheme.displayTitle(
                  fontSize: 17,
                  color: DawrakColors.primaryTealDark,
                ),
              ),
            ),
            const SizedBox(width: 10),
            const Text('دورك'),
          ],
        ),
        actions: [
          IconButton(
            tooltip: widget.nightMode ? 'التبديل للوضع النهاري' : 'التبديل للوضع الليلي',
            onPressed: widget.onToggleNightMode,
            icon: Icon(
              widget.nightMode ? Icons.wb_sunny_outlined : Icons.dark_mode_outlined,
              color: accent,
            ),
          ),
          IconButton(
            tooltip: 'الإعدادات',
            onPressed: _openSettingsScreen,
            icon: const Icon(Icons.settings_outlined),
          ),
        ],
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Executive Hero Banner matching Web Dashboard
              Container(
                padding: const EdgeInsets.all(20),
                decoration: BoxDecoration(
                  gradient: const LinearGradient(
                    begin: Alignment.topRight,
                    end: Alignment.bottomLeft,
                    colors: [DawrakColors.primaryTeal, DawrakColors.primaryTealDark],
                  ),
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(
                    color: isDark ? DawrakColors.darkBorder : DawrakColors.primaryTealAccent,
                  ),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                          decoration: BoxDecoration(
                            color: DawrakColors.amberAccent.withValues(alpha: 0.18),
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(color: DawrakColors.amberAccent.withValues(alpha: 0.55)),
                          ),
                          child: const Text(
                            'نظام تنظيم طوابير الوقود',
                            style: TextStyle(
                              color: DawrakColors.amberAccent,
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                        const Icon(Icons.local_gas_station_rounded, color: DawrakColors.amberAccent, size: 22),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Text(
                      'انتظر بأمان بعيداً عن المحطة',
                      style: DawrakTheme.displayTitle(fontSize: 21, color: Colors.white),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'احجز دورك من منزلك ولا تتحرك إلا عند وصول إشعار «تحرك الآن» مع تذكرة QR المربوطة بلوحتك.',
                      style: TextStyle(
                        color: Colors.white.withValues(alpha: 0.88),
                        fontSize: 13,
                        height: 1.45,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 18),

              // Segmented Switch: Login vs Driver Register
              Container(
                padding: const EdgeInsets.all(4),
                decoration: BoxDecoration(
                  color: theme.colorScheme.surface,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: border),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: _SegmentButton(
                        label: 'تسجيل الدخول',
                        selected: !_isRegister,
                        onTap: () => setState(() {
                          _isRegister = false;
                          _error = null;
                        }),
                      ),
                    ),
                    Expanded(
                      child: _SegmentButton(
                        label: 'حساب سائق جديد',
                        selected: _isRegister,
                        onTap: () => setState(() {
                          _isRegister = true;
                          _error = null;
                        }),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),

              Card(
                child: Padding(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (_isRegister) ...[
                        TextField(
                          controller: _nameCtrl,
                          textInputAction: TextInputAction.next,
                          decoration: const InputDecoration(
                            labelText: 'الاسم الكامل',
                            prefixIcon: Icon(Icons.person_outline),
                          ),
                        ),
                        const SizedBox(height: 14),
                      ],
                      TextField(
                        controller: _phoneCtrl,
                        keyboardType: TextInputType.phone,
                        textInputAction: TextInputAction.next,
                        decoration: const InputDecoration(
                          labelText: 'رقم الهاتف',
                          hintText: '77xxxxxxx',
                          prefixIcon: Icon(Icons.phone_outlined),
                        ),
                      ),
                      const SizedBox(height: 14),
                      TextField(
                        controller: _passwordCtrl,
                        obscureText: _obscurePassword,
                        textInputAction: TextInputAction.done,
                        onSubmitted: (_) => _submit(),
                        decoration: InputDecoration(
                          labelText: 'كلمة المرور',
                          prefixIcon: const Icon(Icons.lock_outline),
                          suffixIcon: IconButton(
                            onPressed: () => setState(() => _obscurePassword = !_obscurePassword),
                            icon: Icon(_obscurePassword ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                          ),
                        ),
                      ),
                      if (_error != null) ...[
                        const SizedBox(height: 14),
                        Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: DawrakColors.softDangerBg(context),
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: DawrakColors.softDangerFg(context)),
                          ),
                          child: Row(
                            children: [
                              Icon(Icons.error_outline, color: DawrakColors.softDangerFg(context), size: 20),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  _error!,
                                  style: TextStyle(
                                    color: DawrakColors.softDangerFg(context),
                                    fontSize: 13,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                      const SizedBox(height: 18),
                      ElevatedButton(
                        onPressed: _loading ? null : _submit,
                        child: _loading
                            ? SizedBox(
                                width: 22,
                                height: 22,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2.5,
                                  color: isDark ? DawrakColors.primaryTealDark : Colors.white,
                                ),
                              )
                            : Text(_isRegister ? 'إنشاء حساب سائق' : 'دخول إلى التطبيق'),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 14),
              Text(
                'ملاحظة: حسابات موظفي ومديري المحطات تُنشأ حصراً من لوحة إدارة شركة النفط على الويب لمنع انتحال المحطات.',
                style: theme.textTheme.bodyMedium?.copyWith(fontSize: 12.5),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 16),
              InkWell(
                onTap: _openServerSettings,
                borderRadius: BorderRadius.circular(12),
                child: Container(
                  padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 14),
                  decoration: BoxDecoration(
                    color: DawrakColors.softSurface(context),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: border),
                  ),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Icon(Icons.dns_outlined, size: 16, color: accent),
                      const SizedBox(width: 8),
                      Flexible(
                        child: Text(
                          'السيرفر: ${widget.storage.serverUrl}',
                          style: DawrakTheme.monoTabular(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: DawrakColors.textSecondary(context),
                          ),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _SegmentButton extends StatelessWidget {
  final String label;
  final bool selected;
  final VoidCallback onTap;

  const _SegmentButton({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final isDark = DawrakColors.isDark(context);
    final selectedBg = isDark ? DawrakColors.amberAccent : DawrakColors.primaryTeal;
    final selectedFg = isDark ? DawrakColors.primaryTealDark : Colors.white;
    final unselectedFg = DawrakColors.textSecondary(context);

    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        height: 44,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: selected ? selectedBg : Colors.transparent,
          borderRadius: BorderRadius.circular(10),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w700,
            color: selected ? selectedFg : unselectedFg,
          ),
        ),
      ),
    );
  }
}
