export function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

export function log(level: 'info' | 'warn' | 'error', msg: string, extra: Record<string, unknown> = {}): void {
  // Structured JSON logs are searchable with CloudWatch Logs Insights.
  console[level](JSON.stringify({ level, msg, ...extra }));
}
