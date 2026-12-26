// The folders of the user: `Tree` and `Folders` on real disks. See run.sh.
//   folders <work folder> <filter or "">                    on this disk
//   folders <work folder> <filter or ""> disk <mount>       on a small disk of another kind
//   folders <work folder> "" stick <mount> <step>           a stick that comes and goes
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
let arguments = CommandLine.arguments
let work = URL(fileURLWithPath: arguments[1], isDirectory: true)
if !arguments[2].isEmpty { Checks.only = arguments[2] }
desk = work.appendingPathComponent("desk", isDirectory: true)
try files.createDirectory(at: desk, withIntermediateDirectories: true)
let marks = work.appendingPathComponent("marks/folders.plist")

if arguments.count > 5, arguments[3] == "stick" {
  stickChecks(URL(fileURLWithPath: arguments[4], isDirectory: true), work.appendingPathComponent("stick.plist"), work.appendingPathComponent("stick.txt"), arguments[5])
} else if arguments.count > 4 {
  let mount = URL(fileURLWithPath: arguments[4], isDirectory: true)
  treeChecks(mount.lastPathComponent, mount)
  sharedChecks(mount.lastPathComponent, mount, marks)
  fullChecks(mount.lastPathComponent, mount, marks)
} else {
  let here = work.appendingPathComponent("here", isDirectory: true)
  treeChecks("this disk", here)
  sharedChecks("this disk", here, marks)
  folderChecks(here, marks)
}
exit(Checks.failures == 0 ? 0 : 1)
