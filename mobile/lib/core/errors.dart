import 'dart:async';
import 'dart:io';

import 'package:supabase_flutter/supabase_flutter.dart';

/// Backend error codes (raised as SQLSTATE P0001 with the code as the message) -> friendly text.
/// Keep in sync with supabase/migrations and admin-web/src/lib/errors.ts.
const Map<String, String> _messages = {
  'NOT_SIGNED_IN': 'You are signed out. Please sign in again.',
  'NOT_REGISTERED': 'Please register your household first.',
  'NOT_APPROVED': 'Your registration has not been approved yet.',
  'REGISTRATION_REJECTED': 'Your registration was not approved. Please check your details.',
  'ACCOUNT_SUSPENDED': 'Your account is suspended. Please contact the plant.',
  'NOT_FOUND': 'Not found. Pull down to refresh and try again.',
  'INVALID_INPUT': 'Some details are not valid. Please check and try again.',
  'INVALID_NAME': 'Enter your full name (2–80 characters).',
  'INVALID_PHONE': 'Enter a valid Pakistani mobile number, e.g. 0300 1234567.',
  'INVALID_STREET': 'Enter your street (up to 40 characters).',
  'INVALID_HOUSE_NUMBER': 'Enter your house number (up to 20 characters).',
  'INVALID_PORTION': 'Portion is too long (up to 30 characters).',
  'INVALID_PHASE': 'Choose your phase.',
  'INVALID_AMOUNT': 'Enter a valid amount.',
  'INVALID_TRANSACTION_REF': 'Transaction ID is too long.',
  'INVALID_NOTE': 'Note is too long.',
  'INVALID_BOOKING': 'That booking does not belong to your account.',
  'PHONE_IN_USE': 'This mobile number is already registered with another account. Contact the plant if this is your number.',
  'ALREADY_REGISTERED': 'Your household is already registered.',
  'DATE_OUT_OF_RANGE': 'That date can no longer be booked.',
  'DAY_PAUSED': 'Booking for this day is paused by the plant.',
  'CUTOFF_PASSED': 'Booking for this day has closed.',
  'CUTOFF_PASSED_CONTACT_PLANT': 'It is too late to cancel in the app. Please call the plant.',
  'DAY_FULL': 'Sorry, this day is fully booked. Please choose another day.',
  'DAILY_LIMIT_REACHED': 'You have reached the maximum number of bookings for this day.',
  'PRICE_NOT_SET': 'The price for your phase is not set yet. Please try later or call the plant.',
  'PRICE_CHANGED': 'The price has changed.',
  'CANNOT_CANCEL': 'This booking can no longer be cancelled.',
  'BOOKING_CANCELLED': 'This booking was cancelled.',
  'CLAIM_NOT_PENDING': 'This payment has already been reviewed.',
  'SCREENSHOT_REQUIRED': 'Please attach a screenshot of the payment.',
  'SCREENSHOT_NOT_FOUND': 'The screenshot did not upload. Please try again.',
  'SCREENSHOT_ALREADY_USED': 'This screenshot was already sent with another payment.',
  'INVALID_SCREENSHOT': 'The screenshot could not be used. Please choose it again.',
  'TOO_MANY_PENDING_CLAIMS': 'You have too many payments waiting for review. Please wait for the plant to check them.',
  'IDEMPOTENCY_KEY_REUSED': 'Your earlier attempt may have gone through. Check My bookings / Khata before trying again.',
  'ADMIN_ACCOUNT': 'Administrator accounts cannot be deleted from the app.',
  'DELETE_FAILED': 'Account deletion failed. Please try again later.',
  'NETWORK': 'No internet connection. Check your connection and try again.',
};

class AppError implements Exception {
  AppError(this.code, this.message, [this.detail = '']);
  final String code;
  final String message;
  final String detail;

  @override
  String toString() => message;

  static AppError from(Object e) {
    if (e is AppError) return e;
    if (e is PostgrestException) return _fromCode(e.message, e.details?.toString() ?? '');
    if (e is FunctionException) {
      final details = e.details;
      final code = details is Map ? details['error']?.toString() ?? '' : '';
      if (code.isNotEmpty) return _fromCode(code, '');
      return AppError('FUNCTION_${e.status}', 'Something went wrong (${e.status}). Please try again.');
    }
    if (e is AuthException) {
      return AppError('AUTH', 'Sign-in problem: ${e.message}');
    }
    if (e is StorageException) {
      final status = e.statusCode ?? '';
      // The bucket allows a limited number of uploads per day (row-level security refuses the rest).
      if (status == '403' || e.message.contains('row-level security')) {
        return AppError('UPLOAD_LIMIT', 'You have sent too many screenshots today. Please try again tomorrow or contact the plant.');
      }
      if (status == '413' || e.message.toLowerCase().contains('size')) {
        return AppError('UPLOAD_TOO_LARGE', 'That image is too large. Please choose a screenshot.');
      }
      return AppError('STORAGE', 'The screenshot did not upload. Check your internet connection and try again.');
    }
    if (e is SocketException || e is TimeoutException || e is HttpException) {
      return AppError('NETWORK', _messages['NETWORK']!);
    }
    final text = e.toString();
    if (text.contains('SocketException') || text.contains('ClientException') || text.contains('Failed host lookup')) {
      return AppError('NETWORK', _messages['NETWORK']!);
    }
    return AppError('UNKNOWN', 'Something went wrong. Please try again.');
  }

  static AppError _fromCode(String code, String detail) {
    final msg = _messages[code];
    if (msg != null) return AppError(code, msg, detail);
    return AppError(code, 'Something went wrong. Please try again.', detail);
  }
}
