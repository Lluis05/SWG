import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:mqtt_client/mqtt_client.dart';
import 'package:mqtt_client/mqtt_server_client.dart';

import '../models/sensor_reading.dart';
import 'cloud_config.dart';

/// Sends the readings to Azure with MQTT.
///
/// The readings wait in a list and every 30 s we send them all in one message.
/// Without internet they stay in the list until the next try.
class CloudSender {
  final String deviceId; // name of the node in the cloud
  String status = 'Cloud: waiting for readings'; // the screen shows it

  final List<Map<String, dynamic>> _pending = []; // readings not sent yet
  MqttServerClient? _client;
  late final Timer _timer;
  bool _sending = false;
  bool _crushBefore = false;
  bool _crushWaiting = false; // a new crushing alarm that is not sent yet
  int _sent = 0;

  CloudSender(this.deviceId) {
    _timer = Timer.periodic(const Duration(seconds: 30), (_) => _send());
  }

  /// The screen calls this with every new reading.
  void add(SensorReading reading) {
    _pending.add(reading.toJson(deviceId, DateTime.now()));

    // If there is no internet for a long time we only keep the last hour
    if (_pending.length > 1800) {
      _pending.removeAt(0);
    }

    // A new crushing alarm is urgent so we send it now
    if (reading.crushAlarm && !_crushBefore) {
      _crushWaiting = true;
      _send();
    }
    _crushBefore = reading.crushAlarm;
  }

  /// Stops sending. A stopped sender is not used again.
  void stop() {
    _timer.cancel();
    _client?.disconnect();
  }

  Future<void> _send() async {
    if (_sending || _pending.isEmpty) return;
    _sending = true;
    _crushWaiting = false;

    // One message has 10 minutes of readings at most
    final batch = _pending.take(300).toList();
    try {
      await _connect();

      // The free plan counts 0.5 KB as one message so we compress the data
      final bytes = gzip.encode(utf8.encode(jsonEncode(batch)));
      final message = MqttClientPayloadBuilder();
      for (final byte in bytes) {
        message.addByte(byte);
      }

      // With QoS 1 the hub answers when it has the message
      final answer = _client!.published!.first;
      _client!.publishMessage(
        'devices/$gatewayId/messages/events/',
        MqttQos.atLeastOnce,
        message.payload!,
      );
      await answer.timeout(const Duration(seconds: 10));

      // The cloud has them so we can remove them from the list
      _pending.removeWhere(batch.contains);
      _sent += batch.length;
      status = 'Cloud: $_sent readings sent';
      debugPrint('CLOUD: sent ${batch.length} readings, ${bytes.length} bytes');
    } catch (e) {
      status = 'Cloud: no connection, ${_pending.length} readings waiting';
      debugPrint('CLOUD: error $e');
      _client?.disconnect();
      _client = null;
    }
    _sending = false;

    // An alarm started while we were sending, so we send again now
    // The timer is not active if this sender was stopped
    if (_crushWaiting && _timer.isActive) {
      _send();
    }
  }

  /// Opens the connection with the hub if it is not open.
  Future<void> _connect() async {
    final state = _client?.connectionStatus?.state;
    if (state == MqttConnectionState.connected) return;

    // The certificate proves who we are so there is no password
    const file = 'assets/certs/$gatewayId';
    final cert = await rootBundle.loadString('$file-cert.pem');
    final key = await rootBundle.loadString('$file-key.pem');
    final security = SecurityContext(withTrustedRoots: true);
    security.useCertificateChainBytes(utf8.encode(cert));
    security.usePrivateKeyBytes(utf8.encode(key));

    final client = MqttServerClient.withPort(hubHost, gatewayId, 8883);
    client.secure = true;
    client.securityContext = security;
    client.keepAlivePeriod = 60;
    client.setProtocolV311(); // the hub does not accept older versions
    // Some networks block this port so we stop trying after 10 s
    client.connectionTimeout = 10000;
    client.connectionMessage =
        MqttConnectMessage().withClientIdentifier(gatewayId).startClean();

    // The hub wants the user name written like this
    await client.connect('$hubHost/$gatewayId/?api-version=2021-04-12');
    _client = client;
  }
}
