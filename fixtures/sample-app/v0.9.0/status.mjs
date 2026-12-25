export function overallStatus(checks) {
  if (checks.includes('outage')) return 'outage';
  if (checks.includes('degraded')) return 'degraded';
  return checks.length && checks.every(check => check === 'operational') ? 'operational' : 'unknown';
}
