import Foundation

// checks <folder for pictures> <folder with codes or ""> <folder with scenes or ""> [part of a name]
setvbuf(stdout, nil, _IOLBF, 0)
let arguments = CommandLine.arguments
let out = URL(fileURLWithPath: arguments[1], isDirectory: true)
Checks.only = arguments.dropFirst(4).first
func folder(_ i: Int) -> URL? { arguments[i].isEmpty ? nil : URL(fileURLWithPath: arguments[i], isDirectory: true) }
geometryChecks()
stageChecks(out)
finderChecks(folder(3))
codeChecks(folder(2))
wifiChecks()

// Pictures for calls.ts.
if Checks.only == nil {
  save(Scene().picture, out.appendingPathComponent("page.jpg"))
  save(Scene(page: false).picture, out.appendingPathComponent("table.jpg"))
  let codes = drawing(1000, 1400) { g in
    g.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
    g.fill(CGRect(x: 0, y: 0, width: 1000, height: 1400))
    g.translateBy(x: 0, y: 1400)
    g.scaleBy(x: 1, y: -1)
    g.draw(Symbols.qr(Data("https://www.example.com/menu".utf8)), in: CGRect(x: 300, y: 700, width: 500, height: 500))
    g.draw(Symbols.bars(Symbols.ean13("4710088432339")), in: CGRect(x: 100, y: 200, width: 345, height: 240))
  }
  save(codes, out.appendingPathComponent("codes.png"), png: true)
}
print(Checks.failures == 0 ? "all good" : "\(Checks.failures) problems")
exit(Checks.failures == 0 ? 0 : 1)
