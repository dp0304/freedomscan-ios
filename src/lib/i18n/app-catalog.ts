/**
 * The mobile app's own screen strings (`m.*`). Complete in en, zh-Hant and zh-Hans; the other
 * UI locales fall back to English for these keys. Columns: [en, zh-Hant, zh-Hans].
 * Shared domain terms (document types, folders, modes, …) come from @freedomscan/i18n.
 */
import { AI_CATALOG } from "./ai-catalog.ts";
import { CAPTURE_CATALOG } from "./capture-catalog.ts";
import { CODE_CATALOG } from "./code-catalog.ts";
import { CONVERT_CATALOG } from "./convert-catalog.ts";
import { DIFFER_CATALOG } from "./differ-catalog.ts";
import { EDIT_CATALOG } from "./edit-catalog.ts";
import { DOCS_CATALOG } from "./docs-catalog.ts";
import { FINANCE_CATALOG } from "./finance-catalog.ts";
import { FORMS_CATALOG } from "./forms-catalog.ts";
import { GOOGLE_CATALOG } from "./google-catalog.ts";
import { ONBOARDING_CATALOG } from "./onboarding-catalog.ts";
import { PICTURE_CATALOG } from "./picture-catalog.ts";
import { READ_CATALOG } from "./read-catalog.ts";
import { RULES_CATALOG } from "./rules-catalog.ts";
import { SERVER_CATALOG } from "./server-catalog.ts";
import type { Row } from "./format.ts";
import { TAMPER_CATALOG } from "./tamper-catalog.ts";
import { TOOLS_CATALOG } from "./tools-catalog.ts";
import { UI_CATALOG } from "./ui-catalog.ts";

export const APP_CATALOG = {
  ...TOOLS_CATALOG,
  ...UI_CATALOG,
  ...DOCS_CATALOG,
  ...CAPTURE_CATALOG,
  ...EDIT_CATALOG,
  ...FINANCE_CATALOG,
  ...FORMS_CATALOG,
  ...GOOGLE_CATALOG,
  ...ONBOARDING_CATALOG,
  ...AI_CATALOG,
  ...CODE_CATALOG,
  ...CONVERT_CATALOG,
  ...DIFFER_CATALOG,
  ...PICTURE_CATALOG,
  ...READ_CATALOG,
  ...RULES_CATALOG,
  ...SERVER_CATALOG,
  ...TAMPER_CATALOG,
  // Common ------------------------------------------------------------------------------
  "m.common.openSettings": ["Open Settings", "打開設定", "打开设置"],
  "m.common.working": ["Working…", "處理中…", "处理中…"],
  "m.common.system": ["System", "跟隨系統", "跟随系统"],
  "m.common.continue": ["Continue", "繼續", "继续"],
  "m.common.unavailable": [
    "This isn’t available in this version yet.",
    "這個版本還不能用。",
    "这个版本还不能用。",
  ],
  "m.common.pathSeparator": [" › ", " › ", " › "],

  // Onboarding ---------------------------------------------------------------------------
  "m.ob.camera.allow": ["Allow camera", "允許使用相機", "允许使用相机"],
  "m.ob.camera.denied": [
    "Camera access is off. You can turn it on in Settings, or skip and import from Photos later.",
    "相機權限是關閉的。可以到設定開啟，或先跳過，之後從相簿匯入。",
    "相机权限是关闭的。可以到设置开启，或先跳过，之后从相册导入。",
  ],
  "m.ob.firstScan.go": ["Scan now", "開始掃描", "开始扫描"],

  // Tabs / scan button -------------------------------------------------------------------
  "m.scan.longPressHint": ["Long-press to choose a mode", "長按可以選模式", "长按可以选模式"],
  "m.scan.chooseMode": ["Choose a mode", "選擇模式", "选择模式"],

  // Home ---------------------------------------------------------------------------------
  "m.home.basicMode": [
    "Basic mode: the app works on this phone only and stays offline.",
    "基本模式：只在這支手機上使用，不連網。",
    "基本模式：只在这部手机上使用，不联网。",
  ],
  // Wherever something would need the network in basic mode: in one line, or as a title with the way out under it.
  "m.basic": [
    "Basic mode stays offline. To use this, agree to the privacy policy in Me › Privacy and lock.",
    "基本模式不連網。要使用這項功能，請到「我 › 隱私與鎖定」同意隱私政策。",
    "基本模式不联网。要使用这项功能，请到“我 › 隐私与锁定”同意隐私政策。",
  ],
  "m.basic.title": ["Basic mode stays offline", "基本模式不連網", "基本模式不联网"],
  "m.basic.d": ["To use this, agree to the privacy policy first.", "要使用這項功能，請先同意隱私政策。", "要使用这项功能，请先同意隐私政策。"],
  "m.basic.go": ["Read the privacy policy", "閱讀隱私政策", "阅读隐私政策"],
  "m.basic.agree": ["You can withdraw this at any time in Privacy and lock.", "同意後隨時可以在「隱私與鎖定」撤回。", "同意后随时可以在“隐私与锁定”撤回。"],
  "m.home.expiringRow": ["{date} · {relative}", "{date} · {relative}", "{date} · {relative}"],
  "m.home.empty.title": ["No documents yet", "還沒有文件", "还没有文档"],
  "m.home.empty.body": [
    "Scan your first piece of paper, or bring in photos you already took.",
    "掃第一張紙試試看，或匯入已經拍好的照片。",
    "扫第一张纸试试看，或导入已经拍好的照片。",
  ],

  // Documents ----------------------------------------------------------------------------
  "m.docs.folders": ["Folders", "資料夾", "文件夹"],
  "m.docs.newFolder": ["New folder", "新資料夾", "新建文件夹"],
  "m.docs.folderName": ["Folder name", "資料夾名稱", "文件夹名称"],
  "m.docs.folderExists": ["A folder with this name already exists.", "已經有同名的資料夾。", "已经有同名的文件夹。"],
  "m.docs.folderCreated": ["Folder “{name}” created", "已建立資料夾「{name}」", "已新建文件夹“{name}”"],
  "m.docs.sortBy": ["Sort by", "排序方式", "排序方式"],
  "m.docs.sort.documentDate": ["Document date", "文件日期", "文档日期"],
  "m.docs.sort.added": ["Date added", "加入日期", "添加日期"],
  "m.docs.sort.name": ["Name", "名稱", "名称"],
  "m.docs.view.list": ["List", "清單", "列表"],
  "m.docs.view.grid": ["Grid", "格狀", "网格"],
  "m.docs.filter.toSort": ["To sort", "待整理", "待整理"],
  "m.docs.filter.pendingPdf": ["Not yet PDF", "尚未轉 PDF", "尚未转 PDF"],
  "m.docs.smart.expiring": ["Expiring in 90 days", "90 天內到期", "90 天内到期"],
  "m.docs.smart.receiptsThisYear": ["Receipts this year", "今年的收據", "今年的收据"],
  "m.docs.smart.sensitive": ["Sensitive documents", "敏感文件", "敏感文档"],
  "m.docs.smart.recent": ["Added in the last 7 days", "最近 7 天加入", "最近 7 天添加"],
  "m.docs.folderEmpty": ["This folder is empty.", "這個資料夾是空的。", "这个文件夹是空的。"],

  // Search -------------------------------------------------------------------------------
  "m.search.results": ["{count, plural, one {# result} other {# results}}", "{count} 筆結果", "{count} 条结果"],

  // Trash --------------------------------------------------------------------------------
  "m.trash.emptyTitle": ["Trash is empty", "回收桶是空的", "回收站是空的"],
  "m.trash.emptyBody": ["Deleted documents stay here for {days} days.", "刪除的文件會在這裡保留 {days} 天。", "删除的文档会在这里保留 {days} 天。"],
  "m.trash.daysLeft": ["{count, plural, one {# day left} other {# days left}}", "還剩 {count} 天", "还剩 {count} 天"],
  "m.trash.deleteForever": ["Delete forever", "永久刪除", "永久删除"],
  "m.trash.deleteForever.confirm": [
    "Delete “{title}” forever? This can’t be undone.",
    "要永久刪除「{title}」嗎？刪除後無法復原。",
    "要永久删除“{title}”吗？删除后无法恢复。",
  ],

  // Camera -------------------------------------------------------------------------------
  "m.camera.close": ["Close camera", "關閉相機", "关闭相机"],
  "m.camera.shutter": ["Take photo", "拍照", "拍照"],
  "m.camera.thumbnail": ["Page {n}", "第 {n} 頁", "第 {n} 页"],
  "m.camera.processing": ["Processing…", "處理中…", "处理中…"],
  "m.camera.hint.idPhoto": [
    "Fit your head and shoulders inside the outline",
    "把頭和肩膀對準輪廓",
    "把头和肩膀对准轮廓",
  ],
  "m.camera.permission.title": ["Allow the camera to scan", "允許使用相機來掃描", "允许使用相机来扫描"],
  "m.camera.permission.denied": [
    "Camera access is off. Turn it on in Settings, or import from Photos.",
    "相機權限是關閉的。請到設定開啟，或從相簿匯入。",
    "相机权限是关闭的。请到设置开启，或从相册导入。",
  ],
  "m.camera.retaking": ["Retaking page {n}", "重拍第 {n} 頁", "重拍第 {n} 页"],

  // Crop ---------------------------------------------------------------------------------
  "m.crop.title": ["Adjust corners", "調整四角", "调整四角"],
  "m.crop.hint": ["Drag the corners to the edges of the page", "拖曳四個角對齊紙張邊緣", "拖动四个角对齐纸张边缘"],
  "m.crop.rotate": ["Rotate", "旋轉", "旋转"],
  "m.crop.corner.tl": ["Top-left corner", "左上角", "左上角"],
  "m.crop.corner.tr": ["Top-right corner", "右上角", "右上角"],
  "m.crop.corner.br": ["Bottom-right corner", "右下角", "右下角"],
  "m.crop.corner.bl": ["Bottom-left corner", "左下角", "左下角"],

  // Review -------------------------------------------------------------------------------
  "m.filter.auto": ["Auto", "自動", "自动"],
  "m.filter.original": ["Original", "原圖", "原图"],
  "m.filter.clear": ["Smart HD", "智慧高清", "智能高清"],
  "m.filter.brighten": ["Brighten", "增亮", "增亮"],
  "m.filter.sharpen_strong": ["Sharpen", "增強銳化", "增强锐化"],
  "m.filter.color": ["Vivid colour", "鮮明彩色", "鲜明彩色"],
  "m.filter.no_shadow": ["No shadows", "去陰影", "去阴影"],
  "m.filter.no_watermark": ["No watermark", "去浮水印", "去水印"],
  "m.filter.no_handwriting": ["No pen marks", "去除手寫", "去除手写"],
  "m.filter.bw": ["Black & white", "黑白", "黑白"],
  "m.filter.bw_stamp": ["B&W + seals", "黑白留印章", "黑白留印章"],
  "m.filter.eco": ["Ink saver", "省墨", "省墨"],
  "m.filter.grayscale": ["Grayscale", "灰階", "灰度"],
  "m.filter.photocopy": ["Photocopy", "影印效果", "复印效果"],
  "m.filter.whiteboard": ["Whiteboard", "白板", "白板"],
  "m.filter.invert": ["Invert", "反色", "反色"],
  "m.filter.enhance": ["Enhance", "增強", "增强"],
  "m.filter.lighten": ["Soft", "柔和", "柔和"],
  "m.review.savedSeparately": ["Saved as {count} documents.", "已存成 {count} 份文件。", "已存成 {count} 份文档。"],
  "m.review.adjust": ["Adjust", "調整", "调整"],
  "m.review.brightness": ["Brightness", "亮度", "亮度"],
  "m.review.contrast": ["Contrast", "對比", "对比度"],
  "m.review.sharpness": ["Sharpness", "清晰度", "清晰度"],
  "m.review.reset": ["Reset", "重設", "重置"],
  "m.review.rendering": [
    "Making full-resolution pages {done}/{total}…",
    "正在產生高畫質頁面 {done}/{total}…",
    "正在生成高清页面 {done}/{total}…",
  ],
  "m.review.renderingCopies": ["Laying out the true-size copy…", "正在排版原大影印…", "正在排版原大复印…"],
  "m.review.writingPdf": ["Saving the PDF…", "正在存成 PDF…", "正在保存 PDF…"],
  "m.fix.fingers": ["Fingers removed", "去手指", "去手指"],
  "m.fix.corners": ["Corners filled", "補齊圓角", "补齐圆角"],
  "m.fix.edges": ["Dark edges removed", "去黑邊", "去黑边"],
  "m.fix.flat": ["Bent paper flattened", "拉平彎曲", "拉平弯曲"],
  "m.fix.shadows": ["Shadows removed", "去陰影", "去阴影"],
  "m.fix.lighting": ["Brightened", "補光", "补光"],
  "m.fix.color_cast": ["Colour cast removed", "去色偏", "去色偏"],
  "m.fix.show_through": ["Show-through removed", "去透字", "去透字"],
  "m.fix.moire": ["Moiré removed", "去摩爾紋", "去摩尔纹"],
  "m.fix.grain": ["Grain removed", "去雜訊", "去噪点"],
  "m.fix.sharpen": ["Sharpened", "銳化", "锐化"],
  "m.fix.specks": ["Specks removed", "去污點", "去污点"],
  "m.exam.keep": ["Keep handwriting", "不去除", "不去除"],
  "m.exam.all": ["Remove all", "全部去除", "全部去除"],
  "m.exam.answers": ["Remove answers, keep red marking", "只去作答，保留紅筆批改", "只去作答，保留红笔批改"],
  "m.exam.allDesc": [
    "Removes coloured pens, pencil, highlighter and red-pen marking.",
    "去除彩色筆、鉛筆、螢光筆和紅筆批改。",
    "去除彩色笔、铅笔、荧光笔和红笔批改。",
  ],
  "m.exam.allInks": [
    "Removes pen in any colour, pencil, highlighter and red-pen marking.",
    "去除各色筆跡（黑筆也算）、鉛筆、螢光筆和紅筆批改。",
    "去除各色笔迹（包括黑笔）、铅笔、荧光笔和红笔批改。",
  ],
  "m.exam.blackInk": ["Also remove black ink (experimental)", "也去除黑色筆跡（實驗）", "也去除黑色笔迹（实验）"],
  "m.exam.blackInkDesc": [
    "Black pen looks like print, so some print may go too — check the result.",
    "黑筆和印刷字很像，可能連印刷字一起去掉，請檢查結果。",
    "黑笔和印刷字很像，可能连印刷字一起去掉，请检查结果。",
  ],
  "m.exam.answersDesc": [
    "Keeps the teacher’s marking, for redoing the paper.",
    "保留老師的批改，方便重寫一次。",
    "保留老师的批改，方便重做一遍。",
  ],
  "m.exam.versions": [
    "Both versions are kept: the paper as taken and the blank paper.",
    "存檔時保留原卷和空白卷兩個版本。",
    "保存时保留原卷和空白卷两个版本。",
  ],
  "m.exam.brush": ["Touch up", "補擦", "补擦"],
  "m.exam.brushHint": [
    "Paint over marks to erase them, or switch to Restore to bring back printed text.",
    "塗抹要擦掉的筆跡；切到「還原」可以找回被擦掉的印刷字。",
    "涂抹要擦掉的笔迹；切到“还原”可以找回被擦掉的印刷字。",
  ],
  "m.exam.erase": ["Erase", "擦除", "擦除"],
  "m.exam.restore": ["Restore", "還原", "还原"],
  "m.exam.clearStrokes": ["Clear touch-ups", "清除補擦", "清除补擦"],
  "m.book.left": ["Left page", "左頁", "左页"],
  "m.book.right": ["Right page", "右頁", "右页"],
  "m.customs.mrz": ["Passport MRZ read", "已讀到護照機讀碼", "已读到护照机读码"],
  "m.customs.mrzCard": ["ID MRZ read", "已讀到證件機讀碼", "已读到证件机读码"],
  "m.customs.turned": ["Turned upright", "已轉正", "已转正"],
  "m.customs.cropped": ["Data page cropped", "已裁出資料頁", "已裁出资料页"],
  "m.customs.carbon": ["Carbon copy darkened", "複寫聯已加深", "复写联已加深"],
  "m.customs.noMrz": ["No MRZ found: the whole page is kept", "沒有找到機讀碼，保留整頁", "没有找到机读码，保留整页"],
  "m.customs.kind": ["This page is", "這頁是", "这页是"],
  "m.customs.kind.auto": ["Auto", "自動判斷", "自动判断"],
  "m.customs.kind.mrz": ["Passport / ID", "護照／證件", "护照／证件"],
  "m.customs.kind.carbon": ["Carbon copy", "複寫聯", "复写联"],
  "m.customs.kind.document": ["Other paper", "其他文件", "其他文件"],
  "m.copies.watermarkPlaceholder": ["e.g. For visa application only", "例如：僅供辦理簽證使用", "例如：仅供办理签证使用"],
  "m.copies.wm.visa": ["For visa application only", "僅供辦理簽證使用", "仅供办理签证使用"],
  "m.copies.wm.bank": ["For opening a bank account only", "僅供銀行開戶使用", "仅供银行开户使用"],
  "m.copies.wm.rental": ["For rental application only", "僅供租屋申請使用", "仅供租房申请使用"],
  "m.copies.wm.job": ["For employment only", "僅供入職使用", "仅供入职使用"],
  "m.copies.wm.school": ["For enrollment only", "僅供報名使用", "仅供报名使用"],
  "m.copies.wm.none": ["None", "不加", "不加"],
  "m.copies.warn.upscaled": [
    "Low resolution: this copy may print soft. Take the photo closer.",
    "解析度偏低，列印可能不夠清楚，請靠近一點拍。",
    "分辨率偏低，打印可能不够清楚，请靠近一点拍。",
  ],
  "m.copies.warn.aspect": [
    "The crop doesn’t match the document’s shape. Check the corners.",
    "裁切形狀和證件不符，請檢查四個角。",
    "裁切形状和证件不符，请检查四个角。",
  ],
  "m.copies.warn.tooLarge": ["Larger than the paper: scaled down to fit.", "比紙張大，已縮小放入。", "比纸张大，已缩小放入。"],
  "m.copies.warn.unverified": [
    "{name}: a typical size, not an official standard. Measure the original if the size matters.",
    "{name}：常見尺寸，不是官方標準；尺寸重要時請量一下原件。",
    "{name}：常见尺寸，不是官方标准；尺寸重要时请量一下原件。",
  ],
  "m.copies.warn.other": ["Check this copy.", "請檢查這份影本。", "请检查这份复印件。"],
  "m.review.chooseType": ["Choose a type", "選擇類型", "选择类型"],
  "m.review.photosFailed": ["Couldn’t save a copy to Photos.", "沒能存到相簿。", "没能存到相册。"],

  // Document page ------------------------------------------------------------------------
  "m.doc.addTag": ["Add tag", "加標籤", "加标签"],

  // Tools --------------------------------------------------------------------------------
  "m.tools.noDocs": ["No documents yet.", "還沒有文件。", "还没有文档。"],

  // Bench (hidden: freedomscan://dev/bench) ---------------------------------------------------

  // Me -----------------------------------------------------------------------------------

  // Storage settings ---------------------------------------------------------------------
  "m.storage.thisPhone": ["This phone", "這支手機", "这部手机"],
  "m.storage.deviceLocationIos": [
    "In the Files app: On My iPhone › {app} › {root}",
    "在「檔案」App：我的 iPhone › {app} › {root}",
    "在“文件”App：我的 iPhone › {app} › {root}",
  ],
  "m.sync.title": ["Sync", "同步", "同步"],
  "m.sync.now": ["Sync now", "立即同步", "立即同步"],
  "m.sync.never": ["Not synced yet", "尚未同步", "尚未同步"],
  "m.sync.conflicts": [
    "{count, plural, one {# document has two versions} other {# documents have two versions}}",
    "有 {count} 份文件有兩個版本",
    "有 {count} 份文档有两个版本",
  ],
  "m.library.closed.title": ["Your documents can’t be shown right now", "暫時無法顯示你的文件", "暂时无法显示你的文档"],
  "m.library.closed": [
    "They are still on this phone. The storage may be full: make some room, then try again.",
    "文件都還在這支手機上。可能是儲存空間滿了，請清出一些空間再試一次。",
    "文档都还在这部手机上。可能是存储空间满了，请清理出一些空间再试一次。",
  ],
  "m.library.mending": ["Putting your documents in order…", "正在整理你的文件…", "正在整理你的文档…"],
  "m.library.mendingOf": ["{done} of {total}", "{done}／{total}", "{done}/{total}"],
  "m.sync.connectTitle": ["Connect {name}", "連接 {name}", "连接 {name}"],
  "m.sync.connect": ["Check and connect", "檢查並連接", "检查并连接"],
  "m.sync.connected": ["Connected. Syncing your documents…", "已連接，正在同步文件…", "已连接，正在同步文档…"],
  "m.sync.again.password": ["Enter the password again", "重新輸入密碼", "重新输入密码"],
  "m.sync.again.key": ["Enter the keys again", "重新輸入金鑰", "重新输入密钥"],
  "m.sync.again.address": ["Check the address", "檢查位址", "检查地址"],
  "m.sync.again.note": [
    "Change what is no longer right. Syncing goes on where it stopped, and nothing is sent twice.",
    "把不對的地方改好，就會從上次停下的地方繼續同步，不會重傳。",
    "把不对的地方改好，就会从上次停下的地方继续同步，不会重传。",
  ],
  "m.sync.again.done": ["Connected again. Syncing goes on.", "已重新連接，繼續同步。", "已重新连接，继续同步。"],
  "m.sync.otherPlace": ["This is another place", "這是另一個位置", "这是另一个位置"],
  "m.sync.plain": ["This address is not encrypted. Use it only in your own network.", "這個位址沒有加密，只適合在自己家的網路使用。", "这个地址没有加密，只适合在自己家的网络使用。"],
  "m.sync.needed": ["Fill this in", "請填寫這一欄", "请填写这一项"],
  "m.sync.reveal": ["Show or hide the password", "顯示或隱藏密碼", "显示或隐藏密码"],
  "m.sync.folderNote": [
    "Documents go to the “{root}” folder there, as ordinary PDFs you can open anywhere.",
    "文件會放在那裡的「{root}」資料夾，都是隨處可開的一般 PDF。",
    "文档会放在那里的“{root}”文件夹，都是随处可开的普通 PDF。",
  ],
  "m.sync.keychainNote": [
    "The password is kept in this phone’s secure storage and only sent to the server you entered.",
    "密碼加密存在這支手機，只會傳給你輸入的伺服器。",
    "密码加密保存在这部手机，只会发给你填写的服务器。",
  ],
  "m.sync.jianguoyunHint": [
    "Use an app password: 堅果雲 › Account › Security › Third-party apps.",
    "請用應用密碼：堅果雲 › 帳戶資訊 › 安全選項 › 第三方應用管理。",
    "请用应用密码：坚果云 › 账户信息 › 安全选项 › 第三方应用管理。",
  ],
  "m.sync.disconnect": ["Stop syncing", "停止同步", "停止同步"],
  "m.sync.disconnectConfirm": [
    "Documents stay on this phone and in {name}. Nothing is deleted.",
    "這支手機和「{name}」上的文件都會留著，不會刪除任何東西。",
    "这部手机和“{name}”上的文档都会留着，不会删除任何东西。",
  ],
  "m.sync.field.url": ["WebDAV address", "WebDAV 位址", "WebDAV 地址"],
  "m.sync.field.username": ["User name", "使用者名稱", "用户名"],
  "m.sync.field.password": ["Password", "密碼", "密码"],
  "m.sync.field.appPassword": ["App password", "應用密碼", "应用密码"],
  "m.sync.field.endpoint": ["Endpoint (leave empty for AWS)", "端點（AWS 可留空）", "端点（AWS 可留空）"],
  "m.sync.field.region": ["Region", "區域", "区域"],
  "m.sync.field.bucket": ["Bucket", "儲存桶", "存储桶"],
  "m.sync.field.accessKeyId": ["Access key ID", "存取金鑰 ID", "访问密钥 ID"],
  "m.sync.field.secretAccessKey": ["Secret access key", "秘密存取金鑰", "私有访问密钥"],
  "m.sync.conflict.title": ["Two versions", "兩個版本", "两个版本"],
  "m.sync.conflict.body": [
    "This document changed here and somewhere else before they could sync. Both versions are kept until you choose.",
    "這份文件在同步前，分別在這裡和別處被修改了。在你選擇之前，兩個版本都會保留。",
    "这份文档在同步前，分别在这里和别处被修改了。在你选择之前，两个版本都会保留。",
  ],
  "m.sync.conflict.thisDevice": ["On this phone", "這支手機上的", "这部手机上的"],
  "m.sync.conflict.other": ["From {name}", "來自「{name}」", "来自“{name}”"],
  "m.sync.conflict.keepBoth": ["Keep both", "兩個都保留", "两个都保留"],
  "m.sync.conflict.keepThis": ["Keep only this phone’s version", "只保留這支手機的版本", "只保留这部手机的版本"],
  "m.sync.conflict.keepOther": ["Keep only the other version", "只保留另一個版本", "只保留另一个版本"],
  "m.sync.conflict.trashNote": [
    "The version you don’t keep goes to Trash for 30 days.",
    "沒保留的版本會在回收桶保留 30 天。",
    "没保留的版本会在回收站保留 30 天。",
  ],
  "m.sync.conflict.none": ["Nothing to resolve.", "沒有需要處理的版本。", "没有需要处理的版本。"],
  "m.storage.exporting": ["Preparing the export…", "正在準備匯出…", "正在准备导出…"],

  // Settings -----------------------------------------------------------------------------
  "m.settings.language": ["Language", "語言", "语言"],
  "m.settings.theme": ["Appearance", "外觀", "外观"],
  "m.settings.theme.light": ["Light", "淺色", "浅色"],
  "m.settings.theme.dark": ["Dark", "深色", "深色"],
  "m.settings.afterCapture": ["After scanning", "拍完之後", "拍完之后"],
  "m.settings.afterCapture.review": ["Open review", "進入審閱", "进入审阅"],
  "m.settings.afterCapture.save": [
    "Save directly (unsure items go to To sort)",
    "直接存（沒把握的放進待整理）",
    "直接存（没把握的放进待整理）",
  ],
  "m.settings.appLock": ["App lock", "App 鎖", "应用锁"],
  "m.settings.appLock.desc": [
    "Asks for your face, fingerprint or screen lock. Reminders then don't say which document they are about.",
    "打開時要臉部、指紋或螢幕密碼；提醒通知也不會寫出是哪份文件",
    "打开时要人脸、指纹或锁屏密码；提醒通知也不会写出是哪份文档",
  ],
  "m.settings.appLock.unavailable": [
    "Set up a screen lock on this phone first.",
    "請先在這支手機設定螢幕鎖。",
    "请先在本机设置锁屏密码。",
  ],
  "m.settings.appLock.after": ["Lock after", "多久後鎖定", "多久后锁定"],
  "m.settings.appLock.immediately": ["Immediately", "立即", "立即"],
  "m.settings.appLock.minutes": [
    "{count, plural, one {After # minute} other {After # minutes}}",
    "{count} 分鐘後",
    "{count} 分钟后",
  ],
  "m.settings.notifications": ["Expiry reminders", "到期提醒", "到期提醒"],
  "m.settings.notifications.desc": ["In the morning, before a date comes up", "日子快到時，早上 9 點多通知你", "日子快到时，早上 9 点多通知你"],
  "m.settings.notifications.denied": [
    "Notifications are off for this app. Turn them on in Settings.",
    "這個 App 的通知已關閉，請到設定開啟。",
    "这个应用的通知已关闭，请到设置开启。",
  ],
  "m.settings.privacy": ["Privacy", "隱私", "隐私"],
  "m.settings.consent.agreed": [
    "You agreed to the privacy policy on {date}.",
    "你在 {date} 同意了隱私政策。",
    "你在 {date} 同意了隐私政策。",
  ],
  "m.settings.consent.withdraw": ["Withdraw consent (basic mode)", "撤回同意（進入基本模式）", "撤回同意（进入基本模式）"],
  "m.settings.consent.agreeNow": ["Read and agree to the privacy policy", "閱讀並同意隱私政策", "阅读并同意隐私政策"],
  "m.settings.resetOnboarding": ["Show the welcome screens again", "重新顯示歡迎畫面", "重新显示欢迎页面"],

  // Home settings ------------------------------------------------------------------------

  // App lock -----------------------------------------------------------------------------
  "m.lock.title": ["Freedomscan is locked", "自由掃描已鎖定", "自由扫描已锁定"],
  "m.lock.unlock": ["Unlock", "解鎖", "解锁"],
  "m.lock.prompt": ["Unlock Freedomscan", "解鎖自由掃描", "解锁自由扫描"],

  // Notifications ------------------------------------------------------------------------
  "m.notify.title": ["{kind}: {title}", "{kind}：{title}", "{kind}：{title}"],
  "m.notify.body": ["Due {date} ({relative})", "到期日 {date}（{relative}）", "到期日 {date}（{relative}）"],
  "m.notify.late": ["Due {date}", "到期日 {date}", "到期日 {date}"],
  "m.notify.day": ["{date} ({relative})", "{date}（{relative}）", "{date}（{relative}）"],
  "m.notify.discreet": ["Document reminder", "文件提醒", "文档提醒"],
} as const satisfies Record<string, Row>;

export type AppKey = keyof typeof APP_CATALOG;
