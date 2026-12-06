import 'dart:typed_data';

import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:uuid/uuid.dart';

import 'errors.dart';
import 'models.dart';

/// Every backend call the app makes. All writes go through database functions that identify the caller
/// from the signed-in session; the app never sends a household id for itself.
class Api {
  Api(this._db);
  final SupabaseClient _db;

  static const _uuid = Uuid();
  static String newKey() => _uuid.v4();

  Future<T> _rpc<T>(String fn, [Map<String, dynamic>? params]) async {
    try {
      final res = await _db.rpc(fn, params: params);
      return res as T;
    } catch (e) {
      throw AppError.from(e);
    }
  }

  Future<T> _guard<T>(Future<T> Function() fn) async {
    try {
      return await fn();
    } catch (e) {
      throw AppError.from(e);
    }
  }

  // ------------------------------------------------------------ profile & registration
  Future<Profile> getProfile() async => Profile(await _rpc<Json>('get_my_profile'));

  Future<List<Phase>> getPhases() => _guard(() async {
        final rows = await _db.from('phases').select('id, name, sort_order').eq('active', true).order('sort_order').order('name');
        return rows.map((r) => Phase(r['id'] as String, r['name'] as String)).toList();
      });

  Future<Profile> register({
    required String name,
    required String phone,
    required String phaseId,
    required String street,
    required String houseNumber,
    String? portion,
  }) async =>
      Profile(await _rpc<Json>('register_household', {
        'p_name': name,
        'p_phone': phone,
        'p_phase_id': phaseId,
        'p_street': street,
        'p_house_number': houseNumber,
        'p_portion': (portion == null || portion.trim().isEmpty) ? null : portion.trim(),
      }));

  // ------------------------------------------------------------ announcements
  Future<List<Announcement>> getAnnouncements() async =>
      ((await _rpc<List<dynamic>>('get_announcements')).map((e) => Announcement(e as Json))).toList();

  // ------------------------------------------------------------ booking
  Future<List<CalendarDay>> getCalendar() async =>
      (await _rpc<List<dynamic>>('get_calendar')).map((e) => CalendarDay(e as Json)).toList();

  Future<Booking> createBooking({
    required String date,
    required String tankerType,
    required int expectedPrice,
    required String idempotencyKey,
  }) async =>
      Booking(await _rpc<Json>('create_booking', {
        'p_date': date,
        'p_tanker_type': tankerType,
        'p_expected_price': expectedPrice,
        'p_idempotency_key': idempotencyKey,
      }));

  Future<Booking> cancelBooking(String bookingId, String? reason) async =>
      Booking(await _rpc<Json>('cancel_booking', {'p_booking_id': bookingId, 'p_reason': reason}));

  Future<List<Booking>> getBookings(String scope) async =>
      (await _rpc<List<dynamic>>('get_my_bookings', {'p_scope': scope, 'p_limit': 100, 'p_offset': 0}))
          .map((e) => Booking(e as Json))
          .toList();

  // ------------------------------------------------------------ khata & payments
  Future<Khata> getKhata() async => Khata(await _rpc<Json>('get_my_khata'));

  /// Uploads a payment screenshot into the household's private folder. Returns the storage path.
  Future<String> uploadProof(String householdId, Uint8List bytes, String extension) => _guard(() async {
        final ext = extension.toLowerCase() == 'png' ? 'png' : (extension.toLowerCase() == 'webp' ? 'webp' : 'jpg');
        final path = '$householdId/${newKey()}.$ext';
        await _db.storage.from('payment-proofs').uploadBinary(
              path,
              bytes,
              fileOptions: FileOptions(contentType: ext == 'jpg' ? 'image/jpeg' : 'image/$ext', upsert: false),
            );
        return path;
      });

  Future<PaymentClaim> submitClaim({
    required String method,
    required int amount,
    String? transactionRef,
    String? screenshotPath,
    String? bookingId,
    String? note,
    required String idempotencyKey,
  }) async =>
      PaymentClaim(await _rpc<Json>('submit_payment_claim', {
        'p_method': method,
        'p_amount': amount,
        'p_transaction_ref': (transactionRef == null || transactionRef.trim().isEmpty) ? null : transactionRef.trim(),
        'p_screenshot_path': screenshotPath,
        'p_booking_id': bookingId,
        'p_note': (note == null || note.trim().isEmpty) ? null : note.trim(),
        'p_idempotency_key': idempotencyKey,
      }));

  Future<void> withdrawClaim(String claimId) => _rpc<dynamic>('withdraw_payment_claim', {'p_claim_id': claimId});

  // ------------------------------------------------------------ invoices & notifications
  Future<List<InvoiceSummary>> getInvoices() => _guard(() async {
        final rows = await _db.from('invoices').select('id, invoice_number, month, closing_balance').order('month', ascending: false);
        return rows.map((r) => InvoiceSummary(r)).toList();
      });

  Future<Invoice> getInvoice(String id) => _guard(() async {
        final row = await _db.from('invoices').select().eq('id', id).single();
        return Invoice(row);
      });

  Future<List<AppNotification>> getNotifications() => _guard(() async {
        final rows = await _db
            .from('notifications')
            .select('id, kind, title, body, created_at, read_at')
            .order('created_at', ascending: false)
            .limit(100);
        return rows.map((r) => AppNotification(r)).toList();
      });

  Future<void> markAllNotificationsRead() => _rpc<dynamic>('mark_notifications_read', {'p_ids': null});

  // ------------------------------------------------------------ devices & account
  Future<void> registerDeviceToken(String token) =>
      _rpc<dynamic>('register_device_token', {'p_token': token, 'p_platform': 'android'});

  Future<void> unregisterDeviceToken(String token) => _rpc<dynamic>('unregister_device_token', {'p_token': token});

  /// Permanently deletes the signed-in user's account (edge function). Returns the outcome code.
  Future<String> deleteAccount() => _guard(() async {
        final res = await _db.functions.invoke('delete-account', method: HttpMethod.post);
        final data = res.data;
        return data is Map ? (data['outcome']?.toString() ?? 'anonymised') : 'anonymised';
      });
}
