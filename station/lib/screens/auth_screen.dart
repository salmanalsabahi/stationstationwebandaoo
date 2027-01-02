import 'package:flutter/material.dart';
import '../models/dawrak_models.dart';
import '../services/api_client.dart';
import '../services/fcm_service.dart';
import '../services/local_storage_service.dart';
import '../theme/dawrak_theme.dart';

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
  String _portalRole = 'driver'; // driver | station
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
      final result = (_portalRole == 'driver' && _isRegister)
          ? await widget.api.registerDriver(name: name, phone: phone, password: password)
          : await widget.api.login(phone: phone, password: password);

      if (_portalRole == 'station' && result.user.role == 'driver') {
        setState(() {
          _error = 'هذا الحساب مسجل كـ «سائق». اختر بوابة «سائق» أعلاه لتسجيل الدخول.';
        });
        return;
      }
      if (_portalRole == 'driver' && result.user.isStationOps) {
        setState(() {
          _error = 'هذا الحساب خاص بـ «${result.user.roleLabel}». اختر بوابة «موظف أو مدير محطة» أعلاه للدخول.';
        });
        return;
      }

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
              width: 34,
              height: 34,
              padding: const EdgeInsets.all(2),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: border),
              ),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(7),
                child: Image.asset('assets/ypc_logo.png', fit: BoxFit.contain),
              ),
            ),
            const SizedBox(width: 10),
            const Flexible(
              child: Text(
                'شركة النفط اليمنية',
                overflow: TextOverflow.ellipsis,
              ),
            ),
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

              // Role Selector: Driver vs Station Staff/Manager
              Text(
                'اختر نوع الحساب للدخول',
                style: theme.textTheme.titleMedium?.copyWith(fontSize: 14),
              ),
              const SizedBox(height: 8),
              Row(
                children: [
                  Expanded(
                    child: _RolePortalCard(
                      title: 'سائق',
                      subtitle: 'حجز الدور · تذكرة QR',
                      icon: Icons.directions_car_filled_outlined,
                      selected: _portalRole == 'driver',
                      onTap: () => setState(() {
                        _portalRole = 'driver';
                        _error = null;
                      }),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: _RolePortalCard(
                      title: 'موظف / مدير محطة',
                      subtitle: 'نداء الدفعات · التعبئة',
                      icon: Icons.local_gas_station_rounded,
                      selected: _portalRole == 'station',
                      onTap: () => setState(() {
                        _portalRole = 'station';
                        _isRegister = false;
                        _error = null;
                      }),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 14),

              if (_portalRole == 'driver') ...[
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
                const SizedBox(height: 12),
                _OperationsSummaryBox(
                  icon: Icons.qr_code_2_rounded,
                  title: _isRegister ? 'مزايا حساب السائق الجديد' : 'عمليات بوابة السائق',
                  description: 'إضافة مركباتك، حجز الدور في المحطات المتاحة، عرض تذكرة QR، واستقبال إشعارات النداء للتعبئة.',
                ),
              ] else ...[
                _OperationsSummaryBox(
                  icon: Icons.verified_user_outlined,
                  title: 'عمليات بوابة موظف ومدير المحطة',
                  description: 'فتح الحصص وإدارتها، نداء الدفعات للسائقين، مسح QR والتحقق من اللوحة، وتأكيد التعبئة الميدانية.',
                ),
              ],
              const SizedBox(height: 14),

              Card(
                child: Padding(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (_portalRole == 'driver' && _isRegister) ...[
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
                        decoration: InputDecoration(
                          labelText: _portalRole == 'station'
                              ? 'رقم هاتف الموظف أو مدير المحطة'
                              : 'رقم هاتف السائق',
                          hintText: '77xxxxxxx',
                          prefixIcon: const Icon(Icons.phone_outlined),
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
                            : Text(
                                _portalRole == 'station'
                                    ? 'دخول موظف / مدير المحطة'
                                    : (_isRegister ? 'إنشاء حساب سائق' : 'دخول السائق'),
                              ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 14),
              Text(
                _portalRole == 'station'
                    ? 'حسابات موظفي ومديري المحطات تُنشأ من لوحة إدارة شركة النفط وتُسلم بيانات الدخول لصاحب المحطة أو الموظف.'
                    : 'يمكن للسائق إنشاء حساب جديد مباشرة أو الدخول بحسابه المسجل، بينما حسابات المحطات تُنشأ من لوحة الإدارة.',
                style: theme.textTheme.bodyMedium?.copyWith(fontSize: 12.5),
                textAlign: TextAlign.center,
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

class _RolePortalCard extends StatelessWidget {
  final String title;
  final String subtitle;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  const _RolePortalCard({
    required this.title,
    required this.subtitle,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final isDark = DawrakColors.isDark(context);
    final accent = DawrakColors.accent(context);
    final border = selected ? accent : DawrakColors.border(context);

    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(14),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 180),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
        decoration: BoxDecoration(
          color: selected
              ? accent.withValues(alpha: isDark ? 0.14 : 0.08)
              : Theme.of(context).colorScheme.surface,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: border, width: selected ? 1.8 : 1),
        ),
        child: Row(
          children: [
            Container(
              width: 36,
              height: 36,
              decoration: BoxDecoration(
                color: selected ? accent : DawrakColors.softSurface(context),
                borderRadius: BorderRadius.circular(10),
              ),
              child: Icon(
                icon,
                size: 20,
                color: selected
                    ? (isDark ? DawrakColors.primaryTealDark : Colors.white)
                    : DawrakColors.textSecondary(context),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w800,
                      color: DawrakColors.textPrimary(context),
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                  const SizedBox(height: 2),
                  Text(
                    subtitle,
                    style: TextStyle(
                      fontSize: 11,
                      color: DawrakColors.textSecondary(context),
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _OperationsSummaryBox extends StatelessWidget {
  final IconData icon;
  final String title;
  final String description;

  const _OperationsSummaryBox({
    required this.icon,
    required this.title,
    required this.description,
  });

  @override
  Widget build(BuildContext context) {
    final accent = DawrakColors.accent(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
      decoration: BoxDecoration(
        color: DawrakColors.softSurface(context),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: DawrakColors.border(context)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 20, color: accent),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w800,
                    color: DawrakColors.textPrimary(context),
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  description,
                  style: TextStyle(
                    fontSize: 11.8,
                    height: 1.4,
                    color: DawrakColors.textSecondary(context),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
