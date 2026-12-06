// Typed views over the JSON returned by the backend functions.

typedef Json = Map<String, dynamic>;

int _int(Object? v) => v == null ? 0 : (v as num).toInt();
int? _intOrNull(Object? v) => v == null ? null : (v as num).toInt();
String? _str(Object? v) => v?.toString();

class Household {
  Household(this.j);
  final Json j;
  String get id => j['id'] as String;
  String get name => j['name'] as String;
  String? get phone => _str(j['phone']);
  String get phaseId => j['phase_id'] as String;
  String get phaseName => _str(j['phase_name']) ?? '';
  String get street => j['street'] as String;
  String get houseNumber => j['house_number'] as String;
  String? get portion => _str(j['portion']);
  String get status => j['status'] as String; // pending | approved | rejected | suspended
  String? get rejectionReason => _str(j['rejection_reason']);
  String? get suspensionReason => _str(j['suspension_reason']);
  String get address => '$phaseName, Street $street, House $houseNumber${portion != null ? ' ($portion)' : ''}';
}

class Plant {
  Plant(this.j);
  final Json j;
  String get name => _str(j['name']) ?? 'Ghauri Town Services';
  String? get phone => _str(j['phone']);
  int get maxBookingsPerDay => _int(j['max_bookings_per_day']);
}

class Profile {
  Profile(this.j);
  final Json j;
  Household? get household => j['household'] == null ? null : Household(j['household'] as Json);
  int? get balance => _intOrNull(j['balance']);
  bool get isAdmin => j['is_admin'] == true;
  Plant get plant => Plant((j['plant'] as Json?) ?? const {});
  int get unreadNotifications => _int(j['unread_notifications']);
}

class CalendarDay {
  CalendarDay(this.j);
  final Json j;
  String get date => j['date'] as String;
  String get availability => j['availability'] as String; // open | paused | full | closed
  int get remaining => _int(j['remaining']);
  int get capacity => _int(j['capacity']);
  int? get fullPrice => _intOrNull(j['full_price']);
  int? get halfPrice => _intOrNull(j['half_price']);
  String get startTime => j['start_time'] as String;
  String get cutoffAt => j['cutoff_at'] as String;
  String? get note => _str(j['note']);
  int get myBookings => _int(j['my_bookings']);
  int? priceFor(String type) => type == 'full' ? fullPrice : halfPrice;
}

class Booking {
  Booking(this.j);
  final Json j;
  String get id => j['id'] as String;
  String get date => j['date'] as String;
  int get queueNumber => _int(j['queue_number']);
  String get tankerType => j['tanker_type'] as String;
  int get price => _int(j['price']);
  String get status => j['status'] as String; // booked | confirmed | dispatched | delivered | cancelled
  String get createdVia => j['created_via'] as String;
  String? get cancelReason => _str(j['cancel_reason']);
  int? get peopleAhead => _intOrNull(j['people_ahead']);
  String? get windowStart => _str(j['window_start']);
  String? get windowEnd => _str(j['window_end']);
  String? get deliveredAt => _str(j['delivered_at']);
  String get cutoffAt => j['cutoff_at'] as String;
  bool get canCancel => j['can_cancel'] == true;
  bool get isActive => status != 'delivered' && status != 'cancelled';
}

class LedgerEntry {
  LedgerEntry(this.j);
  final Json j;
  String get id => j['id'] as String;
  String get type => j['type'] as String;
  int get amount => _int(j['amount']);
  String? get paymentMethod => _str(j['payment_method']);
  String get description => j['description'] as String;
  String get entryDate => j['entry_date'] as String;
  bool get isVoid => j['status'] == 'void';
  bool get reversed => j['reversed'] == true;
  String? get voidReason => _str(j['void_reason']);
}

class PaymentClaim {
  PaymentClaim(this.j);
  final Json j;
  String get id => j['id'] as String;
  String get method => j['method'] as String;
  int get amount => _int(j['amount']);
  int? get approvedAmount => _intOrNull(j['approved_amount']);
  String? get transactionRef => _str(j['transaction_ref']);
  String get status => j['status'] as String; // pending | approved | rejected | withdrawn
  String? get rejectionReason => _str(j['rejection_reason']);
  String? get reviewNote => _str(j['review_note']);
  String get submittedAt => j['submitted_at'] as String;
}

class Khata {
  Khata(this.j);
  final Json j;
  int get balance => _int(j['balance']);
  int get pendingClaimsTotal => _int(j['pending_claims_total']);
  List<LedgerEntry> get entries => ((j['entries'] as List?) ?? const []).map((e) => LedgerEntry(e as Json)).toList();
  List<PaymentClaim> get claims => ((j['claims'] as List?) ?? const []).map((e) => PaymentClaim(e as Json)).toList();
}

class Phase {
  Phase(this.id, this.name);
  final String id;
  final String name;
}

class InvoiceSummary {
  InvoiceSummary(this.j);
  final Json j;
  String get id => j['id'] as String;
  String get number => j['invoice_number'] as String;
  String get month => j['month'] as String;
  int get closingBalance => _int(j['closing_balance']);
}

class InvoiceItem {
  InvoiceItem(this.j);
  final Json j;
  String get date => j['date'] as String;
  String get type => j['type'] as String;
  String get description => j['description'] as String;
  int get amount => _int(j['amount']);
  String? get paymentMethod => _str(j['payment_method']);
}

class Invoice {
  Invoice(this.j);
  final Json j;
  String get id => j['id'] as String;
  String get number => j['invoice_number'] as String;
  String get month => j['month'] as String;
  int get opening => _int(j['opening_balance']);
  int get charges => _int(j['charges_total']);
  int get payments => _int(j['payments_total']);
  int get adjustments => _int(j['adjustments_total']);
  int get closing => _int(j['closing_balance']);
  String get generatedAt => j['generated_at'] as String;
  List<InvoiceItem> get items => ((j['items'] as List?) ?? const []).map((e) => InvoiceItem(e as Json)).toList();
  Json get household => (j['household_snapshot'] as Json?) ?? const {};
  Json get plant => (j['plant_snapshot'] as Json?) ?? const {};
}

class Announcement {
  Announcement(this.j);
  final Json j;
  String get id => j['id'] as String;
  String get title => j['title'] as String;
  String get body => j['body'] as String;
  bool get important => j['tone'] == 'warning';
  String get showUntil => j['show_until'] as String;
}

class AppNotification {
  AppNotification(this.j);
  final Json j;
  int get id => _int(j['id']);
  String get kind => j['kind'] as String;
  String get title => j['title'] as String;
  String get body => j['body'] as String;
  String get createdAt => j['created_at'] as String;
  bool get unread => j['read_at'] == null;
}

const ledgerTypeLabel = {
  'delivery_charge': 'Tanker delivered',
  'payment': 'Payment',
  'manual_charge': 'Charge',
  'adjustment': 'Adjustment',
  'opening_balance': 'Previous balance',
};
