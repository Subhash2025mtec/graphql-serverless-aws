export function log(level: 'info' | 'warn' | 'error', msg: string, extra: Record<string, unknown> = {}): void {
  // JSON lines -> CloudWatch Logs (awslogs driver), queryable with Logs Insights.
  console[level](JSON.stringify({ level, msg, time: new Date().toISOString(), ...extra }));
}
