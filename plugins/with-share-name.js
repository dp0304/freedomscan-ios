/**
 * The share sheet shows the name of the extension, and expo-sharing calls it "expo-sharing-extension". Here it gets the
 * app's own name, also in the languages of `locales/`.
 * (Plugins run from the last to the first: this one stands before expo-sharing.)
 */
const fs = require("node:fs");
const path = require("node:path");
const { withDangerousMod, withXcodeProject } = require("expo/config-plugins");

const TARGET = "expo-sharing-extension";
const FILE = "InfoPlist.strings";
const NAME = /(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*(?=<\/string>)/;

/** "zh-Hant" → "自由掃描" */
function names(config, root) {
  const all = Object.entries(config.locales ?? {}).map(([language, file]) => [language, JSON.parse(fs.readFileSync(path.resolve(root, file), "utf8")).ios?.CFBundleDisplayName]);
  return Object.fromEntries(all.filter(([, name]) => name));
}

const withFiles = (config) =>
  withDangerousMod(config, [
    "ios",
    (c) => {
      const folder = path.join(c.modRequest.platformProjectRoot, TARGET);
      const file = path.join(folder, "Info.plist");
      const info = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
      if (!NAME.test(info)) throw new Error("plugins/with-share-name.js: the share extension looks different");
      fs.writeFileSync(file, info.replace(NAME, (_, start) => start + c.name.replaceAll("&", "&amp;").replaceAll("<", "&lt;")));
      for (const [language, name] of Object.entries(names(c, c.modRequest.projectRoot))) {
        fs.mkdirSync(path.join(folder, `${language}.lproj`), { recursive: true });
        fs.writeFileSync(path.join(folder, `${language}.lproj`, FILE), `CFBundleDisplayName = ${JSON.stringify(name)};\n`);
      }
      return c;
    },
  ]);

/** What Xcode writes when a file is translated: a group with one child for each language. */
const withProject = (config) =>
  withXcodeProject(config, (c) => {
    const project = c.modResults;
    const all = project.hash.project.objects;
    const plain = (s) => String(s ?? "").replace(/^"|"$/g, "");
    const target = Object.values(all.PBXNativeTarget).find((t) => plain(t.name) === TARGET);
    const folder = Object.values(all.PBXGroup).find((g) => plain(g.path) === TARGET);
    const resources = target?.buildPhases.map((p) => all.PBXResourcesBuildPhase[p.value]).find(Boolean);
    if (!folder || !resources) throw new Error("plugins/with-share-name.js: the share extension looks different");
    if (folder.children.some((child) => child.comment === FILE)) return c;

    const add = (section, comment, value) => {
      const id = project.generateUuid();
      all[section] = { ...all[section], [id]: value, [`${id}_comment`]: comment };
      return { value: id, comment };
    };
    const children = Object.keys(names(c, c.modRequest.projectRoot)).map((language) => {
      project.addKnownRegion(language);
      return add("PBXFileReference", language, { isa: "PBXFileReference", lastKnownFileType: "text.plist.strings", name: `"${language}"`, path: `"${language}.lproj/${FILE}"`, sourceTree: '"<group>"' });
    });
    const group = add("PBXVariantGroup", FILE, { isa: "PBXVariantGroup", children, name: FILE, sourceTree: '"<group>"' });
    folder.children.push(group);
    resources.files.push(add("PBXBuildFile", `${FILE} in Resources`, { isa: "PBXBuildFile", fileRef: group.value, fileRef_comment: FILE }));
    return c;
  });

module.exports = (config) => withProject(withFiles(config));
