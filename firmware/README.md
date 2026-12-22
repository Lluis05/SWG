# Firmware (Device layer)

nRF Connect SDK v3.4.1 / Zephyr project for the Nordic nRF52840-DK, based on the
`peripheral_lbs` sample. All the code is in `src/main.c`.

- All the sensors are real (every module at 3.3 V):

  | Measure | Sensor | Pins |
  |---|---|---|
  | Temperature and humidity | DFR0067 (DHT11) | DATA P0.03 (A0), powered from a real VDD pin |
  | Water flow | SW-420 vibration sensor (Lab proxy; the Design uses a pulse flow meter) | DO P0.04 (A1), powered from P0.31 |
  | Posture | MPU-9250 accelerometer, I2C | SDA P0.26, SCL P0.27 |
  | Piglet scream | ICS-43434 microphone, I2S (Lab: a loud, high sound such as a whistle; the Design uses a classifier) | BCLK P0.28, LRCL P0.29, DOUT P0.30, SEL P1.10 |

- Crush alarm: a scream within 30 s after the sow lies down. It clears when she stands up.
- Low water flag: flow under 200 mL/min.
- Buttons:
  - Button 1: not used
  - Button 2: piglet scream by hand (backup for the demo)
  - Button 3: not used
  - Button 4: simulate a DHT11 failure on / off
- LEDs: LED1 = connected, LED2 = alarm, LED3 = sow lying, LED4 = running (blinks).
- Sends the 15-byte frame described in [`../docs/protocol.md`](../docs/protocol.md)
  as a BLE notification every 2 s.

## Just run it (no PC needed)

The firmware stays in the board's flash. If the board is already flashed:

1. Put the accelerometer in the "sow standing" position and keep it still. The board
   saves that position as standing when it starts; lying = tilted more than 60° from it.
   If it started in a wrong position, press RESET.
2. Power the board: USB cable on the short-side connector (J-Link) to any PC,
   phone charger or power bank. Power switch ON.
3. Open the SowGuard app on the phone (Bluetooth on).
4. LED1 turns on when the phone connects, and data appears in the app.

## Install the tools (once per PC)

| Tool | Why | How |
|---|---|---|
| SEGGER J-Link | Talks to the chip that flashes the board | Free download from segger.com (Arch: `paru -S jlink-software-and-documentation`, also installs the udev rules) |
| nrfutil | Nordic's command-line tool | Download from nordicsemi.com, then `nrfutil install device sdk-manager` |
| nRF Connect SDK v3.4.1 | Zephyr + ARM compiler + west | `nrfutil sdk-manager install v3.4.1` (several GB, installs to `~/ncs` on Linux and `C:\ncs` on Windows) |

Check that the board is detected:

```bash
nrfutil device list
```

## Build and flash

From this folder (`firmware/`):

```bash
# Tell west where Zephyr is (this repo is not inside the SDK folder). Once per terminal.
export ZEPHYR_BASE=$HOME/ncs/v3.4.1/zephyr

# Build (-p always = from scratch; use it the first time or after changing prj.conf/overlay)
nrfutil sdk-manager toolchain launch --ncs-version v3.4.1 -- west build -p always -b nrf52840dk/nrf52840 -d build .

# Flash (--erase wipes the board's memory first)
nrfutil sdk-manager toolchain launch --ncs-version v3.4.1 -- west flash -d build --erase
```

On Windows (PowerShell) only the first command changes; the `nrfutil` ones are the same:

```powershell
$env:ZEPHYR_BASE = "C:\ncs\v3.4.1\zephyr"
```

After small changes to `src/main.c` you can drop `-p always` (faster build).

## See the board's log (optional)

The board prints messages over the USB serial port at 115200 baud:

```bash
stty -F /dev/ttyACM0 115200 raw -echo
cat /dev/ttyACM0
```

You will see lines like `Connected`, `Connection params: interval 480 ms ...`,
`DHT11: 23 C, 45 %RH`. On Windows use PuTTY (or similar) on the board's COM port
at 115200.

## Files

| File | What it is |
|---|---|
| `src/main.c` | All the firmware: BLE (GAP + GATT), buttons, LEDs, the four sensors, frame |
| `prj.conf` | Zephyr options: BLE peripheral, name, connection parameters, sensors |
| `boards/nrf52840dk_nrf52840.overlay` | Devicetree: the DHT11 (P0.03), the SW-420 (P0.04), the I2S microphone and its SEL pin (P1.10), and a gpio-hog that sets P0.31 high to power the SW-420. The MPU-9250 uses the board's default I2C pins |
| `CMakeLists.txt` | Build file (from the Nordic sample) |
