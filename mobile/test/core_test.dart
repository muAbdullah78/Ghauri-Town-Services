import 'package:flutter_test/flutter_test.dart';
import 'package:gts_app/core/format.dart';
import 'package:gts_app/core/push.dart';

void main() {
  test('money formats whole rupees with separators', () {
    expect(money(3000), 'Rs 3,000');
    expect(money(-500), '-Rs 500');
    expect(balanceLabel(0), 'All paid');
    expect(balanceLabel(1200), 'Rs 1,200 due');
    expect(balanceLabel(-200), 'Rs 200 advance');
  });

  test('times are shown in Karachi time regardless of phone zone', () {
    expect(time('2026-12-05T13:30:00Z'), '6:30 PM');
    expect(clock('07:05:00'), '7:05 AM');
    expect(clock('12:00:00'), '12:00 PM');
    expect(clock('00:15:00'), '12:15 AM');
    expect(cutoffLabel('2026-12-05', '2026-12-04T13:00:00Z'), 'Fri 4 Dec, 6:00 PM');
    expect(cutoffLabel('2026-12-05', '2026-12-05T03:00:00Z'), '8:00 AM');
  });

  test('notification kinds open the right tab', () {
    expect(PushService.tabForKind('booking_dispatched'), PushService.tabBookings);
    expect(PushService.tabForKind('claim_approved'), PushService.tabKhata);
    expect(PushService.tabForKind('payment_recorded'), PushService.tabKhata);
    expect(PushService.tabForKind('booking_undelivered'), PushService.tabBookings);
    expect(PushService.tabForKind('ledger_corrected'), PushService.tabKhata);
    expect(PushService.tabForKind('adjustment_added'), PushService.tabKhata);
    expect(PushService.tabForKind('opening_balance_set'), PushService.tabKhata);
    expect(PushService.tabForKind('household_approved'), PushService.tabMore);
    expect(PushService.tabForKind('announcement'), PushService.tabBook);
    expect(PushService.tabForKind(null), PushService.tabMore);
  });
}
