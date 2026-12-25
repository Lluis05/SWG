import 'package:flutter_test/flutter_test.dart';
import 'package:sowguard/models/sensor_reading.dart';

void main() {
  test('the JSON has the names and the time format of the protocol', () {
    const reading = SensorReading(
      seq: 1234,
      timestampMs: 2468000,
      waterMlMin: 85,
      tempC: 22.0,
      humidity: 55.0,
      lying: true,
      crushAlarm: false,
      lowWater: true,
      sensorError: false,
    );

    final json = reading.toJson('node-01', DateTime.utc(2027, 1, 7, 10, 30));

    expect(json, {
      'deviceId': 'node-01',
      'receivedAt': '2027-01-07T10:30:00.000Z',
      'seq': 1234,
      'timestampMs': 2468000,
      'tempC': 22.0,
      'humidity': 55.0,
      'waterMlMin': 85,
      'lying': true,
      'crushAlarm': false,
      'lowWater': true,
      'sensorError': false,
    });
  });
}
