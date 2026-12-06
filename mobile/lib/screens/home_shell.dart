import 'package:flutter/material.dart';

import '../core/session.dart';
import '../ui/common.dart';
import 'book.dart';
import 'bookings.dart';
import 'khata.dart';
import 'more.dart';

class HomeShell extends StatefulWidget {
  const HomeShell({super.key});
  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _tab = 0;
  // Bumped to make a tab reload (e.g. after booking, Bookings should show the new one).
  final _reload = List<int>.filled(4, 0);
  AppSession? _session; // kept for dispose(), where context lookups are not allowed

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final s = SessionScope.read(context);
    _session = s;
    s.requestedTab.removeListener(_onRequestedTab);
    s.requestedTab.addListener(_onRequestedTab);
    s.dataChanged.removeListener(_onDataChanged);
    s.dataChanged.addListener(_onDataChanged);
    WidgetsBinding.instance.addPostFrameCallback((_) => _onRequestedTab());
  }

  void _onRequestedTab() {
    if (!mounted) return;
    final s = SessionScope.read(context);
    final t = s.requestedTab.value;
    if (t != null) {
      s.requestedTab.value = null;
      goTo(t);
    }
  }

  @override
  void dispose() {
    _session?.requestedTab.removeListener(_onRequestedTab);
    _session?.dataChanged.removeListener(_onDataChanged);
    super.dispose();
  }

  // Lists reload; the Book tab is left alone so a half-filled booking is not wiped.
  void _onDataChanged() {
    if (!mounted) return;
    setState(() {
      for (final t in _listTabs) {
        _reload[t]++;
      }
    });
  }

  static const _listTabs = [1, 2, 3];

  void goTo(int tab) => setState(() {
        _tab = tab;
        _reload[tab]++;
      });

  @override
  Widget build(BuildContext context) {
    final s = SessionScope.of(context);
    final unread = s.profile?.unreadNotifications ?? 0;
    final pages = [
      BookScreen(key: ValueKey('book${_reload[0]}'), onBooked: () => goTo(1)),
      BookingsScreen(key: ValueKey('bookings${_reload[1]}'), onReportPayment: () => goTo(2)),
      KhataScreen(key: ValueKey('khata${_reload[2]}')),
      MoreScreen(key: ValueKey('more${_reload[3]}')),
    ];
    return Scaffold(
      body: IndexedStack(index: _tab, children: pages),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        // Lists always reload when opened, so balances and statuses are never stale; Book keeps its state
        // unless its tab is tapped again.
        onDestinationSelected: (i) => i == _tab || _listTabs.contains(i) ? goTo(i) : setState(() => _tab = i),
        destinations: [
          const NavigationDestination(icon: Icon(Icons.calendar_month_outlined), selectedIcon: Icon(Icons.calendar_month), label: 'Book'),
          const NavigationDestination(icon: Icon(Icons.local_shipping_outlined), selectedIcon: Icon(Icons.local_shipping), label: 'My bookings'),
          const NavigationDestination(icon: Icon(Icons.account_balance_wallet_outlined), selectedIcon: Icon(Icons.account_balance_wallet), label: 'Khata'),
          NavigationDestination(
            icon: Badge(isLabelVisible: unread > 0, label: Text('$unread'), child: const Icon(Icons.menu)),
            label: 'More',
          ),
        ],
      ),
    );
  }
}
