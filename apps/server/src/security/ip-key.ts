import { BlockList, isIP } from "node:net";

interface Address {
  address: string;
  family: "ipv4" | "ipv6";
}

function normalizeAddress(input: string | undefined): Address | undefined {
  const value = input?.trim();
  if (!value || value.includes("%")) return;
  const family = isIP(value);
  if (family === 4) return { address: value, family: "ipv4" };
  if (family !== 6) return;
  const address = new URL(`http://[${value}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/u.exec(address);
  if (mapped) {
    const upper = Number.parseInt(mapped[1]!, 16);
    const lower = Number.parseInt(mapped[2]!, 16);
    return {
      address: [upper >> 8, upper & 255, lower >> 8, lower & 255].join("."),
      family: "ipv4",
    };
  }
  return { address, family: "ipv6" };
}

function ipv6Prefix(address: string): string {
  const [head = "", tail] = address.split("::", 2);
  const left = head ? head.split(":") : [];
  if (tail === undefined) return left.slice(0, 4).join(":") + "::/64";
  const right = tail ? tail.split(":") : [];
  const groups = [
    ...left,
    ...Array<string>(8 - left.length - right.length).fill("0"),
    ...right,
  ];
  return groups.slice(0, 4).join(":") + "::/64";
}

export function createIpKey(proxyCidrs: readonly string[]) {
  const ipv4 = new BlockList();
  const ipv6 = new BlockList();
  for (const cidr of proxyCidrs) {
    const [address, prefix] = cidr.split("/");
    const parsed = normalizeAddress(address);
    if (!address || !parsed) continue;
    const bits = Number(prefix);
    if (parsed.family === "ipv4") {
      const mapped = isIP(address) === 6;
      if (!mapped || bits >= 96)
        ipv4.addSubnet(parsed.address, mapped ? bits - 96 : bits, "ipv4");
    } else {
      ipv6.addSubnet(parsed.address, bits, "ipv6");
    }
  }
  return (
    remoteAddress: string | undefined,
    realIp: string | string[] | undefined,
  ): string => {
    const socket = normalizeAddress(remoteAddress);
    if (!socket) return "unknown";
    const names = socket.family === "ipv4" ? ipv4 : ipv6;
    const forwarded =
      typeof realIp === "string" && names.check(socket.address, socket.family)
        ? normalizeAddress(realIp)
        : undefined;
    const peer = forwarded ?? socket;
    return peer.family === "ipv4" ? peer.address : ipv6Prefix(peer.address);
  };
}
