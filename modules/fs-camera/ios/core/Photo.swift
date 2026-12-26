@preconcurrency import AVFoundation
import AudioToolbox
import Foundation
import ImageIO

struct PhotoError: LocalizedError, Sendable {
  let message: String
  init(_ message: String) { self.message = message }
  var errorDescription: String? { message }
}

/// The files of photos.
enum PhotoFile {
  /// From here on the camera's own file is wanted, nearly without loss. Lower values save space.
  private static let keepFrom = 0.9

  static func format(quality: Double) -> [String: Any] {
    let wanted = quality.isFinite ? min(max(quality, 0.01), 1) : 1
    return [AVVideoCodecKey: AVVideoCodecType.jpeg, AVVideoCompressionPropertiesKey: [AVVideoQualityKey: wanted >= keepFrom ? 0.95 : wanted]]
  }

  /// A new name in the app's cache folder. Nobody deletes the file but the app.
  static func fresh() -> URL {
    let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first ?? FileManager.default.temporaryDirectory
    return caches.appendingPathComponent("scan-camera/\(UUID().uuidString.lowercased()).jpg")
  }

  static func write(_ jpeg: Data, _ file: URL) throws -> PixelSize {
    try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    try jpeg.write(to: file)
    guard let size = size(file) else { throw PhotoError("The camera wrote no readable picture") }
    return size
  }

  /// Size of the upright picture: the pixels lie as the sensor delivered them, which way is up is in the
  /// EXIF orientation, as in every camera's files.
  private static func size(_ file: URL) -> PixelSize? {
    guard let source = CGImageSourceCreateWithURL(file as CFURL, nil), let facts = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = facts[kCGImagePropertyPixelWidth] as? Int, let height = facts[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0
    else { return nil }
    let turned = (facts[kCGImagePropertyOrientation] as? Int ?? 1) > 4
    return turned ? PixelSize(width: height, height: width) : PixelSize(width: width, height: height)
  }
}

/// Follows one photo from the shutter to its file. AVFoundation calls it on a queue of its own.
final class PhotoDelegate: NSObject, AVCapturePhotoCaptureDelegate, @unchecked Sendable {
  private static let shutter: SystemSoundID = 1108

  private let order: PhotoOrder
  private let seconds: @Sendable (CMTime) -> Double
  private let started: @Sendable () -> Void
  private let done: @Sendable (Int64, Result<PhotoTaken, Error>) -> Void
  private var result: Result<PhotoTaken, Error> = .failure(PhotoError("The camera gave no photo"))

  init(_ order: PhotoOrder, seconds: @escaping @Sendable (CMTime) -> Double, started: @escaping @Sendable () -> Void, done: @escaping @Sendable (Int64, Result<PhotoTaken, Error>) -> Void) {
    self.order = order
    self.seconds = seconds
    self.started = started
    self.done = done
  }

  func photoOutput(_ output: AVCapturePhotoOutput, willCapturePhotoFor resolvedSettings: AVCaptureResolvedPhotoSettings) {
    // Before iOS 18 there is no switch for the sound; letting go of it is what expo-camera does too.
    if #unavailable(iOS 18.0), order.silent { AudioServicesDisposeSystemSoundID(PhotoDelegate.shutter) }
    started()
  }

  func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
    if let error {
      result = .failure(error)
      return
    }
    result = Result {
      guard let data = photo.fileDataRepresentation() else { throw PhotoError("The camera gave no readable photo") }
      let size = try PhotoFile.write(data, order.file)
      let exposed = photo.timestamp.isValid ? seconds(photo.timestamp) : .nan
      return PhotoTaken(size: size, exposed: exposed.isFinite && exposed > 0 ? exposed : nil)
    }
  }

  func photoOutput(_ output: AVCapturePhotoOutput, didFinishCaptureFor resolvedSettings: AVCaptureResolvedPhotoSettings, error: Error?) {
    if let error, case .success = result { result = .failure(error) }
    if case .failure = result { try? FileManager.default.removeItem(at: order.file) }
    done(resolvedSettings.uniqueID, result)
  }
}
