import 'package:flutter/material.dart';

import '../core/models.dart';
import '../ui/common.dart';

/// Household registration (new, after rejection, or editing a pending registration).
class RegisterScreen extends StatefulWidget {
  const RegisterScreen({super.key, this.existing, this.standalone = false});

  /// Prefill from an existing (pending / rejected) registration.
  final Household? existing;

  /// Opened as a pushed page (edit from the pending screen) rather than as the gate's root.
  final bool standalone;

  @override
  State<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends State<RegisterScreen> {
  final _form = GlobalKey<FormState>();
  late final _name = TextEditingController(text: widget.existing?.name);
  late final _phone = TextEditingController(text: _localPhone(widget.existing?.phone));
  late final _street = TextEditingController(text: widget.existing?.street);
  late final _house = TextEditingController(text: widget.existing?.houseNumber);
  late final _portion = TextEditingController(text: widget.existing?.portion);
  String? _phaseId;
  List<Phase>? _phases;
  Object? _loadError;
  bool _busy = false;

  static String? _localPhone(String? e164) => e164 == null ? null : (e164.startsWith('+92') ? '0${e164.substring(3)}' : e164);

  @override
  void initState() {
    super.initState();
    _phaseId = widget.existing?.phaseId;
    _loadPhases();
  }

  Future<void> _loadPhases() async {
    setState(() => _loadError = null);
    try {
      final list = await SessionScope.read(context).api.getPhases();
      if (!mounted) return;
      setState(() {
        _phases = list;
        if (_phaseId != null && !list.any((p) => p.id == _phaseId)) _phaseId = null;
      });
    } catch (e) {
      if (mounted) setState(() => _loadError = e);
    }
  }

  @override
  void dispose() {
    for (final c in [_name, _phone, _street, _house, _portion]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    final s = SessionScope.read(context);
    try {
      final profile = await s.api.register(
        name: _name.text.trim(),
        phone: _phone.text.trim(),
        phaseId: _phaseId!,
        street: _street.text.trim(),
        houseNumber: _house.text.trim(),
        portion: _portion.text,
      );
      s.setProfile(profile);
      if (widget.standalone && mounted) Navigator.pop(context);
      toast('Registration sent. The plant will verify and approve it.');
    } catch (e) {
      toastError(e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  static final _phoneRe = RegExp(r'^(\+92|0092|92|0)?3\d{9}$');

  @override
  Widget build(BuildContext context) {
    final s = SessionScope.of(context);
    final rejected = widget.existing?.status == 'rejected';
    return Scaffold(
      appBar: AppBar(
        title: Text(widget.existing == null ? 'Register your household' : 'Your details'),
        actions: [if (!widget.standalone) TextButton(onPressed: () => s.signOut(), child: const Text('Sign out'))],
      ),
      body: _phases == null
          ? (_loadError != null ? ErrorView(error: _loadError!, onRetry: _loadPhases) : const LoadingView())
          : Form(
              key: _form,
              child: ListView(padding: const EdgeInsets.all(16), children: [
                if (rejected) ...[
                  Banner2(
                    color: Colors.red,
                    icon: Icons.error_outline,
                    text: 'Your registration was not approved${widget.existing?.rejectionReason != null ? ': ${widget.existing!.rejectionReason}' : '.'}\nPlease correct your details and send again.',
                  ),
                  const SizedBox(height: 16),
                ] else if (widget.existing == null) ...[
                  Text('Signed in as ${s.email ?? ''}', style: TextStyle(color: Colors.grey.shade700)),
                  const SizedBox(height: 16),
                ],
                TextFormField(
                  controller: _name,
                  textCapitalization: TextCapitalization.words,
                  decoration: const InputDecoration(labelText: 'Full name'),
                  maxLength: 80,
                  validator: (v) => (v == null || v.trim().length < 2) ? 'Enter your full name' : null,
                ),
                const SizedBox(height: 8),
                TextFormField(
                  controller: _phone,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(labelText: 'Mobile number (WhatsApp)', hintText: '0300 1234567'),
                  validator: (v) => _phoneRe.hasMatch((v ?? '').replaceAll(RegExp(r'[\s-]'), '')) ? null : 'Enter a valid mobile number, e.g. 0300 1234567',
                ),
                const SizedBox(height: 16),
                DropdownButtonFormField<String>(
                  initialValue: _phaseId,
                  decoration: const InputDecoration(labelText: 'Phase'),
                  items: [for (final p in _phases!) DropdownMenuItem(value: p.id, child: Text(p.name))],
                  onChanged: (v) => setState(() => _phaseId = v),
                  validator: (v) => v == null ? 'Choose your phase' : null,
                ),
                const SizedBox(height: 16),
                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(
                    child: TextFormField(
                      controller: _street,
                      decoration: const InputDecoration(labelText: 'Street'),
                      maxLength: 40,
                      validator: (v) => (v == null || v.trim().isEmpty) ? 'Required' : null,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: TextFormField(
                      controller: _house,
                      decoration: const InputDecoration(labelText: 'House no.'),
                      maxLength: 20,
                      validator: (v) => (v == null || v.trim().isEmpty) ? 'Required' : null,
                    ),
                  ),
                ]),
                TextFormField(
                  controller: _portion,
                  decoration: const InputDecoration(
                    labelText: 'Portion (optional)',
                    hintText: 'e.g. Upper portion, Ground floor',
                    helperText: 'Only if more than one family lives in this house',
                  ),
                  maxLength: 30,
                ),
                const SizedBox(height: 16),
                FilledButton(
                  onPressed: _busy ? null : _submit,
                  child: _busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white)) : Text(widget.existing == null ? 'Send registration' : 'Send again'),
                ),
                const SizedBox(height: 12),
                Text(
                  'The plant will check your details before you can book. Your number is used only by the plant to contact you about deliveries.',
                  style: TextStyle(color: Colors.grey.shade600, fontSize: 13),
                  textAlign: TextAlign.center,
                ),
              ]),
            ),
    );
  }
}
