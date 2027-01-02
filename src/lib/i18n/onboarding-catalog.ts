/** Strings of the first run and of the legal texts. Columns: [en, zh-Hant, zh-Hans]. */
import type { Row } from "./format.ts";

export const ONBOARDING_CATALOG = {
  // The animation on the welcome screen
  "ob.demo.label": ["Demo: the app finds a page on a desk, pulls it straight and removes the shadow.", "示範：找到桌上的文件、拉正，再去掉陰影。", "演示：找到桌上的文件、拉正，再去掉阴影。"],
  "ob.demo.again": ["Plays the demo again", "再播一次", "再播一次"],
  "ob.demo.look": ["Point at the page", "對準文件", "对准文件"],
  "ob.demo.found": ["Edges found", "找到邊緣", "找到边缘"],
  "ob.demo.pull": ["Pulled straight", "自動拉正", "自动拉正"],
  "ob.demo.clean": ["Shadow gone, text sharp", "去陰影、文字變清楚", "去阴影、文字变清楚"],
  "ob.demo.done": ["A clean PDF", "乾淨的 PDF 完成", "干净的 PDF 完成"],

  // What for
  "ob.noAccount": ["No account needed", "不用註冊就能開始", "无需注册即可开始"],
  "ob.uses.d": ["What you need comes first, and the camera is set for it. Choose as many as you like.", "常做的事會排在前面，相機也會先設好，可以多選。", "常做的事会排在前面，相机也会先设好，可以多选。"],

  // Where files live
  "ob.st.title": ["Where should your files live?", "檔案要放在哪裡？", "文件要放在哪里？"],
  "ob.st.d": ["They are ordinary PDFs either way, and you can change this at any time.", "都是一般的 PDF，之後隨時可以改。", "都是普通的 PDF，之后随时可以改。"],
  "ob.st.device": ["Only on this phone", "只放在這支手機", "只放在这部手机"],
  "ob.st.device.1": ["Only you can see them; works without internet", "只有你看得到，沒有網路也能用", "只有你看得到，没有网络也能用"],
  "ob.st.device.2": ["Export or back up before you change phones", "換手機前要先匯出或備份", "换手机前要先导出或备份"],
  "ob.st.own": ["Also back up to a place of my own", "再備份到我自己的地方", "再备份到我自己的地方"],
  "ob.st.own.1": ["Nothing is lost if the phone breaks", "手機壞了，檔案都還在", "手机坏了，文件都还在"],
  "ob.st.own.2": ["Needs a NAS, WebDAV or S3 account", "需要 NAS、WebDAV 或 S3 帳號", "需要 NAS、WebDAV 或 S3 账号"],
  "ob.st.own.2.cn": ["Needs a Nutstore, NAS or WebDAV account", "需要堅果雲、NAS 或 WebDAV 帳號", "需要坚果云、NAS 或 WebDAV 账号"],
  "ob.st.which": ["Which one? Tap to connect it.", "要連接哪一個？點一下就能設定。", "要连接哪一个？点一下就能设置。"],
  "ob.st.connected": ["Connected: {name}", "已連接：{name}", "已连接：{name}"],

  // Camera
  "ob.cam.title": ["Scan your first document", "掃描第一份文件", "扫描第一份文件"],
  "ob.cam.d": ["The camera is only used to scan, and what it sees never leaves this phone.", "相機只用來掃描，畫面不會離開這支手機。", "相机只用来扫描，画面不会离开这部手机。"],
  "ob.consent.camera": ["Camera", "相機", "相机"],
  "ob.consent.camera.d": ["Asked for only when you start a scan", "開始掃描時才會要求", "开始扫描时才会申请"],
  "ob.consent.photos": ["Photos", "相簿", "相册"],
  "ob.consent.photos.d": ["The app only sees the pictures you pick", "App 只看得到你選的圖片", "应用只看得到你选的图片"],
  "ob.consent.sensitive": ["ID numbers and other sensitive data", "身分證號等敏感資料", "身份证号等敏感个人信息"],
  "ob.consent.sensitive.d": ["You are asked again before they are saved", "存入前會再單獨徵求你的同意", "保存前会再单独征求你的同意"],
  // Titles of documents stand in marks in Chinese only.
  "ob.consent.doc": ["{name}", "《{name}》", "《{name}》"],
  "ob.consent.basic": ["In basic mode you can still scan on this phone, offline.", "基本模式一樣能在這支手機上掃描，只是不連網。", "基本模式一样能在这部手机上扫描，只是不联网。"],
  "ob.cam.photo": ["Use a photo instead", "先用相簿裡的照片", "先用相册里的照片"],
  "ob.first.title": ["Ready when you are", "準備好就開始", "准备好就开始"],
  "ob.first.d": ["“{mode}” is set. Lay the page flat, and the app finds the edges itself.", "已經選好「{mode}」。把紙放平，邊緣會自動找到。", "已经选好“{mode}”。把纸放平，边缘会自动找到。"],

  // Legal texts (Me › Privacy, and the first screen of the China edition)
  "lg.privacy": ["Privacy policy", "隱私政策", "隐私政策"],
  "lg.terms": ["Terms of use", "使用條款", "用户协议"],
  "lg.date": ["Last changed {date}", "最後更新：{date}", "最后更新：{date}"],
  "lg.p.lead": [
    "Your documents stay on your phone. We run no server that receives them, and we collect nothing about you.",
    "你的文件留在你的手機上。我們沒有接收文件的伺服器，也不收集你的任何資料。",
    "你的文档留在你的手机上。我们没有接收文档的服务器，也不收集你的任何信息。",
  ],
  "lg.p.1": ["What we collect", "我們收集什麼", "我们收集什么"],
  "lg.p.1.b": [
    "Nothing. You need no account with us, and there is no advertising, no usage statistics and no tracking code in the app.",
    "什麼都不收集。你不必向我們註冊帳號，App 沒有廣告、沒有使用統計，也沒有追蹤程式。",
    "什么都不收集。你不必向我们注册账号，应用没有广告、没有使用统计，也没有跟踪代码。",
  ],
  "lg.p.2": ["What is stored on the phone", "手機上存了什麼", "手机上存了什么"],
  "lg.p.2.b": [
    "Your photos and PDFs, the text read from them, tags, reminders, signatures and settings. They are kept in the app’s own storage and deleted with the app. They are left out of the phone’s cloud backup, so export or back them up yourself before you change phones.",
    "你拍的照片和 PDF、從上面讀出的文字、標籤、提醒、簽名和設定。這些都放在 App 自己的空間，刪除 App 時會一起刪除。手機的雲端備份不包含這些資料，換手機前請自己匯出或備份。",
    "你拍的照片和 PDF、从上面读出的文字、标签、提醒、签名和设置。这些都放在应用自己的空间，删除应用时会一起删除。手机的云备份不包含这些数据，换手机前请自己导出或备份。",
  ],
  "lg.p.3": ["When something leaves the phone", "什麼時候資料會離開手機", "什么时候数据会离开手机"],
  "lg.p.3.b": [
    "Only when you do it: when you share or print a document; when you connect a backup place of your own, which then receives your files directly; and when you use an AI feature with your own key, which sends the pages or text you chose directly to that AI service. Their own privacy policies apply there.\n\nThree more things connect to the internet, each after a tap of yours. Language packs and offline models are downloaded from Mozilla and Hugging Face (or its mirror hf-mirror.com), which see your phone’s internet address and nothing of your documents. A time stamp for a photo record sends its fingerprint, never the photo, to freeTSA or Sectigo, and you are asked first. An address, a parcel number or a web search opens the service you look it up with.",
    "只有你自己動手時才會：分享或列印文件時；你連接了自己的備份空間，檔案會直接送到那裡；你用自己的金鑰使用 AI 功能時，你選的頁面或文字會直接送到那家 AI 服務。送到那裡之後，適用對方的隱私政策。\n\n還有三種情況會連上網路，都要你點了才會：下載語言包和離線模型時，檔案來自 Mozilla 和 Hugging Face（或它的鏡像站 hf-mirror.com），對方會看到手機的網路位址，看不到你的文件；幫照片紀錄加上時間戳時，會先問你，再把紀錄的指紋送到 freeTSA 或 Sectigo，照片不會送出去；點地址、包裹單號或網路搜尋時，會打開你用來查詢的服務。",
    "只有你自己操作时才会：分享或打印文档时；你连接了自己的备份空间，文件会直接发到那里；你用自己的密钥使用 AI 功能时，你选的页面或文字会直接发到那家 AI 服务。发到那里之后，适用对方的隐私政策。\n\n还有三种情况会联网，都要你点了才会：下载语言包和离线模型时，文件来自 Mozilla 和 Hugging Face（或它的镜像站 hf-mirror.com），对方会看到手机的网络地址，看不到你的文档；给照片记录加上时间戳时，会先问你，再把记录的指纹发到 freeTSA 或 Sectigo，照片不会发出去；点地址、快递单号或网络搜索时，会打开你用来查询的服务。",
  ],
  "lg.p.google": ["If you sign in with Google", "如果你用 Google 登入", "如果你用 Google 登录"],
  "lg.p.google.b": [
    "Signing in is optional and serves one purpose: to keep a copy of your documents in your own Google Drive.\n\nGoogle tells the app your e-mail address and the number of your account, so that it can show whose Drive is connected and notice another one. In the Drive, the app can only see and change files it made itself. Your documents, their earlier versions and your filing rules go straight from the phone to Google and back. Nothing of it reaches us or anybody else, and nothing is used for advertising or to train AI.\n\nThe sign-in is kept in this phone’s secure storage. “Stop syncing” deletes it and signs out this phone only; the app then remembers the number of the account and of the folder, and which files were the same, so that it can go on there later. Withdrawing the app’s access is a separate choice and signs out all your devices; you can also do it in your Google account at any time. The files in your Drive stay until you delete them there. What the app receives from Google is used as the Google API Services User Data Policy demands, including its Limited Use requirements.",
    "登入是可選的，只有一個用途：在你自己的 Google 雲端硬碟保留一份文件。\n\nGoogle 會把你的 Email 和帳號編號告訴 App，用來顯示連接的是誰的雲端硬碟，並分辨是不是換了帳號。App 在雲端硬碟裡只能看到和修改自己建立的檔案。你的文件、舊版本和歸檔規則，直接在手機和 Google 之間傳送，不會經過我們或任何其他人，也不會用來投放廣告或訓練 AI。\n\n登入資訊加密存在這支手機。按「停止同步」會刪除登入資訊，只登出這支手機；App 會記住帳號編號、資料夾編號和哪些檔案兩邊相同，以後才能接著用。撤銷 App 的使用權是另外的選項，所有裝置都會登出；你也可以隨時到 Google 帳號裡撤銷。雲端硬碟裡的檔案會留著，要自己刪除。App 從 Google 取得的資訊，都依照《Google API 服務使用者資料政策》使用，包括其中的「有限使用」要求。",
    "登录是可选的，只有一个用途：在你自己的 Google 云端硬盘保留一份文档。\n\nGoogle 会把你的邮箱地址和账号编号告诉应用，用来显示连接的是谁的云端硬盘，并分辨是不是换了账号。应用在云端硬盘里只能看到和修改自己建立的文件。你的文档、旧版本和归档规则，直接在手机和 Google 之间传送，不会经过我们或任何其他人，也不会用来投放广告或训练 AI。\n\n登录信息加密保存在这部手机。点“停止同步”会删除登录信息，只退出这部手机；应用会记住账号编号、文件夹编号和哪些文件两边相同，以后才能接着用。撤销应用的使用权是另外的选项，所有设备都会退出；你也可以随时到 Google 账号里撤销。云端硬盘里的文件会留着，要自己删除。应用从 Google 取得的信息，都依照《Google API 服务用户数据政策》使用，包括其中的“有限使用”要求。",
  ],
  "lg.p.4": ["Permissions", "權限", "权限"],
  "lg.p.4.b": [
    "Camera: to scan. Notifications: for the reminders you set. Location: only if you put the place on a photo with the stamp camera; the phone’s own map service, Google’s or Apple’s, is then asked for the address. Local network: to reach your own NAS or to send files to a computer. Pictures are chosen in the system’s own picker, so the app only sees the ones you pick; an iPhone asks once before one is saved to Photos. Each permission is asked for when you first use the feature, and the rest works without it.",
    "相機：掃描。通知：你設定的提醒。位置：只有在浮水印相機要加上地點時，手機本身的地圖服務（Google 或 Apple）會把座標換成地址。區域網路：連到你自己的 NAS，或把檔案傳到電腦。圖片用系統的選擇器挑選，App 只看得到你選的那幾張；iPhone 第一次把圖片存到相簿時會問一次。每項權限都在第一次用到時才詢問，不給也能用其他功能。",
    "相机：扫描。通知：你设置的提醒。位置：只有在水印相机要加上地点时，手机自带的地图服务（Google 或 Apple）会把坐标换成地址。局域网：连接你自己的 NAS，或把文件传到电脑。图片用系统的选择器挑选，应用只看得到你选的那几张；iPhone 第一次把图片存到相册时会问一次。每项权限都在第一次用到时才询问，不给也能用其他功能。",
  ],
  "lg.p.5": ["ID cards and other sensitive documents", "證件和其他敏感文件", "证件和其他敏感文档"],
  "lg.p.5.b": [
    "They are treated like every other file: read and stored on the phone only. The app asks each time before such a document is sent to an AI service, and you can lock the app and the ID wallet.",
    "和其他檔案一樣，只在手機上讀取和存放。每次要把這類文件送到 AI 服務之前都會先問你，你也可以把 App 和證件夾上鎖。",
    "和其他文件一样，只在手机上读取和存放。每次要把这类文档发到 AI 服务之前都会先问你，你也可以把应用和证件夹上锁。",
  ],
  "lg.p.6": ["Your control", "你的控制權", "你的控制权"],
  "lg.p.6.b": [
    "You can export everything, delete single documents or all of them, disconnect a backup place and remove an AI key at any time, in the app and without asking us.",
    "你隨時可以在 App 裡匯出全部檔案、刪除一份或全部文件、中斷備份空間、移除 AI 金鑰，不必向我們申請。",
    "你随时可以在应用里导出全部文件、删除一份或全部文档、断开备份空间、移除 AI 密钥，不必向我们申请。",
  ],
  "lg.p.7": ["Changes and questions", "變更和聯絡", "变更和联系"],
  "lg.p.7.b": [
    "If this text changes, the new version comes with an app update. The source code is public, so anyone can check what is written here. Questions are welcome on the project page.",
    "內容有變更時，會隨 App 更新一起提供。原始碼是公開的，任何人都可以查證這裡寫的內容。有問題請到專案頁面提出。",
    "内容有变更时，会随应用更新一起提供。源代码是公开的，任何人都可以查证这里写的内容。有问题请到项目页面提出。",
  ],
  "lg.t.lead": [
    "Freedomscan is free software. Use it for anything lawful, at no cost and without an account.",
    "自由掃描是自由軟體。只要合法，任何用途都可以免費使用，不需要帳號。",
    "自由扫描是自由软件。只要合法，任何用途都可以免费使用，不需要账号。",
  ],
  "lg.t.1": ["Licence", "授權", "许可"],
  "lg.t.1.b": [
    "The app and its source code are published under the GNU Affero General Public License, version 3. You may use, study, change and pass it on under that licence.",
    "App 和原始碼以 GNU Affero 通用公共授權條款第 3 版發布。你可以依該授權使用、研究、修改和散布。",
    "应用和源代码以 GNU Affero 通用公共许可证第 3 版发布。你可以依该许可证使用、研究、修改和分发。",
  ],
  "lg.t.2": ["Your documents", "你的文件", "你的文档"],
  "lg.t.2.b": [
    "They belong to you. You decide what you scan and whom you send it to. Copy ID cards, exams, books and stamps only where you are allowed to, and never to deceive anyone.",
    "文件屬於你，要掃描什麼、送給誰都由你決定。證件、考卷、書籍和印章只在你有權複製時使用，不得用來欺騙他人。",
    "文档属于你，要扫描什么、发给谁都由你决定。证件、试卷、书籍和印章只在你有权复制时使用，不得用来欺骗他人。",
  ],
  "lg.t.3": ["Results can be wrong", "結果可能有錯", "结果可能有错"],
  "lg.t.3.b": [
    "Text recognition, translation, grading, counting and AI answers can contain mistakes. Check them before you rely on them, above all for contracts, taxes, health and exams.",
    "文字辨識、翻譯、批改、計數和 AI 的回答都可能有錯。使用前請自己核對，合約、稅務、健康和考試尤其重要。",
    "文字识别、翻译、批改、计数和 AI 的回答都可能有错。使用前请自己核对，合同、税务、健康和考试尤其重要。",
  ],
  "lg.t.4": ["Other services", "其他服務", "其他服务"],
  "lg.t.4.b": [
    "Backup places and AI services are provided by others and used with your own account. Their terms and prices apply; the app itself charges nothing.",
    "備份空間和 AI 服務由其他公司提供，用的是你自己的帳號，適用對方的條款和價格。App 本身不收費。",
    "备份空间和 AI 服务由其他公司提供，用的是你自己的账号，适用对方的条款和价格。应用本身不收费。",
  ],
  "lg.t.5": ["No warranty", "沒有保證", "没有担保"],
  "lg.t.5.b": [
    "The app is provided as it is, as far as the law allows. Keep a second copy of documents you cannot replace.",
    "在法律允許的範圍內，App 按現狀提供。無法重新取得的文件，請另外保留一份。",
    "在法律允许的范围内，应用按现状提供。无法重新取得的文档，请另外保留一份。",
  ],
  "lg.source": ["Project page", "專案頁面", "项目页面"],

  // Open-source licences (Me › Privacy)
  "li.title": ["Open-source licences", "開源授權", "开源许可"],
  "li.lead": ["Free software, built on the work of many others.", "自由軟體，也站在許多人的成果上。", "自由软件，也建立在许多人的成果上。"],
  "li.models": ["Offline AI", "離線 AI", "离线 AI"],
  "li.material": ["Fonts and data", "字型與資料", "字体与数据"],
  "li.native": ["Native libraries", "原生元件", "原生组件"],
  "li.code": ["Packages", "程式套件", "软件包"],
  "li.search": ["Name or licence", "名稱或授權", "名称或许可"],
  "li.none": ["Nothing matches", "沒有符合的項目", "没有符合的项目"],
  "li.version": ["Version {version}", "版本 {version}", "版本 {version}"],
  "li.noText": ["The full text is on the project page.", "授權全文在專案頁面上。", "许可全文在项目页面上。"],
  "li.n.text": ["Reads text", "文字辨識", "文字识别"],
  "li.n.scripts": ["Reads Korean, Russian, Thai and more", "讀韓文、俄文、泰文等", "读韩文、俄文、泰文等"],
  "li.n.guess": ["Tells which script a page is in", "看出是哪種文字", "看出是哪种文字"],
  "li.n.korean": ["Statistics of Korean words", "韓文字詞統計", "韩文字词统计"],
  "li.n.handwriting": ["Tells handwriting from print", "分辨手寫與印刷", "分辨手写与印刷"],
  "li.n.formulas": ["Reads formulas", "公式辨識", "公式识别"],
  "li.n.translate": ["Translates", "翻譯", "翻译"],
  "li.n.faces": ["Finds faces in ID photos", "證件照找臉", "证件照找脸"],
  "li.n.cutout": ["Cuts people out", "人像去背", "人像抠图"],
  "li.n.photo": ["Sharpens photos", "照片高清", "照片高清"],
} satisfies Record<string, Row>;
