export function buildSecurityHeaders(
  wsOrigin: string,
  frameAncestors: readonly string[] = [],
) {
  return {
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "style-src-attr 'none'",
      "img-src 'self' data:",
      "font-src 'self'",
      `connect-src 'self' ${wsOrigin}`,
      "object-src 'none'",
      "base-uri 'none'",
      `frame-ancestors ${frameAncestors.join(" ") || "'none'"}`,
      "form-action 'self'",
    ].join("; "),
    "Cache-Control": "no-store",
  };
}

export function isAllowedWsOrigin(
  origin: string | string[] | undefined,
  allowedOrigins: readonly string[],
): boolean {
  return typeof origin === "string" && allowedOrigins.includes(origin);
}
