import 'package:flutter/material.dart';

import '../core/format.dart';
import '../core/models.dart';
import '../ui/common.dart';
import 'claim_form.dart';

class BookingsScreen extends StatelessWidget {
  const BookingsScreen({super.key, required this.onReportPayment});
  final VoidCallback onReportPayment;

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('My bookings'),
          bottom: const TabBar(tabs: [Tab(text: 'Upcoming'), Tab(text: 'Past')]),
        ),
        body: TabBarView(children: [
          _BookingList(scope: 'upcoming', onReportPayment: onReportPayment),
          _BookingList(scope: 'past', onReportPayment: onReportPayment),
        ]),
      ),
    );
  }
}

class _BookingList extends StatefulWidget {
  const _BookingList({required this.scope, required this.onReportPayment});
  final String scope;
  final VoidCallback onReportPayment;
  @override
  State<_BookingList> createState() => _BookingListState();
}

class _BookingListState extends State<_BookingList> with AutomaticKeepAliveClientMixin {
  late Future<List<Booking>> _future;

  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    _future = SessionScope.read(context).api.getBookings(widget.scope);
  }

  Future<void> _refresh() async {
    final f = SessionScope.read(context).api.getBookings(widget.scope);
    setState(() => _future = f);
    await f.catchError((_) => <Booking>[]);
  }

  Future<void> _cancel(Booking b) async {
    final reason = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text('Cancel booking #${b.queueNumber}?'),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          Text('${b.tankerType == 'full' ? 'Full' : 'Half'} tanker on ${dateLong(b.date)}. Your place in the queue will be given up.'),
          const SizedBox(height: 12),
          TextField(controller: reason, maxLength: 300, decoration: const InputDecoration(labelText: 'Reason (optional)')),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Keep booking')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colors.red.shade700, minimumSize: const Size(64, 40)),
            onPressed: () => Navigator.pop(c, true),
            child: const Text('Cancel booking'),
          ),
        ],
      ),
    );
    final text = reason.text.trim();
    reason.dispose();
    if (ok != true || !mounted) return;
    try {
      await SessionScope.read(context).api.cancelBooking(b.id, text.isEmpty ? null : text);
      toast('Booking cancelled');
      _refresh();
    } catch (e) {
      toastError(e);
      _refresh();
    }
  }

  Future<void> _pay(Booking b) async {
    final sent = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => ClaimFormScreen(booking: b)),
    );
    if (sent == true) widget.onReportPayment();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final plantPhone = SessionScope.of(context).profile?.plant.phone;
    return RefreshIndicator(
      onRefresh: _refresh,
      child: FutureBuilder<List<Booking>>(
        future: _future,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) return const LoadingView();
          if (snap.hasError) return ListView(children: [ErrorView(error: snap.error!, onRetry: _refresh)]);
          final list = snap.data!;
          if (list.isEmpty) {
            return ListView(children: [
              EmptyView(
                icon: Icons.local_shipping_outlined,
                title: widget.scope == 'upcoming' ? 'No upcoming bookings' : 'No past bookings',
                subtitle: widget.scope == 'upcoming' ? 'Book a tanker from the Book tab.' : null,
              ),
            ]);
          }
          return ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: list.length,
            separatorBuilder: (_, _) => const SizedBox(height: 10),
            itemBuilder: (_, i) => _BookingCard(
              booking: list[i],
              plantPhone: plantPhone,
              onCancel: () => _cancel(list[i]),
              onPay: () => _pay(list[i]),
            ),
          );
        },
      ),
    );
  }
}

class _BookingCard extends StatelessWidget {
  const _BookingCard({required this.booking, required this.plantPhone, required this.onCancel, required this.onPay});
  final Booking booking;
  final String? plantPhone;
  final VoidCallback onCancel;
  final VoidCallback onPay;

  @override
  Widget build(BuildContext context) {
    final b = booking;
    final isToday = b.date == todayYmd();
    // The day has passed but the plant has not marked it delivered or cancelled yet.
    final awaitingUpdate = b.isActive && b.date.compareTo(todayYmd()) < 0;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Container(
              width: 52,
              height: 52,
              alignment: Alignment.center,
              decoration: BoxDecoration(color: brand.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(12)),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Text('No.', style: TextStyle(fontSize: 10, color: Colors.grey.shade700)),
                Text('${b.queueNumber}', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold, color: brand)),
              ]),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${dayLabel(b.date)} · ${dateShort(b.date)}', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
                const SizedBox(height: 2),
                Text('${b.tankerType == 'full' ? 'Full' : 'Half'} tanker · ${money(b.price)}${b.createdVia == 'admin' ? ' · booked by plant' : ''}',
                    style: TextStyle(color: Colors.grey.shade700)),
              ]),
            ),
            awaitingUpdate ? const Pill('Awaiting update', color: Colors.blueGrey) : bookingStatusPill(b.status),
          ]),
          if (awaitingUpdate) ...[
            const SizedBox(height: 12),
            const Banner2(
              color: Colors.blueGrey,
              icon: Icons.hourglass_bottom,
              text: 'The plant has not updated this booking yet. If the tanker did not come, please call the plant.',
            ),
          ] else if (b.isActive && b.windowStart != null) ...[
            const SizedBox(height: 12),
            Banner2(
              color: b.status == 'dispatched' ? Colors.orange : brand,
              icon: b.status == 'dispatched' ? Icons.local_shipping : Icons.schedule,
              text: b.status == 'dispatched'
                  ? 'Your tanker is on the way.'
                  : 'Expected ${time(b.windowStart)} – ${time(b.windowEnd)}'
                      '${isToday && b.peopleAhead != null ? ' · ${b.peopleAhead} ahead of you' : ''}'
                      '\nTimes are estimates and can change on the day.',
            ),
          ],
          if (b.status == 'delivered' && b.deliveredAt != null) ...[
            const SizedBox(height: 8),
            Text('Delivered ${dateTime(b.deliveredAt)}', style: TextStyle(color: Colors.green.shade700)),
          ],
          if (b.status == 'cancelled' && b.cancelReason != null) ...[
            const SizedBox(height: 8),
            Text('Cancelled: ${b.cancelReason}', style: TextStyle(color: Colors.grey.shade700)),
          ],
          if (b.status != 'cancelled') ...[
            const SizedBox(height: 8),
            Wrap(spacing: 8, children: [
              if (b.canCancel) TextButton.icon(onPressed: onCancel, icon: const Icon(Icons.close), label: const Text('Cancel')),
              if (!b.canCancel && b.isActive && plantPhone != null)
                TextButton.icon(onPressed: () => callPhone(plantPhone!), icon: const Icon(Icons.call), label: const Text('Call plant')),
              TextButton.icon(onPressed: onPay, icon: const Icon(Icons.payments_outlined), label: const Text('Report payment')),
            ]),
          ],
        ]),
      ),
    );
  }
}
