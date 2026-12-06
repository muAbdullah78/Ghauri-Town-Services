import 'package:intl/intl.dart';

/// Pakistan has no daylight saving: Karachi time is always UTC+5. Every date/time the user sees is shown
/// in Karachi time, regardless of the phone's time zone, so it matches the plant's schedule.
const _karachiOffset = Duration(hours: 5);

DateTime toKarachi(DateTime t) => t.toUtc().add(_karachiOffset);

DateTime karachiNow() => toKarachi(DateTime.now());

/// "2026-12-05" -> DateTime(2026, 12, 5) (date only, no zone).
DateTime parseDate(String ymd) {
  final p = ymd.split('-').map(int.parse).toList();
  return DateTime(p[0], p[1], p[2]);
}

String _ymd(DateTime d) => '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

String todayYmd() => _ymd(karachiNow());

final _money = NumberFormat.decimalPattern('en_US');

String money(num amount) {
  final n = amount.round();
  return '${n < 0 ? '-' : ''}Rs ${_money.format(n.abs())}';
}

/// "Rs 3,000 due" / "Rs 500 advance" / "All paid".
String balanceLabel(num balance) {
  if (balance > 0) return '${money(balance)} due';
  if (balance < 0) return '${money(-balance)} advance';
  return 'All paid';
}

/// "Today", "Tomorrow", or "Sat 5 Dec".
String dayLabel(String ymd) {
  final today = parseDate(todayYmd());
  final d = parseDate(ymd);
  final diff = d.difference(today).inDays;
  if (diff == 0) return 'Today';
  if (diff == 1) return 'Tomorrow';
  if (diff == -1) return 'Yesterday';
  return DateFormat('EEE d MMM').format(d);
}

String dateLong(String ymd) => DateFormat('EEEE, d MMMM yyyy').format(parseDate(ymd));

String dateShort(String ymd) => DateFormat('d MMM yyyy').format(parseDate(ymd));

String monthLabel(String ymd) => DateFormat('MMMM yyyy').format(parseDate(ymd));

/// ISO timestamp -> "6:30 PM" (Karachi).
String time(String? iso) {
  if (iso == null) return '—';
  return DateFormat('h:mm a').format(toKarachi(DateTime.parse(iso)));
}

/// ISO timestamp -> "5 Dec, 6:30 PM" (Karachi).
String dateTime(String? iso) {
  if (iso == null) return '—';
  return DateFormat('d MMM, h:mm a').format(toKarachi(DateTime.parse(iso)));
}

/// Postgres time "07:00:00" -> "7:00 AM".
String clock(String? t) {
  if (t == null || t.length < 5) return '—';
  final h = int.parse(t.substring(0, 2));
  final m = t.substring(3, 5);
  final h12 = h % 12 == 0 ? 12 : h % 12;
  return '$h12:$m ${h >= 12 ? 'PM' : 'AM'}';
}

/// Cutoff text relative to the delivery day: "6:00 PM" or "Fri 4 Dec, 6:00 PM" if on another day.
String cutoffLabel(String dayYmd, String cutoffIso) {
  final k = toKarachi(DateTime.parse(cutoffIso));
  return _ymd(k) == dayYmd ? time(cutoffIso) : '${DateFormat('EEE d MMM').format(k)}, ${time(cutoffIso)}';
}
