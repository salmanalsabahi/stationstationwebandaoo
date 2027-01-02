import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

class DawrakColors {
  static const Color primaryTeal = Color(0xFF13313D);
  static const Color primaryTealDark = Color(0xFF0F242D);
  static const Color primaryTealAccent = Color(0xFF1B4D5E);
  static const Color amberAccent = Color(0xFFE5A93C);
  static const Color amberDark = Color(0xFFB45309);
  static const Color amberLight = Color(0xFFF5C96B);

  // Daylight High-Contrast (Outdoor Sun)
  static const Color lightCanvas = Color(0xFFF2F6F8);
  static const Color lightChrome = Color(0xFFFAFBFD);
  static const Color lightSurface = Color(0xFFFFFFFF);
  static const Color lightSurfaceMuted = Color(0xFFEDF2F4);
  static const Color lightBorder = Color(0xFFE2E8F0);
  static const Color lightTextPrimary = Color(0xFF0F242D);
  static const Color lightTextSecondary = Color(0xFF475569);

  // Night Ops Canvas (Executive Slate matching Web Night Mode)
  static const Color darkCanvas = Color(0xFF0B171D);
  static const Color darkChrome = Color(0xFF11222B);
  static const Color darkSurface = Color(0xFF132630);
  static const Color darkSurfaceMuted = Color(0xFF0E1E26);
  static const Color darkBorder = Color(0xFF243E4B);
  static const Color darkTextPrimary = Color(0xFFF1F5F9);
  static const Color darkTextSecondary = Color(0xFF94A3B8);

  // Semantic State Colors (Always paired with explicit Arabic text + icons)
  static const Color success = Color(0xFF059669);
  static const Color successLight = Color(0xFF34D399);
  static const Color successSoft = Color(0xFFECFDF5);
  static const Color successDarkSoft = Color(0xFF0D2E26);

  static const Color warning = Color(0xFFD97706);
  static const Color warningLight = Color(0xFFFBBF24);
  static const Color warningSoft = Color(0xFFFFFBEB);
  static const Color warningDarkSoft = Color(0xFF2D210B);

  static const Color danger = Color(0xFFDC2626);
  static const Color dangerLight = Color(0xFFF87171);
  static const Color dangerSoft = Color(0xFFFEF2F2);
  static const Color dangerDarkSoft = Color(0xFF2F1418);

  // Adaptive context-aware helpers for seamless Day & Night contrast
  static bool isDark(BuildContext context) => Theme.of(context).brightness == Brightness.dark;

  static Color canvas(BuildContext context) => isDark(context) ? darkCanvas : lightCanvas;
  static Color chrome(BuildContext context) => isDark(context) ? darkChrome : lightChrome;
  static Color surface(BuildContext context) => isDark(context) ? darkSurface : lightSurface;
  static Color softSurface(BuildContext context) => isDark(context) ? darkSurfaceMuted : lightSurfaceMuted;
  static Color border(BuildContext context) => isDark(context) ? darkBorder : lightBorder;
  static Color textPrimary(BuildContext context) => isDark(context) ? darkTextPrimary : lightTextPrimary;
  static Color textSecondary(BuildContext context) => isDark(context) ? darkTextSecondary : lightTextSecondary;
  static Color accent(BuildContext context) => isDark(context) ? amberAccent : primaryTeal;

  static Color softSuccessBg(BuildContext context) => isDark(context) ? successDarkSoft : successSoft;
  static Color softSuccessFg(BuildContext context) => isDark(context) ? successLight : success;

  static Color softWarningBg(BuildContext context) => isDark(context) ? warningDarkSoft : warningSoft;
  static Color softWarningFg(BuildContext context) => isDark(context) ? warningLight : amberDark;

  static Color softDangerBg(BuildContext context) => isDark(context) ? dangerDarkSoft : dangerSoft;
  static Color softDangerFg(BuildContext context) => isDark(context) ? dangerLight : danger;
}

class DawrakTheme {
  static TextStyle monoTabular({
    double fontSize = 15,
    FontWeight fontWeight = FontWeight.w700,
    Color? color,
    double? letterSpacing,
  }) {
    return GoogleFonts.ibmPlexMono(
      fontSize: fontSize,
      fontWeight: fontWeight,
      color: color,
      letterSpacing: letterSpacing,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
  }

  static TextStyle displayTitle({
    double fontSize = 20,
    FontWeight fontWeight = FontWeight.w700,
    Color? color,
  }) {
    return GoogleFonts.cairo(
      fontSize: fontSize,
      fontWeight: fontWeight,
      color: color,
    );
  }

  static ThemeData lightTheme() {
    final baseText = GoogleFonts.ibmPlexSansArabicTextTheme();
    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.light,
      scaffoldBackgroundColor: DawrakColors.lightCanvas,
      colorScheme: const ColorScheme.light(
        primary: DawrakColors.primaryTeal,
        secondary: DawrakColors.amberAccent,
        surface: DawrakColors.lightSurface,
        error: DawrakColors.danger,
        onPrimary: Colors.white,
        onSecondary: DawrakColors.primaryTealDark,
        onSurface: DawrakColors.lightTextPrimary,
      ),
      textTheme: baseText.copyWith(
        headlineMedium: GoogleFonts.cairo(
          fontSize: 22,
          fontWeight: FontWeight.w700,
          color: DawrakColors.lightTextPrimary,
        ),
        titleLarge: GoogleFonts.cairo(
          fontSize: 18,
          fontWeight: FontWeight.w700,
          color: DawrakColors.lightTextPrimary,
        ),
        titleMedium: GoogleFonts.cairo(
          fontSize: 16,
          fontWeight: FontWeight.w700,
          color: DawrakColors.lightTextPrimary,
        ),
        bodyLarge: GoogleFonts.ibmPlexSansArabic(
          fontSize: 15,
          color: DawrakColors.lightTextPrimary,
        ),
        bodyMedium: GoogleFonts.ibmPlexSansArabic(
          fontSize: 14,
          color: DawrakColors.lightTextSecondary,
        ),
      ),
      appBarTheme: AppBarTheme(
        backgroundColor: DawrakColors.lightChrome,
        foregroundColor: DawrakColors.lightTextPrimary,
        elevation: 0,
        scrolledUnderElevation: 0,
        surfaceTintColor: Colors.transparent,
        titleTextStyle: GoogleFonts.cairo(
          fontSize: 18,
          fontWeight: FontWeight.w700,
          color: DawrakColors.primaryTeal,
        ),
        shape: const Border(
          bottom: BorderSide(color: DawrakColors.lightBorder, width: 1),
        ),
      ),
      cardTheme: CardThemeData(
        color: DawrakColors.lightSurface,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: DawrakColors.lightBorder, width: 1),
        ),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: DawrakColors.lightSurface,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      ),
      bottomSheetTheme: const BottomSheetThemeData(
        backgroundColor: DawrakColors.lightSurface,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        ),
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
      chipTheme: ChipThemeData(
        backgroundColor: DawrakColors.lightSurfaceMuted,
        selectedColor: DawrakColors.primaryTeal,
        secondarySelectedColor: DawrakColors.primaryTeal,
        labelStyle: GoogleFonts.ibmPlexSansArabic(
          fontSize: 13,
          fontWeight: FontWeight.w600,
          color: DawrakColors.lightTextPrimary,
        ),
        secondaryLabelStyle: GoogleFonts.ibmPlexSansArabic(
          fontSize: 13,
          fontWeight: FontWeight.w700,
          color: Colors.white,
        ),
        checkmarkColor: Colors.white,
        side: const BorderSide(color: DawrakColors.lightBorder),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
      switchTheme: SwitchThemeData(
        thumbColor: WidgetStateProperty.resolveWith((states) {
          return states.contains(WidgetState.selected) ? Colors.white : DawrakColors.lightTextSecondary;
        }),
        trackColor: WidgetStateProperty.resolveWith((states) {
          return states.contains(WidgetState.selected) ? DawrakColors.primaryTeal : DawrakColors.lightBorder;
        }),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: DawrakColors.primaryTeal,
          foregroundColor: Colors.white,
          minimumSize: const Size(48, 48),
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
          elevation: 0,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          textStyle: GoogleFonts.cairo(
            fontSize: 15,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: DawrakColors.primaryTeal,
          minimumSize: const Size(48, 48),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          side: const BorderSide(color: DawrakColors.lightBorder, width: 1.2),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          textStyle: GoogleFonts.cairo(
            fontSize: 14,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: DawrakColors.primaryTeal,
          textStyle: GoogleFonts.cairo(fontSize: 14, fontWeight: FontWeight.w700),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: Colors.white,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: DawrakColors.lightBorder),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: DawrakColors.lightBorder),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: DawrakColors.primaryTeal, width: 1.8),
        ),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: DawrakColors.lightChrome,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        height: 68,
        indicatorColor: DawrakColors.primaryTeal.withValues(alpha: 0.12),
        iconTheme: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return IconThemeData(
            color: selected ? DawrakColors.primaryTeal : DawrakColors.lightTextSecondary,
          );
        }),
        labelTextStyle: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return GoogleFonts.ibmPlexSansArabic(
            fontSize: 11,
            fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
            color: selected ? DawrakColors.primaryTeal : DawrakColors.lightTextSecondary,
          );
        }),
      ),
      dividerTheme: const DividerThemeData(
        color: DawrakColors.lightBorder,
        thickness: 1,
        space: 1,
      ),
    );
  }

  static ThemeData darkTheme() {
    final baseText = GoogleFonts.ibmPlexSansArabicTextTheme(ThemeData.dark().textTheme);
    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      scaffoldBackgroundColor: DawrakColors.darkCanvas,
      colorScheme: const ColorScheme.dark(
        primary: DawrakColors.amberAccent,
        secondary: DawrakColors.primaryTealAccent,
        surface: DawrakColors.darkSurface,
        error: DawrakColors.dangerLight,
        onPrimary: DawrakColors.primaryTealDark,
        onSecondary: Colors.white,
        onSurface: DawrakColors.darkTextPrimary,
      ),
      textTheme: baseText.copyWith(
        headlineMedium: GoogleFonts.cairo(
          fontSize: 22,
          fontWeight: FontWeight.w700,
          color: DawrakColors.darkTextPrimary,
        ),
        titleLarge: GoogleFonts.cairo(
          fontSize: 18,
          fontWeight: FontWeight.w700,
          color: DawrakColors.darkTextPrimary,
        ),
        titleMedium: GoogleFonts.cairo(
          fontSize: 16,
          fontWeight: FontWeight.w700,
          color: DawrakColors.darkTextPrimary,
        ),
        bodyLarge: GoogleFonts.ibmPlexSansArabic(
          fontSize: 15,
          color: DawrakColors.darkTextPrimary,
        ),
        bodyMedium: GoogleFonts.ibmPlexSansArabic(
          fontSize: 14,
          color: DawrakColors.darkTextSecondary,
        ),
      ),
      appBarTheme: AppBarTheme(
        backgroundColor: DawrakColors.darkChrome,
        foregroundColor: DawrakColors.darkTextPrimary,
        elevation: 0,
        scrolledUnderElevation: 0,
        surfaceTintColor: Colors.transparent,
        titleTextStyle: GoogleFonts.cairo(
          fontSize: 18,
          fontWeight: FontWeight.w700,
          color: DawrakColors.amberAccent,
        ),
        shape: const Border(
          bottom: BorderSide(color: DawrakColors.darkBorder, width: 1),
        ),
      ),
      cardTheme: CardThemeData(
        color: DawrakColors.darkSurface,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: DawrakColors.darkBorder, width: 1),
        ),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: DawrakColors.darkSurface,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          side: const BorderSide(color: DawrakColors.darkBorder),
        ),
      ),
      bottomSheetTheme: const BottomSheetThemeData(
        backgroundColor: DawrakColors.darkSurface,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        ),
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        backgroundColor: DawrakColors.darkSurface,
        contentTextStyle: GoogleFonts.ibmPlexSansArabic(
          color: DawrakColors.darkTextPrimary,
          fontWeight: FontWeight.w600,
        ),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
      chipTheme: ChipThemeData(
        backgroundColor: DawrakColors.darkSurfaceMuted,
        selectedColor: DawrakColors.amberAccent,
        secondarySelectedColor: DawrakColors.amberAccent,
        labelStyle: GoogleFonts.ibmPlexSansArabic(
          fontSize: 13,
          fontWeight: FontWeight.w600,
          color: DawrakColors.darkTextPrimary,
        ),
        secondaryLabelStyle: GoogleFonts.ibmPlexSansArabic(
          fontSize: 13,
          fontWeight: FontWeight.w700,
          color: DawrakColors.primaryTealDark,
        ),
        checkmarkColor: DawrakColors.primaryTealDark,
        side: const BorderSide(color: DawrakColors.darkBorder),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
      switchTheme: SwitchThemeData(
        thumbColor: WidgetStateProperty.resolveWith((states) {
          return states.contains(WidgetState.selected) ? DawrakColors.primaryTealDark : DawrakColors.darkTextSecondary;
        }),
        trackColor: WidgetStateProperty.resolveWith((states) {
          return states.contains(WidgetState.selected) ? DawrakColors.amberAccent : DawrakColors.darkBorder;
        }),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: DawrakColors.amberAccent,
          foregroundColor: DawrakColors.primaryTealDark,
          minimumSize: const Size(48, 48),
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
          elevation: 0,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          textStyle: GoogleFonts.cairo(
            fontSize: 15,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: DawrakColors.darkTextPrimary,
          minimumSize: const Size(48, 48),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          side: const BorderSide(color: DawrakColors.darkBorder, width: 1.2),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          textStyle: GoogleFonts.cairo(
            fontSize: 14,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: DawrakColors.amberAccent,
          textStyle: GoogleFonts.cairo(fontSize: 14, fontWeight: FontWeight.w700),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: DawrakColors.darkSurfaceMuted,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: DawrakColors.darkBorder),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: DawrakColors.darkBorder),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: DawrakColors.amberAccent, width: 1.8),
        ),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: DawrakColors.darkChrome,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        height: 68,
        indicatorColor: DawrakColors.amberAccent.withValues(alpha: 0.18),
        iconTheme: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return IconThemeData(
            color: selected ? DawrakColors.amberAccent : DawrakColors.darkTextSecondary,
          );
        }),
        labelTextStyle: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return GoogleFonts.ibmPlexSansArabic(
            fontSize: 11,
            fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
            color: selected ? DawrakColors.amberAccent : DawrakColors.darkTextSecondary,
          );
        }),
      ),
      dividerTheme: const DividerThemeData(
        color: DawrakColors.darkBorder,
        thickness: 1,
        space: 1,
      ),
    );
  }
}
