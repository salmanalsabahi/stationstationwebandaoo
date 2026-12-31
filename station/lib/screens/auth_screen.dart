import 'package:flutter/material.dart';
import '../models/dawrak_models.dart';
import '../services/api_client.dart';
import '../services/local_storage_service.dart';
import '../theme/dawrak_theme.dart';
import '../widgets/server_settings_sheet.dart';

class AuthScreen extends StatefulWidget {
  final LocalStorageService storage;
  final ApiClient api;
  final ValueChanged<AuthUser> onAuthenticated;

  const AuthScreen({
    super.key,
    required this.storage,
    required this.api,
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

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        title: const Text('دورك'),
        actions: [
          IconButton(
            tooltip: 'إعدادات رابط السيرفر',
            onPressed: _openServerSettings,
            icon: const Icon(Icons.settings_ethernet),
          ),
        ],
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const SizedBox(height: 8),
              Text(
                'تنظيم دور الوقود بوضوح وأمان',
                style: theme.textTheme.headlineMedium,
              ),
              const SizedBox(height: 6),
              Text(
                'احجز دورك من منزلك وانتظر رسالة «تحرك الآن» لتفادي الطوابير الطويلة أمام المحطات.',
                style: theme.textTheme.bodyMedium,
              ),
              const SizedBox(height: 20),

              // Segmented Switch: Login vs Driver Register
              Container(
                padding: const EdgeInsets.all(4),
                decoration: BoxDecoration(
                  color: theme.colorScheme.surface,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: DawrakColors.lightBorder),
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
              const SizedBox(height: 20),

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
                            color: DawrakColors.dangerSoft,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: DawrakColors.danger),
                          ),
                          child: Row(
                            children: [
                              const Icon(Icons.error_outline, color: DawrakColors.danger, size: 20),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  _error!,
                                  style: const TextStyle(
                                    color: DawrakColors.danger,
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
                            ? const SizedBox(
                                width: 22,
                                height: 22,
                                child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white),
                              )
                            : Text(_isRegister ? 'إنشاء حساب سائق' : 'دخول إلى التطبيق'),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 16),
              Text(
                'ملاحظة: حسابات موظفي ومديري المحطات تُنشأ حصراً من لوحة إدارة شركة النفط على الويب لمنع انتحال المحطات.',
                style: theme.textTheme.bodyMedium?.copyWith(fontSize: 12.5),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 18),
              InkWell(
                onTap: _openServerSettings,
                borderRadius: BorderRadius.circular(12),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 12),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Icon(Icons.link, size: 16, color: theme.colorScheme.primary),
                      const SizedBox(width: 6),
                      Flexible(
                        child: Text(
                          'السيرفر: ${widget.storage.serverUrl}',
                          style: DawrakTheme.monoTabular(
                            fontSize: 12,
                            fontWeight: FontWeight.w500,
                            color: theme.textTheme.bodyMedium?.color,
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
    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        height: 44,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: selected ? DawrakColors.primaryTeal : Colors.transparent,
          borderRadius: BorderRadius.circular(10),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w700,
            color: selected ? Colors.white : DawrakColors.lightTextSecondary,
          ),
        ),
      ),
    );
  }
}
