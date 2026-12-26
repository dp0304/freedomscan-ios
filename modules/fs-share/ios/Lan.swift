import Foundation

/// An address of this phone in the local network.
struct Address: Equatable {
  let host: String
  /// `wifi`, `cable`, `hotspot`
  let kind: String
  var asMap: [String: Any] { ["host": host, "kind": kind] }
}

/// Addresses under which a computer nearby can reach this phone. Never mobile data, never a VPN.
enum Lan {
  static func addresses() -> [Address] {
    var list: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&list) == 0, let first = list else { return [] }
    defer { freeifaddrs(list) }
    var out: [Address] = []
    for i in sequence(first: first, next: { $0.pointee.ifa_next }) {
      let flags = Int32(bitPattern: i.pointee.ifa_flags)
      guard flags & IFF_UP != 0, flags & (IFF_LOOPBACK | IFF_POINTOPOINT) == 0 else { continue }
      guard let a = i.pointee.ifa_addr, a.pointee.sa_family == sa_family_t(AF_INET), let kind = kind(String(cString: i.pointee.ifa_name)) else { continue }
      let raw = a.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { UInt32(bigEndian: $0.pointee.sin_addr.s_addr) }
      guard reachable(raw, known: kind == "wifi") else { continue }
      let one = Address(host: dotted(raw), kind: kind)
      if !out.contains(where: { $0.host == one.host }) { out.append(one) }
    }
    let order = ["wifi", "cable", "hotspot"]
    return order.flatMap { kind in out.filter { $0.kind == kind } }
  }

  /// The names are fixed on iPhones: `pdp_ip` is mobile data, `utun` and `ipsec` are VPNs, `awdl` is
  /// AirDrop.
  private static func kind(_ name: String) -> String? {
    if name == "en0" { return "wifi" }
    if name.hasPrefix("bridge") { return "hotspot" }
    if name.hasPrefix("en") { return "cable" }
    return nil
  }

  private static func reachable(_ ip: UInt32, known: Bool) -> Bool {
    let a = ip >> 24
    let b = (ip >> 16) & 0xFF
    // Without a network a phone gives itself 169.254…, and 192.0.0… is a stand-in inside the phone.
    if a == 0 || a == 127 || (a == 169 && b == 254) || ip >> 8 == 0xC0_0000 { return false }
    // Some universities give public addresses to everyone in their Wi-Fi; elsewhere that would be a mistake.
    return known || a == 10 || (a == 172 && (16...31).contains(b)) || (a == 192 && b == 168)
  }

  static func dotted(_ ip: UInt32) -> String { "\(ip >> 24).\((ip >> 16) & 0xFF).\((ip >> 8) & 0xFF).\(ip & 0xFF)" }
}
