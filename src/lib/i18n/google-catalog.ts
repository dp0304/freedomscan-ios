/** Strings about Google Drive: signing in, and what can come between. Columns: [en, zh-Hant, zh-Hans]. */
import type { Row } from "./format.ts";

export const GOOGLE_CATALOG = {
  "st.place.google_drive": ["Sign in with Google", "用 Google 帳號登入", "用 Google 账号登录"],
  "gg.title": ["Google Drive", "Google 雲端硬碟", "Google 云端硬盘"],
  "gg.note": [
    "Documents go straight from this phone to the “{root}” folder in your Google Drive, as ordinary PDFs.",
    "文件會從手機直接傳到你 Google 雲端硬碟的「{root}」資料夾，都是一般的 PDF。",
    "文档会从手机直接传到你 Google 云端硬盘的“{root}”文件夹，都是普通的 PDF。",
  ],
  "gg.fact.browser": [
    "You sign in on Google’s own page in the browser. The app never sees your password.",
    "在瀏覽器裡的 Google 頁面登入，App 看不到你的密碼。",
    "在浏览器里的 Google 页面登录，应用看不到你的密码。",
  ],
  "gg.fact.files": [
    "The app only gets access to files it makes itself. Everything else in your Drive stays closed to it.",
    "App 只能使用自己建立的檔案，看不到你雲端硬碟裡的其他東西。",
    "应用只能使用自己建立的文件，看不到你云端硬盘里的其他内容。",
  ],
  "gg.fact.optional": [
    "Signing in is optional. Without it, everything stays on this phone.",
    "不登入也能用，文件就只放在這支手機。",
    "不登录也能用，文档就只放在这部手机。",
  ],
  "gg.signIn": ["Sign in with Google", "使用 Google 登入", "使用 Google 登录"],
  "gg.keys": [
    "The sign-in is kept in this phone’s secure storage. “Stop syncing” deletes it and signs out this phone only. Withdrawing the app’s Google access is a separate choice under “Storage and backup”.",
    "登入資訊加密存在這支手機。「停止同步」會刪除它，只登出這支手機。要撤銷 Google 授權，連接後可以在「儲存與備份」另外選擇。",
    "登录信息加密保存在这部手机。“停止同步”会删除它，只退出这部手机。要撤销 Google 授权，连接后可以在“存储与备份”另外选择。",
  ],
  "gg.notConfigured.title": ["Google sign-in isn’t set up in this build", "這個版本還沒設定 Google 登入", "这个版本还没有设置 Google 登录"],
  "gg.notConfigured": [
    "Whoever built this app has not entered a Google client ID. Everything else works, and your documents stay on this phone. The README tells how to set it up.",
    "製作這個版本的人還沒有填入 Google 用戶端 ID。其他功能都能正常使用，文件會留在這支手機。設定方法寫在 README。",
    "制作这个版本的人还没有填入 Google 客户端 ID。其他功能都能正常使用，文档会留在这部手机。设置方法写在 README。",
  ],
  "gg.cancelled": ["Sign-in wasn’t finished. Nothing was changed.", "登入沒有完成，什麼都沒有變更。", "登录没有完成，什么都没有更改。"],
  "gg.err.denied": [
    "You declined on Google’s page. Nothing was changed.",
    "你在 Google 頁面選了取消，什麼都沒有變更。",
    "你在 Google 页面选择了取消，什么都没有更改。",
  ],
  "gg.err.scope": [
    "Access to the app’s own files in Google Drive was not allowed. Sign in again and leave that box ticked.",
    "沒有允許 App 使用它在雲端硬碟建立的檔案。請重新登入，並勾選那一項。",
    "没有允许应用使用它在云端硬盘建立的文件。请重新登录，并勾选那一项。",
  ],
  "gg.err.stale": ["This sign-in has expired. Start it again.", "這次登入已經過期，請重新開始。", "这次登录已经过期，请重新开始。"],
  "gg.err.noBrowser": ["No browser could be opened on this phone.", "這支手機沒有可以開啟的瀏覽器。", "这部手机没有可以打开的浏览器。"],
  "gg.err.api": [
    "The Google Drive API is switched off in the Google Cloud project of this build.",
    "這個版本的 Google Cloud 專案還沒有啟用 Google Drive API。",
    "这个版本的 Google Cloud 项目还没有启用 Google Drive API。",
  ],
  "gg.err.google": ["Google refused the sign-in ({code}).", "Google 拒絕了這次登入（{code}）。", "Google 拒绝了这次登录（{code}）。"],
  "gg.err.offline": ["Google can’t be reached. Check the connection.", "連不上 Google，請檢查網路。", "连不上 Google，请检查网络。"],
  "gg.err.signedOut": [
    "The Google sign-in has ended. Sign in again and syncing goes on; everything is still on this phone.",
    "Google 的登入已經失效。重新登入就會繼續同步，文件都還在這支手機上。",
    "Google 的登录已经失效。重新登录就会继续同步，文档都还在这部手机上。",
  ],
  "gg.err.forbidden": [
    "Google doesn’t let the app write there. Sign in again and allow access to its own files.",
    "Google 不讓 App 寫入。請重新登入，並允許使用 App 自己的檔案。",
    "Google 不让应用写入。请重新登录，并允许使用应用自己的文件。",
  ],
  "gg.err.missing": ["Google Drive didn’t find a file. Try again later.", "Google 雲端硬碟找不到檔案，請稍後再試。", "Google 云端硬盘找不到文件，请稍后再试。"],
  "gg.err.gone": [
    "Google no longer shows the app its folder. It was deleted, or access was withdrawn for a while. Nothing on this phone was deleted. Sign in again to continue in a new folder.",
    "Google 不再讓 App 看到備份資料夾：可能被刪除，或曾經撤銷過授權。手機裡的文件都還在。重新登入，就能改用新的資料夾。",
    "Google 不再让应用看到备份文件夹：可能被删除，或曾经撤销过授权。手机里的文档都还在。重新登录，就能改用新的文件夹。",
  ],
  "gg.new.title": ["Start a new folder?", "要改用新的資料夾嗎？", "要改用新的文件夹吗？"],
  "gg.new.body": [
    "You are signed in, but Google doesn’t show the app its old folder any more. In a new one, all documents on this phone are sent again. If the old folder still exists, it stays in your Drive, and you can delete it there.",
    "已經登入，但 Google 不再讓 App 看到原本的資料夾。改用新的資料夾時，手機裡的文件會全部重新上傳。舊資料夾如果還在，會留在你的雲端硬碟，可以自己刪除。",
    "已经登录，但 Google 不再让应用看到原来的文件夹。改用新的文件夹时，手机里的文档会全部重新上传。旧文件夹如果还在，会留在你的云端硬盘，可以自己删除。",
  ],
  "gg.new.go": ["New folder", "改用新資料夾", "改用新文件夹"],
  "gg.stop.body": [
    "Only this phone is signed out. Documents stay here and in Google Drive, and your other devices go on syncing.\n\nIf you connect the same account again later, it goes on in the same folder.",
    "只會登出這支手機。這裡和 Google 雲端硬碟上的文件都會留著，你的其他裝置照常同步。\n\n以後再連接同一個帳號，會接著用原本的資料夾。",
    "只会退出这部手机。这里和 Google 云端硬盘上的文档都会留着，你的其他设备照常同步。\n\n以后再连接同一个账号，会接着用原来的文件夹。",
  ],
  "gg.end": ["Withdraw Google access…", "撤銷 Google 授權…", "撤销 Google 授权…"],
  "gg.end.title": ["Withdraw Google access?", "要撤銷 Google 授權嗎？", "要撤销 Google 授权吗？"],
  "gg.end.body": [
    "All your devices are signed out and have to sign in again.\n\nThe files stay in your Google Drive. But after you connect again, the app most likely can’t see these older files any more and begins in a new folder.\n\nTo sign out only this phone, use “Stop syncing”.",
    "你的所有裝置都會登出，要重新登入。\n\n檔案仍會留在你的 Google 雲端硬碟。但重新連接後，App 很可能看不到這些舊檔案，會改用新的資料夾。\n\n只想登出這支手機，請用「停止同步」。",
    "你的所有设备都会退出，要重新登录。\n\n文件仍会留在你的 Google 云端硬盘。但重新连接后，应用很可能看不到这些旧文件，会改用新的文件夹。\n\n只想退出这部手机，请用“停止同步”。",
  ],
  "gg.end.go": ["Withdraw", "撤銷授權", "撤销授权"],
  "gg.end.done": ["Google access withdrawn", "已撤銷 Google 授權", "已撤销 Google 授权"],
  "gg.end.failed.title": ["Access was not withdrawn", "沒有撤銷成功", "没有撤销成功"],
  "gg.end.failed": [
    "Google didn’t confirm it, so the app may still have access. Nothing was changed on this phone. Try again later, or remove the app in your Google account.",
    "沒有收到 Google 的確認，App 可能還有使用權。這支手機上什麼都沒有變更。請稍後再試，或到你的 Google 帳號移除這個 App。",
    "没有收到 Google 的确认，应用可能还有使用权。这部手机上什么都没有更改。请稍后再试，或到你的 Google 账号移除这个应用。",
  ],
  "gg.end.open": ["Open Google account", "開啟 Google 帳號", "打开 Google 账号"],
  "ob.st.own.2.google": ["With your Google account, a NAS, WebDAV or S3", "可用 Google 帳號、NAS、WebDAV 或 S3", "可用 Google 账号、NAS、WebDAV 或 S3"],
} as const satisfies Record<string, Row>;
