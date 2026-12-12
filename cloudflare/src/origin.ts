export function isAllowedOrigin(origin: string, configuredOrigin: string): boolean {
  if (origin === configuredOrigin) return true;
  try {
    const configured = new URL(configuredOrigin);
    const actual = new URL(origin);
    const isLocalConfiguration =
      configured.protocol === 'http:' &&
      (configured.hostname === 'localhost' || configured.hostname === '127.0.0.1');
    return (
      isLocalConfiguration &&
      actual.protocol === 'http:' &&
      (actual.hostname === 'localhost' || actual.hostname === '127.0.0.1')
    );
  } catch {
    return false;
  }
}
