import { execFile } from 'child_process';
import { join } from 'path';
import { promisify } from 'util';
import type { CashDrawerConfig } from './config';

const exec = promisify(execFile);
export const drawerPortPattern = /^COM[1-9][0-9]{0,2}$/;
export const drawerUsbPattern = /^USB\\[\x20-\x7e]{1,220}$/i;
let opening = false;

// Resolve the present USB device each time. Windows can reassign COM numbers,
// including to other peripherals; matching the saved device avoids pulsing one.
const script = String.raw`
$ErrorActionPreference = 'Stop'
$portName = $env:GONAILS_DRAWER_PORT
$portSuffix = ' \(' + [regex]::Escape($portName) + '\)$'
$usbPorts = @(Get-PnpDevice -PresentOnly -Class Ports | Where-Object {
  $_.InstanceId.StartsWith('USB\', [StringComparison]::OrdinalIgnoreCase) -and $_.FriendlyName -match $portSuffix
})
if ($usbPorts.Count -ne 1) { throw 'The selected USB COM port is unavailable.' }
$deviceId = $usbPorts[0].InstanceId
if (-not $env:GONAILS_DRAWER_USB_ID) { [Console]::WriteLine($deviceId); exit 0 }
if ($deviceId -ne $env:GONAILS_DRAWER_USB_ID) { throw 'The USB device on this COM port changed.' }
$serial = [System.IO.Ports.SerialPort]::new($portName, 9600, 'None', 8, 'One')
$serial.WriteTimeout = 500
try {
  if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge [long]$env:GONAILS_DRAWER_EXPIRES) { throw 'Drawer request expired.' }
  $serial.Open()
  if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge [long]$env:GONAILS_DRAWER_EXPIRES) { throw 'Drawer request expired.' }
  # The dedicated AT10U3-00102-00000 activates on any data. Send one byte.
  $serial.Write([byte[]]@(0x00), 0, 1)
  $serial.BaseStream.Flush()
} finally {
  $serial.Dispose()
}
`;

async function run(port: string, usbId: string, expiresAt: number): Promise<string> {
  if (process.platform !== 'win32') throw new Error('Cash drawers require the Windows agent');
  if (!drawerPortPattern.test(port)) throw new Error('Enter a USB COM port, such as COM3');
  const remaining = expiresAt - Date.now();
  if (!Number.isSafeInteger(expiresAt) || remaining <= 0 || remaining > 12_000) {
    throw new Error('Drawer request expired');
  }
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = await exec(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    timeout: remaining,
    windowsHide: true,
    maxBuffer: 32 * 1024,
    env: {
      ...process.env,
      GONAILS_DRAWER_PORT: port,
      GONAILS_DRAWER_USB_ID: usbId,
      GONAILS_DRAWER_EXPIRES: String(expiresAt),
    },
  }).catch(() => {
    throw new Error('Check the cash drawer USB connection and COM port');
  });
  return result.stdout.trim();
}

export async function findCashDrawer(port: string): Promise<CashDrawerConfig> {
  const usb_id = await run(port, '', Date.now() + 10_000);
  if (!drawerUsbPattern.test(usb_id)) throw new Error('The selected USB COM device could not be identified');
  return { port, usb_id };
}

export async function sendCashDrawerPulse(config: CashDrawerConfig | undefined, expiresAt: number): Promise<void> {
  if (!config || !drawerUsbPattern.test(config.usb_id)) throw new Error('Set up the cash drawer in the Windows agent first');
  if (opening) throw new Error('A drawer command is already running');
  opening = true;
  try {
    await run(config.port, config.usb_id, expiresAt);
  } finally {
    opening = false;
  }
}
