import Foundation

/// Pictures go into the networks exactly as `packages/imaging` and `packages/ocr` would put them
/// there: golden.txt holds hashes of their numbers (see scripts/golden.ts).
func samplingChecks(_ golden: String) {
  let workers = Workers(3)
  struct Case {
    let name: String
    let numbers: [Double]
    let hash: String
    func int(_ i: Int) -> Int { Int(numbers[i]) }
  }
  func cases(_ kind: String) -> [Case] {
    let all = golden.split(separator: "\n").filter { $0.hasPrefix("\(kind) ") }.map { line -> Case in
      let words = line.split(separator: " ")
      return Case(name: words.dropLast().joined(separator: " "), numbers: words.dropFirst().dropLast().map { Double($0)! }, hash: String(words.last!))
    }
    check(!all.isEmpty, "no \(kind) in golden.txt")
    return all
  }

  Checks.group("pictures are scaled like in packages/imaging") {
    for c in cases("resize") {
      let area = Area(x: c.numbers[2], y: c.numbers[3], width: c.numbers[4], height: c.numbers[5])
      same(sha256(try noise(c.int(0), c.int(1)).resized(c.int(6), c.int(7), workers, area).rgb), c.hash, c.name)
    }
  }

  Checks.group("the detector gets the same numbers as in packages/ocr") {
    for c in cases("detector") {
      let (width, height, tensor) = try Ocr.detectorInput(noise(c.int(0), c.int(1)), c.int(2), workers)
      same([width, height], [c.int(3), c.int(4)], "\(c.name): size")
      same(tensor.read(UInt8.self) { sha256(Data(buffer: $0)) }, c.hash, c.name)
    }
  }

  Checks.group("lines are sampled like in packages/ocr") {
    for c in cases("line") {
      let page = Pyramid(noise(c.int(0), c.int(1)), workers)
      // Somewhere in the middle of the list, as in a page with many lines.
      let quad = Lines.Quad((0..<24).map { c.numbers[2 + $0 % 8] }, at: 8)
      let width = quad.width
      let padded = Lines.paddedWidth(width)
      same([width, padded], [c.int(10), c.int(11)], "\(c.name): width")
      // The memory is dirty from the line before.
      var tensor = [Float](repeating: 7, count: 3 * Lines.height * padded)
      try Lines.sample(page, quad, width, padded, &tensor)
      same(sha256(tensor.withUnsafeBytes { Data($0) }), c.hash, c.name)
    }
  }

  Checks.group("the number of threads changes nothing") {
    let page = noise(500, 700)
    let one = try page.resized(311, 402, Workers(1)).pixels
    for n in [2, 5, 10] { check(one == (try page.resized(311, 402, Workers(n)).pixels), "\(n) threads") }
  }
}
