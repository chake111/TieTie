export function ownValue<T extends object, K extends keyof T>(
  source: T,
  key: K,
): T[K] {
  if (!Object.hasOwn(source, key)) throw new RangeError("Unknown property");
  const { [key]: value } = source;
  return value;
}
