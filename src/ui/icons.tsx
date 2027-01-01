/**
 * Icons: SF Symbols on iOS (expo-symbols), Material Symbols on Android (spec › Shape and space › Icons).
 * One outline set per level; `filled` is only for the selected tab (iOS `.fill` symbols, Android the
 * filled Material Symbols font). Never emoji.
 *
 * Android draws the glyph from the Material Symbols font directly: the fonts are loaded once before
 * the splash screen hides (`ICON_FONTS`, app/_layout), so icons never pop in after a screen mounts.
 */
import { SymbolView, type SFSymbol } from "expo-symbols";
import { Platform, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { MATERIAL_GLYPHS } from "./material-glyphs.ts";
import { inkOn, useTheme } from "./theme.ts";

export const ICONS = {
  // Navigation
  home: { ios: "house", android: "home" },
  documents: { ios: "folder", android: "folder" },
  scan: { ios: "doc.viewfinder", android: "document_scanner" },
  tools: { ios: "wrench.and.screwdriver", android: "handyman" },
  me: { ios: "person.crop.circle", android: "account_circle" },
  search: { ios: "magnifyingglass", android: "search" },
  chevron: { ios: "chevron.right", android: "chevron_right" },
  chevronBack: { ios: "chevron.left", android: "chevron_left" },
  chevronDown: { ios: "chevron.down", android: "expand_more" },
  back: { ios: "chevron.left", android: "arrow_back" },
  close: { ios: "xmark", android: "close" },
  more: { ios: "ellipsis", android: "more_horiz" },
  moreVert: { ios: "ellipsis.circle", android: "more_vert" },
  plus: { ios: "plus", android: "add" },
  check: { ios: "checkmark", android: "check" },
  checkCircle: { ios: "checkmark.circle.fill", android: "check_circle" },
  left: { ios: "chevron.left", android: "chevron_left" },
  right: { ios: "chevron.right", android: "chevron_right" },
  moveUp: { ios: "arrow.up", android: "arrow_upward" },
  moveDown: { ios: "arrow.down", android: "arrow_downward" },
  moveLeft: { ios: "arrow.left", android: "arrow_back" },
  moveRight: { ios: "arrow.right", android: "arrow_forward" },
  grid: { ios: "square.grid.2x2", android: "grid_view" },
  list: { ios: "list.bullet", android: "view_list" },
  sort: { ios: "arrow.up.arrow.down", android: "swap_vert" },
  swapSides: { ios: "arrow.left.arrow.right", android: "swap_horiz" },
  externalLink: { ios: "arrow.up.right", android: "open_in_new" },

  // Camera
  flashAuto: { ios: "bolt.badge.automatic", android: "flash_auto" },
  flashOn: { ios: "bolt.fill", android: "flash_on" },
  flashOff: { ios: "bolt.slash", android: "flash_off" },
  photos: { ios: "photo.on.rectangle", android: "photo_library" },
  camera: { ios: "camera", android: "photo_camera" },
  retake: { ios: "arrow.counterclockwise", android: "replay" },
  rotate: { ios: "rotate.right", android: "rotate_right" },
  crop: { ios: "crop", android: "crop" },
  detect: { ios: "viewfinder", android: "auto_fix_high" },
  fullFrame: { ios: "arrow.up.left.and.arrow.down.right", android: "image" },
  filter: { ios: "camera.filters", android: "tune" },

  // Status
  warning: { ios: "exclamationmark.triangle", android: "warning" },
  info: { ios: "info.circle", android: "info" },
  error: { ios: "exclamationmark.circle", android: "error" },
  clock: { ios: "clock", android: "schedule" },
  alarm: { ios: "alarm", android: "alarm" },
  alarmOff: { ios: "bell.slash", android: "alarm_off" },
  calendar: { ios: "calendar", android: "calendar_month" },
  sparkle: { ios: "sparkles", android: "auto_awesome" },
  eye: { ios: "eye", android: "visibility" },
  eyeOff: { ios: "eye.slash", android: "visibility_off" },

  // Document actions
  doc: { ios: "doc.text", android: "description" },
  receipt: { ios: "receipt", android: "receipt_long" },
  trash: { ios: "trash", android: "delete" },
  restore: { ios: "arrow.uturn.backward", android: "restore" },
  share: { ios: "square.and.arrow.up", android: "share" },
  download: { ios: "square.and.arrow.down", android: "download" },
  print: { ios: "printer", android: "print" },
  text: { ios: "text.viewfinder", android: "text_fields" },
  edit: { ios: "pencil", android: "edit" },
  rename: { ios: "pencil.line", android: "drive_file_rename_outline" },
  move: { ios: "folder", android: "drive_file_move" },
  folderAdd: { ios: "folder.badge.plus", android: "create_new_folder" },
  tag: { ios: "tag", android: "sell" },
  lock: { ios: "lock", android: "lock" },

  // Me / settings
  language: { ios: "globe", android: "language" },
  appearance: { ios: "circle.lefthalf.filled", android: "contrast" },
  bell: { ios: "bell", android: "notifications" },
  yearBack: { ios: "chevron.left.2", android: "keyboard_double_arrow_left" },
  yearOn: { ios: "chevron.right.2", android: "keyboard_double_arrow_right" },
  privacy: { ios: "hand.raised", android: "privacy_tip" },
  diagnostics: { ios: "waveform.path.ecg", android: "monitor_heart" },
  storage: { ios: "externaldrive", android: "storage" },
  cloud: { ios: "icloud", android: "cloud" },
  device: { ios: "iphone", android: "smartphone" },
  star: { ios: "star", android: "star" },
  family: { ios: "person.2", android: "group" },
  profileCard: { ios: "list.bullet.rectangle", android: "contact_page" },
  layout: { ios: "rectangle.3.group", android: "dashboard_customize" },
  sync: { ios: "arrow.triangle.2.circlepath", android: "sync" },
  export: { ios: "square.and.arrow.up.on.square", android: "ios_share" },

  // Tools and shortcuts
  merge: { ios: "arrow.triangle.merge", android: "merge" },
  split: { ios: "scissors", android: "content_cut" },
  compress: { ios: "arrow.down.right.and.arrow.up.left", android: "compress" },
  word: { ios: "doc.richtext", android: "article" },
  table: { ios: "tablecells", android: "table_chart" },
  slides: { ios: "rectangle.on.rectangle.angled", android: "slideshow" },
  imagesToPdf: { ios: "photo.stack", android: "picture_as_pdf" },
  encrypt: { ios: "lock.doc", android: "enhanced_encryption" },
  watermark: { ios: "drop", android: "water_drop" },
  sign: { ios: "signature", android: "draw" },
  form: { ios: "square.and.pencil", android: "edit_note" },
  redact: { ios: "eye.slash", android: "visibility_off" },
  tableView: { ios: "tablecells", android: "table_view" },
  handwriting: { ios: "pencil.line", android: "gesture" },
  translate: { ios: "character.bubble", android: "translate" },
  translateDoc: { ios: "globe", android: "g_translate" },
  eraser: { ios: "eraser", android: "ink_eraser" },
  mistakeBook: { ios: "book.closed", android: "menu_book" },
  book: { ios: "book", android: "auto_stories" },
  handouts: { ios: "doc.on.clipboard", android: "article" },
  idCard: { ios: "person.text.rectangle", android: "badge" },
  idPhoto: { ios: "person.crop.square", android: "portrait" },
  passport: { ios: "airplane", android: "flight" },
  customs: { ios: "suitcase", android: "luggage" },
  packet: { ios: "tray.full", android: "inventory_2" },
  inbox: { ios: "tray.and.arrow.down", android: "move_to_inbox" },
  link: { ios: "link", android: "link" },
  bill: { ios: "doc.plaintext", android: "request_quote" },
  card: { ios: "creditcard", android: "credit_card" },

  // Capture modes and document types
  businessCard: { ios: "person.crop.rectangle", android: "contact_mail" },
  whiteboard: { ios: "rectangle.and.pencil.and.ellipsis", android: "co_present" },
  warranty: { ios: "checkmark.shield", android: "verified_user" },
  insurance: { ios: "cross.case", android: "health_and_safety" },
  tax: { ios: "percent", android: "percent" },
  certificate: { ios: "rosette", android: "workspace_premium" },
  medical: { ios: "heart.text.square", android: "medical_information" },
  photo: { ios: "photo", android: "image" },
  palette: { ios: "paintpalette", android: "palette" },
  exam: { ios: "list.bullet.clipboard", android: "quiz" },
  car: { ios: "car", android: "directions_car" },
  bank: { ios: "building.columns", android: "account_balance" },
  money: { ios: "banknote", android: "payments" },
  key: { ios: "key", android: "key" },
  shield: { ios: "shield", android: "shield" },
  note: { ios: "note.text", android: "sticky_note_2" },
  folder: { ios: "folder", android: "folder" },
  folderOpen: { ios: "folder", android: "folder_open" },
  smartFolder: { ios: "folder.badge.gearshape", android: "folder_special" },
  history: { ios: "clock.arrow.circlepath", android: "history" },
  fields: { ios: "list.bullet.rectangle", android: "fact_check" },
  pages: { ios: "doc.on.doc", android: "file_copy" },
  size: { ios: "internaldrive", android: "sd_storage" },
  path: { ios: "folder", android: "folder_open" },
  heart: { ios: "heart", android: "favorite" },
  code: { ios: "chevron.left.forwardslash.chevron.right", android: "code" },
  help: { ios: "questionmark.circle", android: "help" },
  reset: { ios: "arrow.counterclockwise", android: "restart_alt" },
  timer: { ios: "timer", android: "timer" },
  hourglass: { ios: "hourglass", android: "hourglass_empty" },
  wand: { ios: "wand.and.stars", android: "auto_fix_high" },
  contrast: { ios: "circle.righthalf.filled", android: "contrast" },
  bolt: { ios: "bolt", android: "bolt" },
  tile: { ios: "rectangle.grid.1x2", android: "top_panel_open" },
  widget: { ios: "rectangle.3.group", android: "widgets" },
  user: { ios: "person", android: "person" },
  settings: { ios: "gearshape", android: "settings" },

  // Page editor, viewer and camera (v2)
  qr: { ios: "qrcode.viewfinder", android: "qr_code_scanner" },
  undo: { ios: "arrow.uturn.backward", android: "undo" },
  redo: { ios: "arrow.uturn.forward", android: "redo" },
  pen: { ios: "pencil.tip", android: "stylus" },
  marker: { ios: "highlighter", android: "ink_highlighter" },
  brush: { ios: "paintbrush.pointed", android: "brush" },
  boxSelect: { ios: "rectangle.dashed", android: "select" },
  shapes: { ios: "square.on.circle", android: "shapes" },
  shapeRect: { ios: "rectangle", android: "rectangle" },
  shapeOval: { ios: "circle", android: "circle" },
  shapeLine: { ios: "line.diagonal", android: "pen_size_2" },
  arrow: { ios: "arrow.up.right", android: "north_east" },
  mosaic: { ios: "squareshape.split.3x3", android: "blur_on" },
  underline: { ios: "underline", android: "format_underlined" },
  strike: { ios: "strikethrough", android: "format_strikethrough" },
  numbers: { ios: "number", android: "tag" },
  bold: { ios: "bold", android: "format_bold" },
  italic: { ios: "italic", android: "format_italic" },
  alignLeft: { ios: "text.alignleft", android: "format_align_left" },
  alignCenter: { ios: "text.aligncenter", android: "format_align_center" },
  alignRight: { ios: "text.alignright", android: "format_align_right" },
  vertical: { ios: "text.justify.trailing", android: "text_rotate_vertical" },
  textSize: { ios: "textformat.size", android: "format_size" },
  font: { ios: "textformat", android: "match_case" },
  editText: { ios: "character.cursor.ibeam", android: "insert_text" },
  opacity: { ios: "circle.lefthalf.filled", android: "opacity" },
  duplicate: { ios: "plus.square.on.square", android: "control_point_duplicate" },
  layers: { ios: "square.3.layers.3d", android: "layers" },
  compare: { ios: "square.split.2x1", android: "compare" },
  hd: { ios: "4k.tv", android: "hd" },
  gridLines: { ios: "grid", android: "grid_on" },
  level: { ios: "level", android: "straighten" },
  autoShot: { ios: "camera.metering.center.weighted", android: "motion_photos_auto" },
  singlePage: { ios: "doc", android: "draft" },
  multiPage: { ios: "doc.on.doc", android: "auto_awesome_motion" },
  importFile: { ios: "doc.badge.arrow.up", android: "upload_file" },
  importImage: { ios: "photo.badge.arrow.down", android: "add_photo_alternate" },
  addPage: { ios: "doc.badge.plus", android: "note_add" },
  computer: { ios: "desktopcomputer", android: "computer" },
  copy: { ios: "doc.on.doc", android: "content_copy" },
  paste: { ios: "doc.on.clipboard", android: "content_paste" },
  speak: { ios: "speaker.wave.2", android: "volume_up" },
  voice: { ios: "waveform", android: "record_voice_over" },
  stop: { ios: "stop.fill", android: "stop" },
  drag: { ios: "line.3.horizontal", android: "drag_handle" },
  selectAll: { ios: "checklist", android: "select_all" },
  rotateLeft: { ios: "rotate.left", android: "rotate_left" },
  minus: { ios: "minus", android: "remove" },
  apps: { ios: "square.grid.3x3.fill", android: "apps" },
  idea: { ios: "lightbulb", android: "lightbulb" },
  send: { ios: "paperplane", android: "send" },
  location: { ios: "location", android: "location_on" },
  weather: { ios: "sun.max", android: "partly_cloudy_day" },
  flipCamera: { ios: "arrow.triangle.2.circlepath.camera", android: "cameraswitch" },
  stamp: { ios: "seal", android: "approval" },
  pageTitle: { ios: "character.textbox", android: "title" },
  crossMark: { ios: "xmark", android: "close_small" },
  dot: { ios: "circle.fill", android: "fiber_manual_record" },
  exposure: { ios: "plusminus.circle", android: "exposure" },
  sharpness: { ios: "triangle", android: "deblur" },
  saturation: { ios: "drop.halffull", android: "invert_colors" },
  collage: { ios: "rectangle.3.group", android: "dashboard" },
  longImage: { ios: "arrow.up.and.down.square", android: "expand" },
  quote: { ios: "quote.opening", android: "format_quote" },
  refresh: { ios: "arrow.clockwise", android: "refresh" },
  formula: { ios: "function", android: "function" },
  calculator: { ios: "plus.forwardslash.minus", android: "calculate" },
  school: { ios: "graduationcap", android: "school" },
  target: { ios: "scope", android: "my_location" },
  company: { ios: "building.2", android: "apartment" },
  phone: { ios: "phone", android: "call" },
  mail: { ios: "envelope", android: "mail" },
  wifi: { ios: "wifi", android: "wifi" },
  pause: { ios: "pause.fill", android: "pause" },
  play: { ios: "play.fill", android: "play_arrow" },
  // Codes
  qrCode: { ios: "qrcode", android: "qr_code_2" },
  barcode: { ios: "barcode", android: "barcode" },
  torch: { ios: "flashlight.on.fill", android: "flashlight_on" },
  personAdd: { ios: "person.badge.plus", android: "person_add" },
  sms: { ios: "message", android: "sms" },
  shapeSquare: { ios: "square", android: "square" },
} as const satisfies Record<string, { ios: SFSymbol; android: keyof typeof MATERIAL_GLYPHS }>;

export type IconName = keyof typeof ICONS;

/** SF Symbols used for the selected tab on iOS. */
const IOS_FILLED: Partial<Record<IconName, SFSymbol>> = {
  home: "house.fill",
  documents: "folder.fill",
  tools: "wrench.and.screwdriver.fill",
  me: "person.crop.circle.fill",
};

/**
 * Android icon fonts, loaded by the root layout before the splash screen hides. Required behind a
 * `Platform.OS` check (inlined and folded away in release bundles) so iOS, which draws SF Symbols,
 * doesn't ship the font files.
 */
export const ICON_FONTS: Record<string, number> =
  Platform.OS === "android"
    ? {
        MaterialSymbols_400Regular: (require("@expo-google-fonts/material-symbols/400Regular") as { MaterialSymbols_400Regular: number }).MaterialSymbols_400Regular,
        MaterialSymbols_400Regular_Filled: (require("@expo-google-fonts/material-symbols/400Regular_Filled") as { MaterialSymbols_400Regular_Filled: number }).MaterialSymbols_400Regular_Filled,
      }
    : {};

export function Icon({ name, size = 24, color: asked, filled, style }: { name: IconName; size?: number; color: string; filled?: boolean; style?: StyleProp<ViewStyle> }) {
  const color = inkOn(useTheme(), asked);
  const sym = ICONS[name];
  if (Platform.OS === "android") {
    return (
      <View style={[{ width: size, height: size, alignItems: "center", justifyContent: "center" }, style]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Text
          allowFontScaling={false}
          style={{
            fontFamily: filled ? "MaterialSymbols_400Regular_Filled" : "MaterialSymbols_400Regular",
            fontSize: size,
            lineHeight: size,
            color,
            includeFontPadding: false,
            textAlignVertical: "center",
          }}
        >
          {String.fromCodePoint(MATERIAL_GLYPHS[sym.android])}
        </Text>
      </View>
    );
  }
  const ios = filled ? (IOS_FILLED[name] ?? sym.ios) : sym.ios;
  return (
    <SymbolView
      name={{ ios, android: sym.android }}
      size={size}
      tintColor={color}
      style={style}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}
