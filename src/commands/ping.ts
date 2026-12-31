import { sendCommand } from '../pax-client';
import { COMMAND, SUCCESS_CODE, subField } from '../poslink-protocol';
import type { DeviceEntry } from '../config';
import type { CommandDiagnostics, PaxResult } from '../protocol/messages';

// The manual test waits for this timeout so it can report where the probe failed.
const TIMEOUT_MS = 9_000;

/**
 * Initialize (A00) — asks the terminal to identify itself. It touches no card
 * and starts no transaction, so it is safe to call as a liveness probe.
 *
 * The response layout differs from DoCredit: Status, Command, Version,
 * ResponseCode, ResponseMessage, SN, ModelName, OSVersion, MacAddress, …
 */
const INIT_RESPONSE_CODE = 3;
const INIT_RESPONSE_MESSAGE = 4;
const INIT_SERIAL_NUMBER = 5;
const INIT_MODEL_NAME = 6;

export interface TerminalIdentity {
  resultCode: string;
  resultText: string;
  serial: string;
  model: string;
}

export function probeFailure(device: DeviceEntry, id: TerminalIdentity): 'TERMINAL_WRONG_DEVICE' | 'TERMINAL_INVALID_RESPONSE' | 'TERMINAL_REJECTED_PROBE' | undefined {
  if (device.serial && id.serial && device.serial !== id.serial) return 'TERMINAL_WRONG_DEVICE';
  if (!id.resultCode || (id.resultCode === SUCCESS_CODE && !id.serial)) return 'TERMINAL_INVALID_RESPONSE';
  if (id.resultCode !== SUCCESS_CODE) return 'TERMINAL_REJECTED_PROBE';
}

/** Send A00 to an address and read who answered. Rejects when nothing answers. */
export async function initialize(ip: string, port: number, timeoutMs: number, diagnostics?: Partial<CommandDiagnostics>): Promise<TerminalIdentity> {
  const parsed = await sendCommand({ ip, port, timeoutMs, diagnostics }, COMMAND.INITIALIZE);
  return {
    resultCode: subField(parsed, INIT_RESPONSE_CODE, 0),
    resultText: subField(parsed, INIT_RESPONSE_MESSAGE, 0),
    serial: subField(parsed, INIT_SERIAL_NUMBER, 0).trim(),
    model: subField(parsed, INIT_MODEL_NAME, 0),
  };
}

export async function handlePing(device: DeviceEntry, diagnostics?: Partial<CommandDiagnostics>): Promise<PaxResult> {
  const identity = await initialize(device.ip, device.port, TIMEOUT_MS, diagnostics);
  const { resultCode, resultText, serial, model } = identity;
  const failure = probeFailure(device, identity);

  return {
    // A reply without a response code is not a success.
    result_code: failure === 'TERMINAL_REJECTED_PROBE' ? resultCode : failure ?? resultCode,
    result_text: failure === 'TERMINAL_WRONG_DEVICE' ? 'A different terminal answered at this address' : resultText,
    ref_num: '',
    auth_code: '',
    card_type: '',
    last_four: '',
    approved_amount_cents: 0,
    tip_amount_cents: 0,
    // Serial and model make it obvious in the logs which terminal answered.
    raw_response: {
      resultCode,
      resultText,
      serialNumber: serial,
      modelName: model,
    },
  };
}
