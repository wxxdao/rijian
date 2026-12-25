# 日笺

日笺是 DeepSeek Harness（DSH）的写作插件，支持每日随笔、AI 出题和同砚共写。根目录包含插件后端和 DSH 侧栏入口，`app/` 包含 React 前端。

## 0.2.3 更新

真人共写默认按共写本和日期从内置题库选题，双方升级并开启每日自动出题后，无需先寄信即可看到同题。今天原先自动生成的题保留在旧题中。改题、换题和恢复旧题会随下一封寄给同砚的共写邮件同步，收信后生效。折叠状态只在本机保存。独写和 AI 同砚沿用原有出题方式。

## 0.2.2 更新

修复升级到 DSH 0.3.0-rc.2 后展卷白屏的问题。日笺使用新版宿主已验证的身份，兼容旧版验证方式。手稿仍仅限宿主所有者访问，原有数据和工作区无需迁移。

## 0.2.0 更新

- 合卷会等最后一次保存完成。也可以按 `⌘S` 或 `Ctrl+S` 立即保存。遇到写入冲突时，先导出当前窗口的 Markdown 副本，确认下载成功后再读取新版。副本用于找回文字，图片仍引用本机路径。
- 月卷目录显示有正文的天数和本人字数，点击「回到今天」可直接跳回当日。窄窗口中，目录选完日期会自动收起。
- 「案头 → 出题时参考近期独写」默认关闭。开启后，月题和日题会向 DSH 模型提供最多 10 篇和 7 篇近期独写摘录，每篇最多 220 字。此选项同时适用于手动和定时出题，不包含共写稿件。
- 旧版「每日书」工作区自动更名为「日笺」，保留原目录和会话。自定义工作区名称保持不变。

## 从 GitHub 安装

在 DSH 的「插件 → 添加插件」中填入 `git+https://github.com/wxxdao/rijian.git`。仓库处于私有状态时，DSH 使用的 Git 需要有读取权限。安装环境需提供 Node.js、npm 和 pnpm，安装时会按锁文件下载依赖并构建前端。若 DSH 提示允许构建，按提示将对应的包键加入当前 profile 的 `pnpm-workspace.yaml` 中的 `allowBuilds`，然后重试。

## 从本地源码加载

在仓库根目录运行，需安装 Node.js、npm 和 pnpm。`npm ci` 会自动执行 `prepare`，安装前端依赖并构建页面。

```sh
npm ci
```

前端构建产物位于 `frontend/`，后端默认从这个目录提供页面。将 [profile.patch.example.yml](profile.patch.example.yml) 的插件项合入 DSH 桌面 profile 的 `cordis.patch.yml`，其中的路径改为本机仓库内 `lib/index.js` 的绝对路径。完全退出并重新启动 DSH 后，侧栏会出现「日笺」。使用 DSH Web 时，也可把配置示例另存为 `local.patch.yml`，填好路径后运行：

```sh
dsh web --patch ./local.patch.yml --host 127.0.0.1 --no-open
```

如需使用其他前端构建目录，可以设置 `frontendDir` 或 `DAILY_BOOK_FRONTEND_DIR`。默认稿件存放在 `$DSH_HOME/data/daily-book/state.json`。未设置 `DSH_HOME` 时使用 `~/.dsh`。配置 `dataDir` 可隔离测试数据。

在提供对话工作区服务的 DSH 中，插件为 `$DSH_HOME/workspaces/daily-book` 注册「日笺」对话文件夹，重复加载时复用同一个工作区。可以通过 `workspaceDir` 指定其他目录。内部插件标识继续使用 `daily-book`，以使用已有配置和稿件。

## 接口和数据

- `/plugins/daily-book` 下提供书稿、出题、图片和邮件等接口。DSH 的浏览器登录态用于认证，仅宿主所有者可读取和写入稿件。
- 首次打开是空书。前端浏览器模拟模式的数据与宿主文件各自存放，迁移需要单独处理。
- 后端串行写入，临时文件同步后原子替换。原数据无法解析时，接口返回错误并保留文件。保存成功后前端才会收到 200。
- `GET /state` 与 `PUT /state` 返回 ETag。编辑器串行提交，使用 `If-Match` 检测旧版本。仅后台收信、定时出题等受保护的数据发生变化时，自动以新版本号重试一次。其他窗口改写手稿或设置时保留当前窗口的修改并提示冲突。旧客户端仍可无条件提交，请同时更新前后端。
- AI 使用 DSH 的默认模型或可用模型。AI 同题只收到题目和搭档设定。只有主动选择「读我的稿再回应」才会提交当天正文。

## 内置邮件

在真人共写本中点击「寄给」并核对正文。邮件正文只包含作者写下的内容。可展开「收件信息」查看或修改地址和主题。SMTP 确认接收后，界面显示回执并定稿寄出的正文。

双方在「案头 → 共写邮箱」保存收发设置。发起人在「同砚」填写收件邮箱和共写主题，保存后寄出邀请。收件人在「同砚」打开邀请，填写自己的笔名和印章字，再寄回确认。确认寄出后收件端建立共写本，发起端收取匹配的确认后建立同一共写本。发起人的笔名来自案头设置。双方都可以在「同砚」点「收取邀请」。真人共写卷内有「立即收取回信」，开启自动收录后，同一位置会显示距下次收取的倒计时。

通过邀请建立的共写本按共用编号匹配来稿。此前手动建立的共写本继续按对方邮箱匹配，同一地址的多个旧共写本可以用相同的名称来区分。DSH 运行时，每分钟通过 IMAP 查找收件箱最近 30 天的邮件，在本机识别日笺标记，新来信按原共写日期收录。「立即收取共写来信」可以手动触发。邀请邮件也携带正文凭据，邮件服务改写邮件头时可以从正文读取。发送方可从原邀请点击「重新发送」，重发仍使用同一邀请编号。来信到本地后按纯文本展示，邮箱中的邮件和已读状态保持原样。直接用普通邮箱回复的信仍可手动收录。重新部署源码时先执行 `npm ci --omit=dev`。

在日笺打开「案头 → 共写邮箱」。QQ、网易和 Gmail 的服务器、端口和加密方式由日笺填好。选择「其他邮箱」可手动配置 SMTP 和 IMAP，支持 TLS 或 STARTTLS。发件和收件可复用同一个授权码，也可各自填写登录账号和授权码。邮箱服务商需允许相应协议和应用密码登录。「测试收发连接」只登录检查 SMTP 和只读打开 IMAP 收件箱。「寄一封测试邮件给自己」用于验证实际投递。

Outlook 使用微软设备登录。发布者可在 DSH 插件配置中填写 `outlookClientId`，或启动前设置 `DAILY_BOOK_MICROSOFT_CLIENT_ID`，这样用户只需填写 Outlook 邮箱并授权。若未配置，可在界面手动填自己的客户端 ID。Microsoft Entra 应用注册需允许对应的微软账号类型及公用客户端流，授权范围包括 Outlook 的委托权限 `IMAP.AccessAsUser.All`、`SMTP.Send` 和 `offline_access`。邮箱本身也需允许 IMAP。操作步骤参见[微软的邮件 OAuth 说明](https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth)。

界面将设置写入本机数据目录下权限为 `600` 的 `smtp.json`。`security` 支持 `tls` 和 `starttls`。下例为自定义邮箱使用同一个授权码收发的配置。

```json
{
  "host": "smtp.example.test",
  "port": 465,
  "security": "tls",
  "from": "writer@example.test",
  "username": "writer@example.test",
  "password": "本机填写 SMTP 授权码",
  "inboxEnabled": true,
  "imap": {
    "host": "imap.example.test",
    "port": 993,
    "security": "tls",
    "username": "writer@example.test",
    "reuseSmtpPassword": true
  }
}
```

配置文件随发信读取。授权码只供本机后端使用。接收、失败和未确认回执分别由 `POST /mail/send` 返回，`GET /mail/status` 仅返回本机配置就绪状态。

## 定时出题和提示

本机版本的 DSH 内置 `schedule` 负责把提醒派给指定会话。日笺用插件生命周期内的定时器跑月题和日题，生成结果直接写入书稿，同月或同日已有题时保留原题。月度设为 29 至 31 日而当月较短时，使用当月最后一天。到点时 DSH 未启动，下一次打开会补当前月份和当天。

DSH 页面通过 `GET /schedule/today` 获取当天已生成的题签并显示提醒。如果系统已经允许通知，也会尝试桌面通知。DSH 完全退出后，进程无法生成或通知。打开的编辑页会在窗口重新获得焦点或每 15 秒刷新时补入后台生成的当日题签和本月主题，保留已有题目。翻阅旧页不自动请求模型。

## 验证

```sh
npm test
```

设置 `DSH_CORDIS_MODULE` 后，测试额外验证真实 Cordis 的加载和卸载。默认测试使用临时数据和模拟模型。

设置 `DAILY_BOOK_SMTP_TEST=1` 后，测试会启动临时回环 SMTP 收件箱验证完整正文和拒收处理。它使用示例地址。


运行 `npm run build` 后，可将 `DAILY_BOOK_PLAYWRIGHT` 设为本机已安装的 Playwright 模块绝对路径，再运行 `npm test`。浏览器测试使用隔离的模拟数据，覆盖窄窗导航、连续输入、定时题签同步、跨窗口冲突和出题隐私开关。

## 友情链接

[LINUX DO](https://linux.do/) · 技术交流与开源分享社区
