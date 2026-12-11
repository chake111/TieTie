import { expect, it } from "vitest";
import { createIpKey } from "./ip-key.js";

it("uses a single valid peer address only from configured proxy subnets", () => {
  const key = createIpKey(["172.28.0.0/24", "::1/128"]);
  expect(key("::ffff:172.28.0.4", "192.0.2.55")).toBe("192.0.2.55");
  expect(key("172.29.0.4", "192.0.2.55")).toBe("172.29.0.4");
  expect(key("172.28.0.4", "192.0.2.55, 192.0.2.56")).toBe("172.28.0.4");
  expect(key("172.28.0.4", ["192.0.2.55", "192.0.2.56"])).toBe("172.28.0.4");
  expect(key("::1", "::ffff:c000:237")).toBe("192.0.2.55");
});

it("normalizes IPv6 host bits and alternate textual formats to one prefix key", () => {
  const key = createIpKey(["2001:db8:1:2::/64"]);
  expect(key("2001:0db8:0001:0002::21", "2001:db8:abcd:10::55")).toBe(
    "2001:db8:abcd:10::/64",
  );
  expect(key("2001:db8:abcd:10:0:1:2:3", undefined)).toBe(
    "2001:db8:abcd:10::/64",
  );
  expect(key("2001:db8:abcd:11::1", "192.0.2.55")).toBe(
    "2001:db8:abcd:11::/64",
  );
});
