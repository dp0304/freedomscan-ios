import NetworkExtension

/// The network that a code describes, for the system's own question "Join this network?". Needs the
/// entitlement `com.apple.developer.networking.HotspotConfiguration`; without it the system refuses, and
/// the app copies the password instead.
enum Wifi {
  /// Nil for a network that can't be described to the system.
  static func network(_ ssid: String, _ password: String, _ security: String, hidden: Bool) -> NEHotspotConfiguration? {
    // The limits of the standards. Beyond them the system throws an exception.
    if !(1...32 ~= ssid.utf8.count) { return nil }
    let made: NEHotspotConfiguration
    switch security {
    case "nopass": made = NEHotspotConfiguration(ssid: ssid)
    // (one name for WPA, WPA2 and WPA3)
    case "WPA", "SAE":
      let key = password.count == 64 && password.allSatisfy(\.isHexDigit)
      if !key, !(8...63 ~= password.utf8.count) { return nil }
      made = NEHotspotConfiguration(ssid: ssid, passphrase: password, isWEP: false)
    default: return nil
    }
    made.hidden = hidden
    return made
  }

  /// "saved", "no", or "unavailable" where the system can't ask.
  static func answer(_ error: Error?) -> String {
    guard let error = error as NSError? else { return "saved" }
    if error.domain != NEHotspotConfigurationErrorDomain { return "unavailable" }
    switch error.code {
    case NEHotspotConfigurationError.alreadyAssociated.rawValue: return "saved"
    case NEHotspotConfigurationError.userDenied.rawValue: return "no"
    default: return "unavailable"
    }
  }
}
