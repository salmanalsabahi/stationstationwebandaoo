export type UserRole = 'driver' | 'station_staff' | 'station_manager' | 'admin' | 'support';

export interface AuthUser {
  id: number;
  name: string;
  phone: string;
  role: UserRole;
  status: 'active' | 'restricted' | 'suspended';
  restricted_until: string | null;
  no_show_count: number;
  station_id: number | null;
  station_name: string | null;
}

export interface Vehicle {
  id: number;
  type: 'car' | 'motorcycle';
  plate_number: string;
  fuel_type: 'petrol' | 'diesel';
  priority_flag: number;
  cooldown_until: string | null;
  created_at: string;
}

export interface PublicBookingRules {
  maxLitersCar: number;
  maxLitersMotorcycle: number;
  gracePeriodMinutes: number;
  cooldownHours: number;
  emergencyPriorityPercent: number;
}

export interface PublicStation {
  id: number;
  name: string;
  city: string;
  area: string;
  address: string;
  overallState: string;
  fuels: Array<{
    fuelType: 'petrol' | 'diesel';
    publicState: string;
    canBook: boolean;
    waitlistOnly: boolean;
    maxLitersCar?: number;
    maxLitersMotorcycle?: number;
  }>;
}

export interface BookingDetail {
  id: number;
  queue_number: number;
  status: 'waiting' | 'waitlisted' | 'called' | 'arrived' | 'completed' | 'no_show' | 'cancelled' | 'expired';
  qr_token: string;
  manual_code: string;
  qr_signature: string;
  is_emergency_priority?: number;
  called_at: string | null;
  arrived_at: string | null;
  completed_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  station_id: number;
  station_name: string;
  station_city: string;
  station_area: string;
  station_address: string;
  vehicle_id: number;
  vehicle_type: 'car' | 'motorcycle';
  plate_number: string;
  fuel_type: 'petrol' | 'diesel';
  priority_flag: number;
  batch_id: number | null;
  batch_number: number | null;
  scheduled_at: string | null;
  grace_ends_at: string | null;
  batch_status: string | null;
  allocation_status: string;
  max_liters_car: number;
  max_liters_motorcycle: number;
  emergency_percent?: number;
  waitlist_position: number | null;
  fueled_liters: number | null;
}

export interface AppNotification {
  id: number;
  type: string;
  title: string;
  body: string;
  related_booking_id: number | null;
  read_at: string | null;
  created_at: string;
}

export interface Complaint {
  id: number;
  user_id: number;
  station_id: number | null;
  booking_id: number | null;
  message: string;
  status: 'open' | 'in_review' | 'resolved';
  reply: string | null;
  driver_name?: string;
  driver_phone?: string;
  station_name?: string | null;
  booking_code?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Allocation {
  id: number;
  station_id: number;
  fuel_type: 'petrol' | 'diesel';
  total_liters: number;
  remaining_liters: number;
  starts_at: string;
  ends_at: string;
  status: 'draft' | 'open' | 'closed' | 'paused' | 'emergency_stopped';
  car_share_percent: number;
  max_liters_car: number;
  max_liters_motorcycle: number;
  pumps_car: number;
  pumps_motorcycle: number;
  avg_minutes_car: number;
  avg_minutes_motorcycle: number;
  batch_duration_minutes: number;
  safety_cap_per_batch: number;
  emergency_percent: number;
  emergency_reserve_liters: number;
  emergency_used_liters: number;
}

export interface Batch {
  id: number;
  allocation_id: number;
  vehicle_type: 'car' | 'motorcycle';
  batch_number: number;
  scheduled_at: string;
  capacity: number;
  booked_count: number;
  status: 'scheduled' | 'open_for_booking' | 'full' | 'called' | 'receiving' | 'closed' | 'frozen';
  called_at: string | null;
  grace_ends_at: string | null;
}

export interface StationBookingItem {
  id: number;
  queue_number: number;
  status: string;
  manual_code: string;
  qr_token: string;
  is_emergency_priority?: number;
  called_at: string | null;
  arrived_at: string | null;
  plate_number: string;
  vehicle_type: 'car' | 'motorcycle';
  fuel_type: 'petrol' | 'diesel';
  priority_flag: number;
  driver_name: string;
  batch_number: number | null;
  grace_ends_at: string | null;
}

export interface FuelingRecord {
  id: number;
  booking_id: number | null;
  plate_number: string;
  liters: number;
  fueled_at: string;
  is_manual_exception: number;
  is_emergency_priority?: number;
  exception_reason: string | null;
  staff_name: string;
}

export interface AllocationPreview {
  car: {
    liters: number;
    totalVehicles: number;
    batchCapacity: number;
    batchCount: number;
  };
  motorcycle: {
    liters: number;
    totalVehicles: number;
    batchCapacity: number;
    batchCount: number;
  };
  emergency: {
    percent: number;
    reserveLiters: number;
    estimatedVehicles: number;
  };
  totalBatches: number;
  peakAtStationEstimate: number;
}

export interface QueuedStaffAction {
  id: string;
  type: 'verify' | 'fuel';
  payload: Record<string, unknown>;
  idempotencyKey: string;
  createdAt: string;
  label: string;
}

export interface MobileAppConfig {
  googlePlayUrl: string;
  appStoreUrl: string;
  apkUrl: string;
  huaweiUrl: string;
  latestVersion: string;
  latestBuild: number;
  forceUpdate: boolean;
  releaseNotes: string;
  webBannerEnabled: boolean;
  policyTerms: string;
  companyName?: string;
  companyTagline?: string;
  companySupportPhone?: string;
  companyAddress?: string;
}
