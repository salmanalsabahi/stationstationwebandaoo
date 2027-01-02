class AuthUser {
  final int id;
  final String name;
  final String phone;
  final String role;
  final String status;
  final String? restrictedUntil;
  final int noShowCount;
  final int? stationId;
  final String? stationName;

  const AuthUser({
    required this.id,
    required this.name,
    required this.phone,
    required this.role,
    required this.status,
    this.restrictedUntil,
    required this.noShowCount,
    this.stationId,
    this.stationName,
  });

  bool get isDriver => role == 'driver';
  bool get isStationStaff => role == 'station_staff';
  bool get isStationManager => role == 'station_manager';
  bool get isStationOps => isStationStaff || isStationManager;
  bool get isWebAdminOnly => role == 'admin' || role == 'support';

  String get roleLabel {
    switch (role) {
      case 'driver':
        return 'سائق';
      case 'station_staff':
        return 'موظف محطة';
      case 'station_manager':
        return 'مدير محطة';
      case 'admin':
        return 'إدارة شركة النفط';
      case 'support':
        return 'الدعم والشكاوى';
      default:
        return role;
    }
  }

  factory AuthUser.fromJson(Map<String, dynamic> json) {
    return AuthUser(
      id: _asInt(json['id']),
      name: (json['name'] ?? '').toString(),
      phone: (json['phone'] ?? '').toString(),
      role: (json['role'] ?? 'driver').toString(),
      status: (json['status'] ?? 'active').toString(),
      restrictedUntil: json['restricted_until']?.toString(),
      noShowCount: _asInt(json['no_show_count']),
      stationId: json['station_id'] == null ? null : _asInt(json['station_id']),
      stationName: json['station_name']?.toString(),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'phone': phone,
        'role': role,
        'status': status,
        'restricted_until': restrictedUntil,
        'no_show_count': noShowCount,
        'station_id': stationId,
        'station_name': stationName,
      };
}

class Vehicle {
  final int id;
  final String type; // car | motorcycle
  final String plateNumber;
  final String fuelType; // petrol | diesel
  final bool priorityFlag;
  final String? cooldownUntil;

  const Vehicle({
    required this.id,
    required this.type,
    required this.plateNumber,
    required this.fuelType,
    required this.priorityFlag,
    this.cooldownUntil,
  });

  String get typeLabel => type == 'car' ? 'سيارة' : 'دراجة نارية';
  String get fuelLabel => fuelType == 'petrol' ? 'بترول' : 'ديزل';

  bool get isInCooldown {
    if (cooldownUntil == null || cooldownUntil!.isEmpty) return false;
    final dt = DateTime.tryParse(cooldownUntil!);
    if (dt == null) return false;
    return dt.isAfter(DateTime.now());
  }

  factory Vehicle.fromJson(Map<String, dynamic> json) {
    return Vehicle(
      id: _asInt(json['id']),
      type: (json['type'] ?? 'car').toString(),
      plateNumber: (json['plate_number'] ?? '').toString(),
      fuelType: (json['fuel_type'] ?? 'petrol').toString(),
      priorityFlag: _asInt(json['priority_flag']) == 1,
      cooldownUntil: json['cooldown_until']?.toString(),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'type': type,
        'plate_number': plateNumber,
        'fuel_type': fuelType,
        'priority_flag': priorityFlag ? 1 : 0,
        'cooldown_until': cooldownUntil,
      };
}

class BookingRules {
  final int maxLitersCar;
  final int maxLitersMotorcycle;
  final int gracePeriodMinutes;
  final int cooldownHours;
  final double emergencyPriorityPercent;

  const BookingRules({
    required this.maxLitersCar,
    required this.maxLitersMotorcycle,
    required this.gracePeriodMinutes,
    required this.cooldownHours,
    required this.emergencyPriorityPercent,
  });

  factory BookingRules.defaults() => const BookingRules(
        maxLitersCar: 40,
        maxLitersMotorcycle: 12,
        gracePeriodMinutes: 20,
        cooldownHours: 72,
        emergencyPriorityPercent: 5,
      );

  factory BookingRules.fromJson(Map<String, dynamic> json) {
    return BookingRules(
      maxLitersCar: _asInt(json['maxLitersCar'], 40),
      maxLitersMotorcycle: _asInt(json['maxLitersMotorcycle'], 12),
      gracePeriodMinutes: _asInt(json['gracePeriodMinutes'], 20),
      cooldownHours: _asInt(json['cooldownHours'], 72),
      emergencyPriorityPercent: _asDouble(json['emergencyPriorityPercent'], 5),
    );
  }

  Map<String, dynamic> toJson() => {
        'maxLitersCar': maxLitersCar,
        'maxLitersMotorcycle': maxLitersMotorcycle,
        'gracePeriodMinutes': gracePeriodMinutes,
        'cooldownHours': cooldownHours,
        'emergencyPriorityPercent': emergencyPriorityPercent,
      };
}

class StationFuelLane {
  final String fuelType;
  final String publicState;
  final bool canBook;
  final bool waitlistOnly;
  final int? maxLitersCar;
  final int? maxLitersMotorcycle;

  const StationFuelLane({
    required this.fuelType,
    required this.publicState,
    required this.canBook,
    required this.waitlistOnly,
    this.maxLitersCar,
    this.maxLitersMotorcycle,
  });

  String get fuelLabel => fuelType == 'petrol' ? 'بترول' : 'ديزل';

  factory StationFuelLane.fromJson(Map<String, dynamic> json) {
    return StationFuelLane(
      fuelType: (json['fuelType'] ?? 'petrol').toString(),
      publicState: (json['publicState'] ?? '').toString(),
      canBook: json['canBook'] == true,
      waitlistOnly: json['waitlistOnly'] == true,
      maxLitersCar: json['maxLitersCar'] == null ? null : _asInt(json['maxLitersCar']),
      maxLitersMotorcycle: json['maxLitersMotorcycle'] == null ? null : _asInt(json['maxLitersMotorcycle']),
    );
  }

  Map<String, dynamic> toJson() => {
        'fuelType': fuelType,
        'publicState': publicState,
        'canBook': canBook,
        'waitlistOnly': waitlistOnly,
        'maxLitersCar': maxLitersCar,
        'maxLitersMotorcycle': maxLitersMotorcycle,
      };
}

class PublicStation {
  final int id;
  final String name;
  final String city;
  final String area;
  final String address;
  final String overallState;
  final List<StationFuelLane> fuels;

  const PublicStation({
    required this.id,
    required this.name,
    required this.city,
    required this.area,
    required this.address,
    required this.overallState,
    required this.fuels,
  });

  factory PublicStation.fromJson(Map<String, dynamic> json) {
    final rawFuels = (json['fuels'] as List<dynamic>? ?? []);
    return PublicStation(
      id: _asInt(json['id']),
      name: (json['name'] ?? '').toString(),
      city: (json['city'] ?? '').toString(),
      area: (json['area'] ?? '').toString(),
      address: (json['address'] ?? '').toString(),
      overallState: (json['overallState'] ?? 'غير متاحة حاليًا').toString(),
      fuels: rawFuels
          .whereType<Map<String, dynamic>>()
          .map(StationFuelLane.fromJson)
          .toList(),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'city': city,
        'area': area,
        'address': address,
        'overallState': overallState,
        'fuels': fuels.map((f) => f.toJson()).toList(),
      };
}

class BookingDetail {
  final int id;
  final int queueNumber;
  final String status;
  final String qrToken;
  final String manualCode;
  final String qrSignature;
  final bool isEmergencyPriority;
  final String? calledAt;
  final String? arrivedAt;
  final String? completedAt;
  final String? cancelReason;
  final String createdAt;
  final int stationId;
  final String stationName;
  final String stationCity;
  final String stationArea;
  final String stationAddress;
  final int vehicleId;
  final String vehicleType;
  final String plateNumber;
  final String fuelType;
  final int? batchNumber;
  final String? scheduledAt;
  final String? graceEndsAt;
  final String allocationStatus;
  final int maxLitersCar;
  final int maxLitersMotorcycle;
  final double emergencyPercent;
  final int? waitlistPosition;
  final double? fueledLiters;

  const BookingDetail({
    required this.id,
    required this.queueNumber,
    required this.status,
    required this.qrToken,
    required this.manualCode,
    required this.qrSignature,
    required this.isEmergencyPriority,
    this.calledAt,
    this.arrivedAt,
    this.completedAt,
    this.cancelReason,
    required this.createdAt,
    required this.stationId,
    required this.stationName,
    required this.stationCity,
    required this.stationArea,
    required this.stationAddress,
    required this.vehicleId,
    required this.vehicleType,
    required this.plateNumber,
    required this.fuelType,
    this.batchNumber,
    this.scheduledAt,
    this.graceEndsAt,
    required this.allocationStatus,
    required this.maxLitersCar,
    required this.maxLitersMotorcycle,
    required this.emergencyPercent,
    this.waitlistPosition,
    this.fueledLiters,
  });

  int get maxAllowedLiters => vehicleType == 'car' ? maxLitersCar : maxLitersMotorcycle;
  String get fuelLabel => fuelType == 'petrol' ? 'بترول' : 'ديزل';
  String get vehicleTypeLabel => vehicleType == 'car' ? 'سيارة' : 'دراجة نارية';

  /// Signed QR string verified by station staff scanner
  String get qrPayload => qrToken;

  factory BookingDetail.fromJson(Map<String, dynamic> json) {
    return BookingDetail(
      id: _asInt(json['id']),
      queueNumber: _asInt(json['queue_number']),
      status: (json['status'] ?? 'waiting').toString(),
      qrToken: (json['qr_token'] ?? '').toString(),
      manualCode: (json['manual_code'] ?? '').toString(),
      qrSignature: (json['qr_signature'] ?? '').toString(),
      isEmergencyPriority: _asInt(json['is_emergency_priority']) == 1,
      calledAt: json['called_at']?.toString(),
      arrivedAt: json['arrived_at']?.toString(),
      completedAt: json['completed_at']?.toString(),
      cancelReason: json['cancel_reason']?.toString(),
      createdAt: (json['created_at'] ?? '').toString(),
      stationId: _asInt(json['station_id']),
      stationName: (json['station_name'] ?? '').toString(),
      stationCity: (json['station_city'] ?? '').toString(),
      stationArea: (json['station_area'] ?? '').toString(),
      stationAddress: (json['station_address'] ?? '').toString(),
      vehicleId: _asInt(json['vehicle_id']),
      vehicleType: (json['vehicle_type'] ?? 'car').toString(),
      plateNumber: (json['plate_number'] ?? '').toString(),
      fuelType: (json['fuel_type'] ?? 'petrol').toString(),
      batchNumber: json['batch_number'] == null ? null : _asInt(json['batch_number']),
      scheduledAt: json['scheduled_at']?.toString(),
      graceEndsAt: json['grace_ends_at']?.toString(),
      allocationStatus: (json['allocation_status'] ?? 'open').toString(),
      maxLitersCar: _asInt(json['max_liters_car'], 40),
      maxLitersMotorcycle: _asInt(json['max_liters_motorcycle'], 12),
      emergencyPercent: _asDouble(json['emergency_percent'], 5),
      waitlistPosition: json['waitlist_position'] == null ? null : _asInt(json['waitlist_position']),
      fueledLiters: json['fueled_liters'] == null ? null : _asDouble(json['fueled_liters']),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'queue_number': queueNumber,
        'status': status,
        'qr_token': qrToken,
        'manual_code': manualCode,
        'qr_signature': qrSignature,
        'is_emergency_priority': isEmergencyPriority ? 1 : 0,
        'called_at': calledAt,
        'arrived_at': arrivedAt,
        'completed_at': completedAt,
        'cancel_reason': cancelReason,
        'created_at': createdAt,
        'station_id': stationId,
        'station_name': stationName,
        'station_city': stationCity,
        'station_area': stationArea,
        'station_address': stationAddress,
        'vehicle_id': vehicleId,
        'vehicle_type': vehicleType,
        'plate_number': plateNumber,
        'fuel_type': fuelType,
        'batch_number': batchNumber,
        'scheduled_at': scheduledAt,
        'grace_ends_at': graceEndsAt,
        'allocation_status': allocationStatus,
        'max_liters_car': maxLitersCar,
        'max_liters_motorcycle': maxLitersMotorcycle,
        'emergency_percent': emergencyPercent,
        'waitlist_position': waitlistPosition,
        'fueled_liters': fueledLiters,
      };
}

class BookingHistoryItem {
  final int id;
  final int queueNumber;
  final String status;
  final String manualCode;
  final String stationName;
  final String plateNumber;
  final String fuelType;
  final double? fueledLiters;
  final String createdAt;

  const BookingHistoryItem({
    required this.id,
    required this.queueNumber,
    required this.status,
    required this.manualCode,
    required this.stationName,
    required this.plateNumber,
    required this.fuelType,
    this.fueledLiters,
    required this.createdAt,
  });

  factory BookingHistoryItem.fromJson(Map<String, dynamic> json) {
    return BookingHistoryItem(
      id: _asInt(json['id']),
      queueNumber: _asInt(json['queue_number']),
      status: (json['status'] ?? '').toString(),
      manualCode: (json['manual_code'] ?? '').toString(),
      stationName: (json['station_name'] ?? '').toString(),
      plateNumber: (json['plate_number'] ?? '').toString(),
      fuelType: (json['fuel_type'] ?? 'petrol').toString(),
      fueledLiters: json['fueled_liters'] == null ? null : _asDouble(json['fueled_liters']),
      createdAt: (json['created_at'] ?? '').toString(),
    );
  }
}

class AppNotification {
  final int id;
  final String type;
  final String title;
  final String body;
  final String? readAt;
  final String createdAt;

  const AppNotification({
    required this.id,
    required this.type,
    required this.title,
    required this.body,
    this.readAt,
    required this.createdAt,
  });

  bool get isUnread => readAt == null || readAt!.isEmpty;

  factory AppNotification.fromJson(Map<String, dynamic> json) {
    return AppNotification(
      id: _asInt(json['id']),
      type: (json['type'] ?? '').toString(),
      title: (json['title'] ?? '').toString(),
      body: (json['body'] ?? '').toString(),
      readAt: json['read_at']?.toString(),
      createdAt: (json['created_at'] ?? '').toString(),
    );
  }
}

class ComplaintItem {
  final int id;
  final String message;
  final String status;
  final String? reply;
  final String? stationName;
  final String createdAt;

  const ComplaintItem({
    required this.id,
    required this.message,
    required this.status,
    this.reply,
    this.stationName,
    required this.createdAt,
  });

  factory ComplaintItem.fromJson(Map<String, dynamic> json) {
    return ComplaintItem(
      id: _asInt(json['id']),
      message: (json['message'] ?? '').toString(),
      status: (json['status'] ?? 'open').toString(),
      reply: json['reply']?.toString(),
      stationName: json['station_name']?.toString(),
      createdAt: (json['created_at'] ?? '').toString(),
    );
  }
}

class BroadcastItem {
  final int id;
  final String title;
  final String message;
  final String audience;
  final String severity;
  final String createdAt;

  const BroadcastItem({
    required this.id,
    required this.title,
    required this.message,
    required this.audience,
    required this.severity,
    required this.createdAt,
  });

  bool get isUrgent => severity == 'urgent';

  factory BroadcastItem.fromJson(Map<String, dynamic> json) {
    return BroadcastItem(
      id: _asInt(json['id']),
      title: (json['title'] ?? '').toString(),
      message: (json['message'] ?? '').toString(),
      audience: (json['audience'] ?? 'all').toString(),
      severity: (json['severity'] ?? 'info').toString(),
      createdAt: (json['created_at'] ?? '').toString(),
    );
  }
}

// ---------------------------------------------------------------------------
// Station Operations Models
// ---------------------------------------------------------------------------

class FuelAllocation {
  final int id;
  final int stationId;
  final String fuelType;
  final int totalLiters;
  final double remainingLiters;
  final String startsAt;
  final String endsAt;
  final String status;
  final int carSharePercent;
  final int maxLitersCar;
  final int maxLitersMotorcycle;
  final double emergencyPercent;
  final double emergencyReserveLiters;
  final double emergencyUsedLiters;

  const FuelAllocation({
    required this.id,
    required this.stationId,
    required this.fuelType,
    required this.totalLiters,
    required this.remainingLiters,
    required this.startsAt,
    required this.endsAt,
    required this.status,
    required this.carSharePercent,
    required this.maxLitersCar,
    required this.maxLitersMotorcycle,
    required this.emergencyPercent,
    required this.emergencyReserveLiters,
    required this.emergencyUsedLiters,
  });

  String get fuelLabel => fuelType == 'petrol' ? 'بترول' : 'ديزل';

  String get statusLabel {
    switch (status) {
      case 'open':
        return 'مفتوحة للحجز والنداء';
      case 'paused':
        return 'موقوفة مؤقتاً';
      case 'emergency_stopped':
        return 'إيقاف طارئ';
      case 'closed':
        return 'مغلقة / منتهية';
      default:
        return status;
    }
  }

  factory FuelAllocation.fromJson(Map<String, dynamic> json) {
    return FuelAllocation(
      id: _asInt(json['id']),
      stationId: _asInt(json['station_id']),
      fuelType: (json['fuel_type'] ?? 'petrol').toString(),
      totalLiters: _asInt(json['total_liters']),
      remainingLiters: _asDouble(json['remaining_liters']),
      startsAt: (json['starts_at'] ?? '').toString(),
      endsAt: (json['ends_at'] ?? '').toString(),
      status: (json['status'] ?? 'open').toString(),
      carSharePercent: _asInt(json['car_share_percent'], 75),
      maxLitersCar: _asInt(json['max_liters_car'], 40),
      maxLitersMotorcycle: _asInt(json['max_liters_motorcycle'], 12),
      emergencyPercent: _asDouble(json['emergency_percent'], 5),
      emergencyReserveLiters: _asDouble(json['emergency_reserve_liters'], 0),
      emergencyUsedLiters: _asDouble(json['emergency_used_liters'], 0),
    );
  }
}

class StationBatch {
  final int id;
  final String vehicleType;
  final int batchNumber;
  final String scheduledAt;
  final int capacity;
  final int bookedCount;
  final String status;
  final String? calledAt;
  final String? graceEndsAt;

  const StationBatch({
    required this.id,
    required this.vehicleType,
    required this.batchNumber,
    required this.scheduledAt,
    required this.capacity,
    required this.bookedCount,
    required this.status,
    this.calledAt,
    this.graceEndsAt,
  });

  String get vehicleLabel => vehicleType == 'car' ? 'سيارات' : 'دراجات';

  bool get canBeCalled =>
      status == 'open_for_booking' || status == 'scheduled' || status == 'full';

  String get statusLabel {
    switch (status) {
      case 'open_for_booking':
        return 'مفتوحة للحجز';
      case 'scheduled':
        return 'مجدولة';
      case 'full':
        return 'مكتملة — جاهزة للنداء';
      case 'called':
        return 'تم النداء';
      case 'receiving':
        return 'قيد الاستقبال';
      case 'frozen':
        return 'مجمدة (إيقاف طارئ)';
      case 'closed':
        return 'مغلقة';
      default:
        return status;
    }
  }

  factory StationBatch.fromJson(Map<String, dynamic> json) {
    return StationBatch(
      id: _asInt(json['id']),
      vehicleType: (json['vehicle_type'] ?? 'car').toString(),
      batchNumber: _asInt(json['batch_number']),
      scheduledAt: (json['scheduled_at'] ?? '').toString(),
      capacity: _asInt(json['capacity']),
      bookedCount: _asInt(json['booked_count']),
      status: (json['status'] ?? 'open_for_booking').toString(),
      calledAt: json['called_at']?.toString(),
      graceEndsAt: json['grace_ends_at']?.toString(),
    );
  }
}

class StationBatchBooking {
  final int id;
  final int queueNumber;
  final String status;
  final String manualCode;
  final String qrToken;
  final bool isEmergencyPriority;
  final String plateNumber;
  final String vehicleType;
  final String fuelType;
  final String driverName;
  final int? batchNumber;
  final String? graceEndsAt;

  const StationBatchBooking({
    required this.id,
    required this.queueNumber,
    required this.status,
    required this.manualCode,
    required this.qrToken,
    required this.isEmergencyPriority,
    required this.plateNumber,
    required this.vehicleType,
    required this.fuelType,
    required this.driverName,
    this.batchNumber,
    this.graceEndsAt,
  });

  factory StationBatchBooking.fromJson(Map<String, dynamic> json) {
    return StationBatchBooking(
      id: _asInt(json['id']),
      queueNumber: _asInt(json['queue_number']),
      status: (json['status'] ?? '').toString(),
      manualCode: (json['manual_code'] ?? '').toString(),
      qrToken: (json['qr_token'] ?? '').toString(),
      isEmergencyPriority: _asInt(json['is_emergency_priority']) == 1,
      plateNumber: (json['plate_number'] ?? '').toString(),
      vehicleType: (json['vehicle_type'] ?? 'car').toString(),
      fuelType: (json['fuel_type'] ?? 'petrol').toString(),
      driverName: (json['driver_name'] ?? '').toString(),
      batchNumber: json['batch_number'] == null ? null : _asInt(json['batch_number']),
      graceEndsAt: json['grace_ends_at']?.toString(),
    );
  }
}

class FuelingRecord {
  final int id;
  final String plateNumber;
  final double liters;
  final String fueledAt;
  final bool isManualException;
  final bool isEmergencyPriority;
  final String? exceptionReason;
  final String staffName;

  const FuelingRecord({
    required this.id,
    required this.plateNumber,
    required this.liters,
    required this.fueledAt,
    required this.isManualException,
    required this.isEmergencyPriority,
    this.exceptionReason,
    required this.staffName,
  });

  factory FuelingRecord.fromJson(Map<String, dynamic> json) {
    return FuelingRecord(
      id: _asInt(json['id']),
      plateNumber: (json['plate_number'] ?? '').toString(),
      liters: _asDouble(json['liters']),
      fueledAt: (json['fueled_at'] ?? '').toString(),
      isManualException: _asInt(json['is_manual_exception']) == 1,
      isEmergencyPriority: _asInt(json['is_emergency_priority']) == 1,
      exceptionReason: json['exception_reason']?.toString(),
      staffName: (json['staff_name'] ?? '').toString(),
    );
  }
}

class StationOverview {
  final String stationName;
  final String stationCity;
  final String stationArea;
  final FuelAllocation? activeAllocation;
  final List<StationBatch> batches;
  final List<StationBatchBooking> activeBatchBookings;
  final List<FuelingRecord> fuelingRecords;
  final int defaultMaxLitersCar;
  final int defaultMaxLitersMotorcycle;
  final int defaultCarSharePercent;
  final int defaultBatchDurationMinutes;

  const StationOverview({
    required this.stationName,
    required this.stationCity,
    required this.stationArea,
    this.activeAllocation,
    required this.batches,
    required this.activeBatchBookings,
    required this.fuelingRecords,
    required this.defaultMaxLitersCar,
    required this.defaultMaxLitersMotorcycle,
    required this.defaultCarSharePercent,
    required this.defaultBatchDurationMinutes,
  });

  factory StationOverview.fromJson(Map<String, dynamic> json) {
    final st = (json['station'] as Map<String, dynamic>?) ?? {};
    final defs = (json['defaults'] as Map<String, dynamic>?) ?? {};
    return StationOverview(
      stationName: (st['name'] ?? 'المحطة').toString(),
      stationCity: (st['city'] ?? '').toString(),
      stationArea: (st['area'] ?? '').toString(),
      activeAllocation: json['activeAllocation'] is Map<String, dynamic>
          ? FuelAllocation.fromJson(json['activeAllocation'] as Map<String, dynamic>)
          : null,
      batches: (json['batches'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(StationBatch.fromJson)
          .toList(),
      activeBatchBookings: (json['activeBatchBookings'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(StationBatchBooking.fromJson)
          .toList(),
      fuelingRecords: (json['fuelingRecords'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(FuelingRecord.fromJson)
          .toList(),
      defaultMaxLitersCar: _asInt(defs['maxLitersCar'], 40),
      defaultMaxLitersMotorcycle: _asInt(defs['maxLitersMotorcycle'], 12),
      defaultCarSharePercent: _asInt(defs['carSharePercent'], 75),
      defaultBatchDurationMinutes: _asInt(defs['batchDurationMinutes'], 15),
    );
  }
}

class OfflineAction {
  final String id;
  final String type; // verify_arrival | complete_fueling | manual_exception
  final String idempotencyKey;
  final String label;
  final Map<String, dynamic> payload;
  final String createdAt;
  final String status; // pending | synced | conflict
  final String? errorMessage;

  const OfflineAction({
    required this.id,
    required this.type,
    required this.idempotencyKey,
    required this.label,
    required this.payload,
    required this.createdAt,
    required this.status,
    this.errorMessage,
  });

  OfflineAction copyWith({
    String? status,
    String? errorMessage,
  }) {
    return OfflineAction(
      id: id,
      type: type,
      idempotencyKey: idempotencyKey,
      label: label,
      payload: payload,
      createdAt: createdAt,
      status: status ?? this.status,
      errorMessage: errorMessage,
    );
  }

  factory OfflineAction.fromJson(Map<String, dynamic> json) {
    return OfflineAction(
      id: (json['id'] ?? '').toString(),
      type: (json['type'] ?? '').toString(),
      idempotencyKey: (json['idempotencyKey'] ?? '').toString(),
      label: (json['label'] ?? '').toString(),
      payload: (json['payload'] as Map<String, dynamic>?) ?? {},
      createdAt: (json['createdAt'] ?? '').toString(),
      status: (json['status'] ?? 'pending').toString(),
      errorMessage: json['errorMessage']?.toString(),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'type': type,
        'idempotencyKey': idempotencyKey,
        'label': label,
        'payload': payload,
        'createdAt': createdAt,
        'status': status,
        'errorMessage': errorMessage,
      };
}

class MobileAppConfig {
  final String googlePlayUrl;
  final String appStoreUrl;
  final String apkUrl;
  final String huaweiUrl;
  final String latestVersion;
  final int latestBuild;
  final bool forceUpdate;
  final String releaseNotes;
  final String policyTerms;

  const MobileAppConfig({
    required this.googlePlayUrl,
    required this.appStoreUrl,
    required this.apkUrl,
    required this.huaweiUrl,
    required this.latestVersion,
    required this.latestBuild,
    required this.forceUpdate,
    required this.releaseNotes,
    this.policyTerms = '',
  });

  String? get bestDownloadUrl {
    if (apkUrl.isNotEmpty) return apkUrl;
    if (googlePlayUrl.isNotEmpty) return googlePlayUrl;
    if (huaweiUrl.isNotEmpty) return huaweiUrl;
    if (appStoreUrl.isNotEmpty) return appStoreUrl;
    return null;
  }

  String get shareUrl => bestDownloadUrl ?? 'https://station.ishaqai.io/download';

  factory MobileAppConfig.fromJson(Map<String, dynamic> json) {
    return MobileAppConfig(
      googlePlayUrl: (json['googlePlayUrl'] ?? '').toString().trim(),
      appStoreUrl: (json['appStoreUrl'] ?? '').toString().trim(),
      apkUrl: (json['apkUrl'] ?? '').toString().trim(),
      huaweiUrl: (json['huaweiUrl'] ?? '').toString().trim(),
      latestVersion: (json['latestVersion'] ?? '1.0.0').toString().trim(),
      latestBuild: _asInt(json['latestBuild'], 1),
      forceUpdate: json['forceUpdate'] == true || json['forceUpdate'] == 1,
      releaseNotes: (json['releaseNotes'] ?? '').toString().trim(),
      policyTerms: (json['policyTerms'] ?? '').toString().trim(),
    );
  }
}

int _asInt(dynamic value, [int fallback = 0]) {
  if (value == null) return fallback;
  if (value is int) return value;
  if (value is num) return value.toInt();
  return int.tryParse(value.toString()) ?? fallback;
}

double _asDouble(dynamic value, [double fallback = 0]) {
  if (value == null) return fallback;
  if (value is double) return value;
  if (value is num) return value.toDouble();
  return double.tryParse(value.toString()) ?? fallback;
}
