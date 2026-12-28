import { isIPv6 } from "node:net";

/**
 * Whom a sign-in limit counts. An IPv4 address is one client; of IPv6 every connection has at
 * least a /64, so whoever is behind it could take another address for each try.
 */
export function clientNetwork(ip: string | undefined): string {
  if (ip === undefined || !isIPv6(ip)) return String(ip);
  // The one way of writing it, without the zone.
  const address = new URL(`http://[${ip.split("%")[0] ?? ""}]`).hostname.slice(1, -1);
  // An IPv4 client on a socket that takes both.
  if (address.startsWith("::ffff:")) return address;
  const [head = "", tail] = address.split("::");
  const groups = (part: string): string[] => (part === "" ? [] : part.split(":"));
  const before = groups(head);
  const after = tail === undefined ? [] : groups(tail);
  const zeros = Array.from({ length: 8 - before.length - after.length }, () => "0");
  return `${[...before, ...zeros, ...after].slice(0, 4).join(":")}::/64`;
}
