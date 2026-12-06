import 'package:flutter/material.dart';

import '../core/api.dart';
import '../core/errors.dart';
import '../core/format.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../ui/common.dart';

/// Upcoming days with availability and this household's prices. Tap a day to book.
class BookScreen extends StatefulWidget {
  const BookScreen({super.key, required this.onBooked});
  final VoidCallback onBooked;
  @override
  State<BookScreen> createState() => _BookScreenState();
}

class _BookScreenState extends State<BookScreen> {
  late Future<List<CalendarDay>> _future;
  late Future<List<Announcement>> _news;
  AppSession? _session; // kept for dispose(), where context lookups are not allowed

  @override
  void initState() {
    super.initState();
    _future = _load();
    _news = _loadNews();
    _session = SessionScope.read(context)..dataChanged.addListener(_onDataChanged);
  }

  @override
  void dispose() {
    _session?.dataChanged.removeListener(_onDataChanged);
    super.dispose();
  }

  // A push or coming back to the app: refresh the notices only, so a booking in progress is not disturbed.
  void _onDataChanged() {
    if (mounted) setState(() => _news = _loadNews());
  }

  // Notices are extra: if they fail to load, the calendar still works.
  Future<List<Announcement>> _loadNews() =>
      SessionScope.read(context).api.getAnnouncements().catchError((_) => <Announcement>[]);

  Future<List<CalendarDay>> _load() {
    final s = SessionScope.read(context);
    final h = s.profile?.household;
    // A suspended household cannot book; get_calendar would refuse anyway.
    if (h?.status != 'approved') return Future.value(const []);
    return s.api.getCalendar();
  }

  Future<void> _refresh() async {
    final f = _load();
    final n = _loadNews();
    setState(() {
      _future = f;
      _news = n;
    });
    await Future.wait([f.catchError((_) => <CalendarDay>[]), n]);
  }

  Future<void> _open(CalendarDay day) async {
    final booked = await showModalBottomSheet<Booking>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => SessionScope(session: SessionScope.read(context), child: _BookSheet(day: day)),
    );
    if (!mounted) return;
    if (booked != null) {
      await showDialog<void>(
        context: context,
        builder: (c) => AlertDialog(
          icon: const Icon(Icons.check_circle, color: Colors.green, size: 48),
          title: Text('Booked! Your number is ${booked.queueNumber}'),
          content: Text(
            '${booked.tankerType == 'full' ? 'Full' : 'Half'} tanker on ${dateLong(booked.date)} for ${money(booked.price)}.'
            '${booked.windowStart != null ? '\n\nExpected arrival: ${time(booked.windowStart)} – ${time(booked.windowEnd)} (may change on the day).' : ''}',
          ),
          actions: [FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(80, 40)), onPressed: () => Navigator.pop(c), child: const Text('OK'))],
        ),
      );
      widget.onBooked();
    } else {
      _refresh(); // the day may have changed (full / paused / price)
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = SessionScope.of(context);
    final h = s.profile!.household!;
    final max = s.profile!.plant.maxBookingsPerDay;
    return Scaffold(
      appBar: AppBar(title: const Text('Book a tanker')),
      body: RefreshIndicator(
        onRefresh: _refresh,
        child: FutureBuilder<List<CalendarDay>>(
          future: _future,
          builder: (context, snap) {
            final news = _NewsList(future: _news);
            if (h.status == 'suspended') {
              return ListView(padding: const EdgeInsets.all(16), children: [
                news,
                Banner2(
                  color: Colors.red,
                  icon: Icons.block,
                  text: 'Your account is suspended${h.suspensionReason != null ? ': ${h.suspensionReason}' : '.'} You cannot make new bookings. Please contact the plant.',
                ),
              ]);
            }
            if (snap.connectionState != ConnectionState.done) return const LoadingView();
            if (snap.hasError) return ListView(children: [ErrorView(error: snap.error!, onRetry: _refresh)]);
            final days = snap.data!;
            if (days.isEmpty) {
              return ListView(padding: const EdgeInsets.all(16), children: [
                news,
                const EmptyView(icon: Icons.event_busy, title: 'No days open for booking right now'),
              ]);
            }
            return ListView(
              padding: const EdgeInsets.all(16),
              children: [
                news,
                for (var i = 0; i < days.length; i++) ...[
                  if (i > 0) const SizedBox(height: 10),
                  _DayCard(day: days[i], maxPerDay: max, onTap: () => _open(days[i])),
                ],
              ],
            );
          },
        ),
      ),
    );
  }
}

/// Notices from the plant (closures, delays). Shows nothing while loading or when there are none.
class _NewsList extends StatelessWidget {
  const _NewsList({required this.future});
  final Future<List<Announcement>> future;

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<List<Announcement>>(
      future: future,
      builder: (context, snap) {
        final items = snap.data ?? const <Announcement>[];
        if (items.isEmpty) return const SizedBox.shrink();
        return Column(children: [for (final a in items) _AnnouncementCard(a)]);
      },
    );
  }
}

class _AnnouncementCard extends StatelessWidget {
  const _AnnouncementCard(this.a);
  final Announcement a;

  @override
  Widget build(BuildContext context) {
    final color = a.important ? Colors.orange.shade800 : brand;
    return Semantics(
      container: true,
      label: '${a.important ? 'Important notice' : 'Notice'} from the plant',
      child: Container(
        width: double.infinity,
        margin: const EdgeInsets.only(bottom: 12),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.08),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: color.withValues(alpha: 0.35)),
        ),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(a.important ? Icons.warning_amber_rounded : Icons.campaign_outlined, color: color),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(a.title, style: TextStyle(fontWeight: FontWeight.w600, fontSize: 15, color: color)),
              const SizedBox(height: 4),
              Text(a.body, style: TextStyle(color: Colors.grey.shade800)),
            ]),
          ),
        ]),
      ),
    );
  }
}

class _DayCard extends StatelessWidget {
  const _DayCard({required this.day, required this.maxPerDay, required this.onTap});
  final CalendarDay day;
  final int maxPerDay;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final priced = day.fullPrice != null && day.halfPrice != null;
    final limitReached = maxPerDay > 0 && day.myBookings >= maxPerDay;
    final canBook = day.availability == 'open' && priced && !limitReached;
    final (String label, Color color) = switch (day.availability) {
      'open' => ('${day.remaining} left', Colors.green),
      'full' => ('Full', Colors.red),
      'paused' => ('Paused', Colors.orange),
      _ => ('Closed', Colors.grey),
    };
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: canBook ? onTap : null,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Text(dayLabel(day.date), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600)),
                  const SizedBox(width: 8),
                  Text(dateShort(day.date), style: TextStyle(color: Colors.grey.shade600)),
                ]),
                const SizedBox(height: 6),
                Text(priced ? 'Full ${money(day.fullPrice!)}  ·  Half ${money(day.halfPrice!)}' : 'Price not set yet',
                    style: TextStyle(color: priced ? null : Colors.red.shade700)),
                const SizedBox(height: 2),
                Text(
                  day.availability == 'open' ? 'Book before ${cutoffLabel(day.date, day.cutoffAt)} · deliveries from ${clock(day.startTime)}' : 'Deliveries from ${clock(day.startTime)}',
                  style: TextStyle(color: Colors.grey.shade600, fontSize: 13),
                ),
                if (day.myBookings > 0) ...[
                  const SizedBox(height: 4),
                  Text('You have ${day.myBookings} booking${day.myBookings > 1 ? 's' : ''} this day${limitReached ? ' (limit reached)' : ''}',
                      style: const TextStyle(color: brand, fontSize: 13, fontWeight: FontWeight.w500)),
                ],
                if (day.note != null) ...[
                  const SizedBox(height: 4),
                  Text(day.note!, style: TextStyle(color: Colors.orange.shade800, fontSize: 13)),
                ],
              ]),
            ),
            Column(children: [
              Pill(label, color: color),
              if (canBook) const Padding(padding: EdgeInsets.only(top: 8), child: Icon(Icons.chevron_right)),
            ]),
          ]),
        ),
      ),
    );
  }
}

class _BookSheet extends StatefulWidget {
  const _BookSheet({required this.day});
  final CalendarDay day;
  @override
  State<_BookSheet> createState() => _BookSheetState();
}

class _BookSheetState extends State<_BookSheet> {
  String _type = 'full';
  late final Map<String, int?> _prices = {'full': widget.day.fullPrice, 'half': widget.day.halfPrice};
  // One key per booking attempt: retries after a network error can never create a second booking.
  final String _key = Api.newKey();
  bool _busy = false;

  Future<void> _book() async {
    final price = _prices[_type];
    if (price == null) return;
    setState(() => _busy = true);
    final api = SessionScope.read(context).api;
    try {
      final b = await api.createBooking(date: widget.day.date, tankerType: _type, expectedPrice: price, idempotencyKey: _key);
      if (mounted) Navigator.pop(context, b);
    } on AppError catch (e) {
      if (!mounted) return;
      if (e.code == 'PRICE_CHANGED') {
        final newPrice = int.tryParse(e.detail);
        if (newPrice != null) {
          setState(() => _prices[_type] = newPrice);
          final ok = await confirmDialog(
            context,
            title: 'Price changed',
            message: 'The price for a ${_type == 'full' ? 'full' : 'half'} tanker on this day is now ${money(newPrice)} (was ${money(price)}). Book at the new price?',
            confirm: 'Book',
          );
          if (ok && mounted) {
            await _book(); // same idempotency key: still at most one booking
            return;
          }
        } else {
          toast('The price has changed. Please check the new price and try again.', error: true);
          Navigator.pop(context); // the calendar refreshes with the new price
          return;
        }
      } else {
        toast(e.message, error: true);
        if (const {'DAY_FULL', 'DAY_PAUSED', 'CUTOFF_PASSED', 'DATE_OUT_OF_RANGE', 'DAILY_LIMIT_REACHED', 'PRICE_NOT_SET'}.contains(e.code)) {
          Navigator.pop(context); // the calendar refreshes
          return;
        }
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = widget.day;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(20, 0, 20, 20 + MediaQuery.of(context).viewInsets.bottom),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('Book for ${dateLong(d.date)}', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 4),
          Text('${d.remaining} of ${d.capacity} tankers left · book before ${cutoffLabel(d.date, d.cutoffAt)}', style: TextStyle(color: Colors.grey.shade700)),
          const SizedBox(height: 16),
          for (final t in const ['full', 'half'])
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: _TypeOption(
                selected: _type == t,
                title: t == 'full' ? 'Full tanker' : 'Half tanker',
                price: _prices[t],
                onTap: _busy ? null : () => setState(() => _type = t),
              ),
            ),
          const SizedBox(height: 8),
          Text(
            'You will get a queue number. Pay the driver in cash, or pay online and send the screenshot from the Khata tab.',
            style: TextStyle(color: Colors.grey.shade600, fontSize: 13),
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _busy || _prices[_type] == null ? null : _book,
            child: _busy
                ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white))
                : Text('Confirm booking · ${_prices[_type] != null ? money(_prices[_type]!) : ''}'),
          ),
        ]),
      ),
    );
  }
}

class _TypeOption extends StatelessWidget {
  const _TypeOption({required this.selected, required this.title, required this.price, required this.onTap});
  final bool selected;
  final String title;
  final int? price;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(12),
      onTap: price == null ? null : onTap,
      child: Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: selected ? brand : Colors.grey.shade300, width: selected ? 2 : 1),
          color: selected ? brand.withValues(alpha: 0.05) : null,
        ),
        child: Row(children: [
          Icon(selected ? Icons.radio_button_checked : Icons.radio_button_off, color: selected ? brand : Colors.grey),
          const SizedBox(width: 12),
          Expanded(child: Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w500))),
          Text(price != null ? money(price!) : 'Not available', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
        ]),
      ),
    );
  }
}
