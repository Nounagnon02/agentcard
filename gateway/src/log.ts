/** Structured JSON-lines logger. Never pass secrets: values that look like private keys are redacted anyway. */
export type Logger = (event: string, fields?: Record<string, unknown>) => void;

const PRIVATE_KEY_FIELD = /(private|secret|mnemonic|api[_-]?key|password)/i;

export function redact(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) out[k] = PRIVATE_KEY_FIELD.test(k) ? '[redacted]' : v;
  return out;
}

export function createLogger(sink: (line: string) => void = (l) => console.log(l), component = 'gateway'): Logger {
  return (event, fields = {}) => {
    sink(JSON.stringify({ t: new Date().toISOString(), component, event, ...redact(fields) }, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)));
  };
}

export const silentLogger: Logger = () => undefined;
