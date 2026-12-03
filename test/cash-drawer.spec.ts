import { execFile } from 'child_process';
import { findCashDrawer, sendCashDrawerPulse } from '../src/cash-drawer';

jest.mock('child_process', () => ({ execFile: jest.fn() }));

const driver = execFile as unknown as jest.Mock;
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const deviceId = 'USB\\VID_067B&PID_2303\\TRIGGER1';

beforeAll(() => Object.defineProperty(process, 'platform', { ...platform, value: 'win32' }));
afterAll(() => Object.defineProperty(process, 'platform', platform));
beforeEach(() => driver.mockReset());

test('records the USB device identity and writes a bounded pulse for that device', async () => {
  driver.mockImplementationOnce((_file, _args, _options, cb) => cb(null, { stdout: deviceId + '\r\n' }));
  const config = await findCashDrawer('COM3');
  expect(config).toEqual({ port: 'COM3', usb_id: deviceId });

  driver.mockImplementationOnce((_file, _args, _options, cb) => cb(null, { stdout: '' }));
  const expiry = Date.now() + 5_000;
  await sendCashDrawerPulse(config, expiry);
  expect(driver.mock.calls[1][1].at(-1)).toContain('$serial.Write([byte[]]@(0x00), 0, 1)');
  expect(driver.mock.calls[1][2]).toMatchObject({
    windowsHide: true,
    env: {
      GONAILS_DRAWER_PORT: 'COM3',
      GONAILS_DRAWER_USB_ID: deviceId,
      GONAILS_DRAWER_EXPIRES: String(expiry),
    },
  });
  expect(driver.mock.calls[1][2].timeout).toBeLessThanOrEqual(5_000);
});

test('rejects expired, unconfigured and malformed port requests before touching Windows', async () => {
  await expect(sendCashDrawerPulse({ port: 'COM3', usb_id: deviceId }, Date.now() - 1)).rejects.toThrow('expired');
  await expect(sendCashDrawerPulse(undefined, Date.now() + 1_000)).rejects.toThrow('Set up');
  await expect(findCashDrawer('COM3 & invalid')).rejects.toThrow('USB COM port');
  expect(driver).not.toHaveBeenCalled();
});
