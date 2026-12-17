# SmsRelay Android 教学案例

SmsRelay 是一个面向 Android 初学者的完整案例：先在 App 中为 SIM 卡配置接收手机号；手机收到新短信后，应用通过系统广播取得短信，按接收卡槽匹配号码，先保存到本地 Room 数据库，再由 WorkManager 上传到 Appwrite。远程网页可以查看发送号码、接收号码和短信内容。即使暂时断网，短信也不会因为一次上传失败而丢失。

> 本项目用于学习 Android 广播、运行时权限、本地数据库、后台任务和云端数据同步。短信属于高度敏感数据，请只处理本人设备和本人有权处理的数据。

## 1. 学习目标

完成本案例后，你可以理解：

- 如何在 Manifest 中声明 `BroadcastReceiver`。
- 如何申请 `RECEIVE_SMS` 运行时权限。
- 如何保存每张 SIM 卡的号码配置，并区分发送号码、接收号码和卡槽标识。
- 如何用 Room 实现“单一数据源”和响应式界面。
- 为什么可靠的同步应该“先写本地，再上传云端”。
- 如何用 WorkManager 处理联网约束、退避和失败重试。
- 如何调用 Appwrite Auth 与 REST API。
- 如何使用 Android Keystore 加密保存登录令牌。
- 如何用 行权限 保证不同登录用户只能访问自己的数据。
- 如何排查小米 HyperOS 等系统的后台限制。

## 2. 功能概览

- 接收授权后到达的新短信。
- 合并多段短信，并用 SHA-256 指纹去重。
- 将短信离线保存到 Room。
- 使用 Appwrite 邮箱密码账号登录。
- 将设备和短信上传至 Appwrite。
- 断网后通过 WorkManager 自动补传。
- 在 Compose 界面显示本地短信及上传状态。
- 支持在应用内配置 API Endpoint 和 Project ID。
- 为 SIM 1 / SIM 2 手动配置手机号，新短信保存并上传接收号码 `recipient`。

本应用不需要成为系统默认短信应用，也不会读取安装前的短信收件箱。

首次搭建按第 6–8 节依次完成建表、配置和真机测试即可，表结构已包含接收号码字段。

## 3. 整体架构

```mermaid
flowchart LR
    A[移动通信网络] --> B[Android 短信服务]
    B -->|SMS_RECEIVED| C[SmsReceiver]
    C --> D[(Room)]
    D --> E[Compose 界面]
    C --> F[UploadScheduler]
    F --> G[UploadSmsWorker]
    G -->|Auth + REST| H[(Appwrite)]
    H --> I[远程查看网页]
```

核心原则是：

```text
收到短信 → 本地提交成功 → 调度上传 → 云端成功 → 标记已上传
```

不要在 `BroadcastReceiver` 中直接把网络上传当成唯一操作。网络可能断开，系统也只给广播接收器很短的执行时间。

## 4. 项目结构

```text
app/src/main/
├── AndroidManifest.xml                 # 权限、Activity 和短信广播接收器
└── java/com/example/smsrelay/
    ├── MainActivity.kt                 # Compose 应用入口
    ├── SmsRelayApp.kt                  # Application 与手写依赖容器
    ├── data/
    │   ├── ConfigStore.kt              # Appwrite 公开配置
    │   ├── DeviceIdentity.kt           # 稳定的本机 UUID
    │   ├── MessageFingerprint.kt       # 短信幂等指纹
    │   ├── SimNumberStore.kt           # SIM 1 / SIM 2 号码配置与校验
    │   ├── local/                       # Room Entity、DAO、Database
    │   ├── remote/AppwriteClient.kt    # Auth、会话管理和 REST 上传
    │   └── session/SessionStore.kt     # Keystore 加密会话
    ├── receiver/
    │   ├── SmsReceiver.kt             # 接收 SMS_RECEIVED 并保存号码快照
    │   └── SmsSimMetadata.kt          # 解析订阅 ID 与 SIM 卡槽
    ├── worker/                          # WorkManager 调度与上传
    └── ui/main/                         # Compose 界面和 ViewModel
```

## 5. 关键流程

### 5.1 接收短信

系统收到短信后发送 `android.provider.Telephony.SMS_RECEIVED`。`SmsReceiver` 使用 `goAsync()` 延长广播处理窗口，并在广播到达时读取 SIM 号码配置快照，然后在 IO 协程中：

1. 从 Intent 还原一个或多个 `SmsMessage`。
2. 合并多段短信正文。
3. 提取发送方、接收时间、订阅 ID 和 SIM 卡槽。
4. 根据卡槽从配置快照中取得接收号码 `recipient`。
5. 计算消息指纹，将短信与接收号码一起写入 Room。
6. 调度上传任务。

卡槽使用零基索引（`0` 对应 SIM 1、`1` 对应 SIM 2），优先读取标准 `android.telephony.extra.SLOT_INDEX`，兼容旧 `slot` 字段。卡槽缺失、不支持或号码未填写时，接收号码保存为 `NULL`，不猜测归属。

`SMS_RECEIVED` 属于 Android 后台隐式广播限制的例外，因此可以在 Manifest 中静态声明。但 OEM 系统仍可能加入额外的省电限制。

### 5.1.1 传统 SMS 与网络短信 / 5G 消息

本项目监听的是 Android 系统广播：

```text
android.provider.Telephony.SMS_RECEIVED
```

它对应通过移动通信网络到达的传统 SMS。部分手机短信应用还提供“免费网络短信”“5G 消息”或 RCS 功能，这些消息可能通过互联网或运营商 RCS 服务传输，并由短信应用自己的服务接收。它们不一定进入 Android 的传统 SMS 流程，也不一定产生 `SMS_RECEIVED` 广播，因此 SmsRelay 可能无法捕获。

```text
传统 SMS：运营商 SMS → SMS_RECEIVED → SmsReceiver → Room
网络/RCS：互联网或 RCS 服务 → 厂商短信应用 → 可能没有 SMS_RECEIVED
```

真机测试时，如果系统短信应用能显示消息，但日志中完全没有 `SMS_RECEIVED`，应检查并临时关闭：

- 免费网络短信。
- 5G 消息。
- RCS 聊天功能。
- 手机厂商提供的其他网络消息功能。

关闭后重新发送一条全新的测试消息，使发送端回退到传统 SMS。已经通过 RCS 接收的历史消息不会被 SmsRelay 补读。

### 5.2 去重

短信指纹由以下字段组成：

```text
sender + body + receivedAt + subscriptionId
```

拼接后计算 SHA-256，并作为 Room 主键和云端 `client_message_id`。同一短信重复广播时，Room 的 `OnConflictStrategy.IGNORE` 会忽略第二次插入；云端唯一约束提供第二层保护。

### 5.3 离线优先上传

`UploadSmsWorker` 每次最多读取 50 条未上传记录。上传成功后填写 `uploadedAt`；失败时记录错误并返回 `Result.retry()`。WorkManager 会根据指数退避策略稍后重试。

这种设计的优点是：界面展示的是 Room 中的真实状态，而不是依赖一次网络请求的临时结果。

上传使用短信在接收时保存的 `recipient`，而不是上传时重新读取 SIM 配置。因此，离线期间修改号码不会改变已接收短信的号码；历史短信也不会根据当前配置倒填。

### 5.4 登录会话

邮箱和密码只用于调用 Appwrite Auth。应用不保存密码，只保存会话 Cookie、用户 ID和过期时间。会话 JSON 使用 Android Keystore 中生成的 AES-GCM 密钥加密后，再存入 SharedPreferences。

### 5.5 每页 20 条与本地索引

App 每页显示 20 条短信，提供上一页、下一页和返回最新短信。Room 每次最多查询 21 条（多取一条判断是否有下一页），不再把全部正文加载进内存。以 `receivedAt DESC, clientMessageId DESC` 排序并记录页尾游标，同一时间收到多条短信时也有确定顺序。阅读历史页时，新到的短信不会把当前页挤走；返回最新页即可查看。

总数和待上传数用单独的 `COUNT(*)` 查询，不把本页条数当作总数。Room v3 新增 `(receivedAt, clientMessageId)` 和 `(uploadedAt, receivedAt, clientMessageId)` 联合索引，分别支持翻页和待上传队列。上传仍按每批最多 **50 条** 处理，与界面的 **20 条/页** 无关。精确计数仍有扫描成本，索引并不意味着无限数据量下耗时不变。

## 6. Appwrite 准备

在 Appwrite Console 开启邮箱密码登录，创建普通测试账号，手机和网页使用同一个账号。添加 Android 平台，包名为 `com.example.smsrelay`，并为每个网页域名添加 Web 平台。

当前目标为 sms-relay-test（数据库 ID：`6b22d5440024db848bcb`）。按 [建表参数](../appwrite/tables.json) 创建 relay_devices 和 relay_sms，等待列和索引可用。若另建数据库，同时修改 Android 的 AppwriteClient.kt 和网页的 appwrite.js 中的数据库 ID。

两表均开启行安全，表级只给登录用户创建权限。App 为当前账号授予本行读取权限，设备行另授予更新权限。不要开放表级读取。短信正文不是端到端加密；仅用虚构数据测试。不要用有待上传短信的手机测试，登录后后台任务可能继续上传。旧账号和已上传记录不会自动迁移。

## 7. 使用应用

### 7.1 配置并登录

在应用中填写可信的 API Endpoint（例如 https://sgp.cloud.appwrite.io/v1）和 Project ID。也可在 android 目录复制 `appwrite.properties.example` 为 `appwrite.properties`，填写 APPWRITE_URL 与 APPWRITE_PROJECT_ID 后构建。不要嵌入 API Key 或用户密码。会话到期后重新登录。

### 7.2 配置每张 SIM 卡的接收号码

1. 在手机系统的 SIM 管理中确认实际使用的卡槽。
2. 点击 App 右上角 **SIM 号码**，分别填写 SIM 1 / SIM 2 的手机号。单卡只填写实际使用的卡槽，其余留空。
3. 号码使用 3–15 位数字，可带 `+` 国际区号，不带空格或横线，点击“保存”。
4. 换卡、移动卡槽或切换 eSIM 后，重新核对并更新对应配置。

当前界面支持两个逻辑卡槽。号码由用户手动填写，无需额外读取电话号码的权限，App 也不会自动验证号码属于该卡。设置只对之后收到的短信生效；留空或无法识别卡槽时显示“未记录”。

## 8. 构建与运行

环境要求：

- Android Studio 或 Android SDK
- JDK 17
- Android 8.0（API 26）及以上真机

运行单元测试并构建调试 APK：

```bash
./gradlew testDebugUnitTest assembleDebug
```

APK 位于：

```text
app/build/outputs/apk/debug/app-debug.apk
```

### 8.1 构建签名 Release APK

发布签名通过环境变量传给 Gradle，避免把密钥路径或密码写入源码：

```bash
SMS_RELAY_STORE_FILE=/absolute/path/sms-relay-release.p12 \
SMS_RELAY_STORE_PASSWORD=your_store_password \
SMS_RELAY_KEY_ALIAS=sms-relay \
SMS_RELAY_KEY_PASSWORD=your_key_password \
./gradlew assembleRelease
```

产物位于 `app/build/outputs/apk/release/app-release.apk`。签名文件必须安全、长期备份；丢失原签名后，已经安装的应用将无法通过新 APK 原位升级。签名文件、密码和 Release APK 都已由仓库 `.gitignore` 排除，安装包应通过 GitHub Releases 等发布渠道分发。

### 8.2 首次真机测试

1. 完成第 6 节的 Appwrite 建表，安装并启动应用。
2. 授予“短信”权限。
3. 填写 Appwrite 公开配置。
4. 使用普通 Auth 用户登录。
5. 按第 7.2 节填写 SIM 号码并保存。
6. 从另一部手机向已配置的号码发送一条全新的运营商 SMS；双卡分别测试。
7. 检查 App 中的接收号码、SIM 卡槽和“已上传”状态。
8. 在 Appwrite `relay_sms` 表中确认新增记录，核对 `recipient`、`sim_slot`；网页列表、详情和搜索应能使用对应接收号码。

离线测试：断网接收一条短信，随后修改 SIM 号码配置，再联网同步。该条短信应继续使用接收时的旧号码，新配置仅作用于之后收到的短信。课堂演示请使用测试号码和虚构短信内容。

## 9. 真机调试

检查设备与权限：

```bash
adb devices -l
adb shell dumpsys package com.example.smsrelay
adb shell cmd appops get com.example.smsrelay
```

查看相关日志：

```bash
adb logcat -v time | grep -E "SMS_RECEIVED|SmsReceiver|UploadSmsWorker|Greezer"
```

查看应用本地数据库需要使用可调试构建和 `run-as`。调试时只输出数量或状态，避免在课堂投屏中泄露真实短信内容。

## 10. 小米 / HyperOS 常见问题

### 10.1 系统短信已收到，但应用显示“尚未收到短信”

在小米 2107119DC 上测试 v1.3.0 时，系统短信应用收到了普通 SMS，Android 的 `RECEIVE_SMS` 权限也已授予，但小米系统跳过了 SmsRelay 的接收器。遇到这种情况，先检查广播是否送达，再排查上传。

从另一部手机发送一条不含个人信息的普通 SMS，记下时间，随即执行以下命令。若同时连接了真机和模拟器，请将每条命令开头的 `adb` 换成 `adb -s 真机序列号`。

```bash
adb shell cmd appops get com.example.smsrelay RECEIVE_SMS
adb logcat -d -v time | grep -F 'Sms Filter packageName : com.example.smsrelay'
adb shell dumpsys activity broadcasts | grep -B 4 -A 18 'name=com.example.smsrelay.receiver.SmsReceiver' | grep -E 'SKIPPED|SmsReceiver|MIUI Permission Skip'
```

这次真机日志的关键部分如下：

```text
RECEIVE_SMS: allow
MIUILOG- Sms Filter packageName : com.example.smsrelay
SKIPPED ... (manifest)
name=com.example.smsrelay.receiver.SmsReceiver
reason: skipped by policy at enqueue: MIUI Permission Skip
```

`allow` 只说明 Android 允许接收短信。若同一次测试中，应用接收器对应的记录显示 `MIUI Permission Skip`，说明小米系统在分发广播时跳过了应用。这条短信还没有进入 Room，也就不会上传到 Appwrite。

在小米的应用管理中找到短信中继，逐项核对以下设置（不同系统版本的入口名称可能不同）：

1. **短信接收权限 → 通知类短信**：设为“允许”。
2. **设置 → 自启动**：开启短信中继的自启动。
3. **电量消耗 → 无限制**：部分版本称为“省电策略 → 无限制”。

本次同时调整了以上三项，接收恢复正常，无法据此判断哪一项单独起效。若要定位具体原因，可每改一项就复测一次。

复测时将应用切到后台，再发一条**新的普通 SMS**。打开应用检查本地记录和“已上传”状态，再确认网页是否自动出现该条记录。应用不会补读之前被拦截的短信。

### 10.2 区分后台冻结、网络消息和上传失败

如果短信应用支持“免费网络短信”“5G 消息”或 RCS，测试时可暂时关闭，确保使用传统 SMS。也可在最近任务中锁定应用，避免被一键清理。

本案例另一次实机排障曾观察到：

```text
Greezer Denial: sending SMS_RECEIVED ... process cached
```

这说明 HyperOS 冻结了缓存进程并拦截广播。将省电策略改为“无限制”后，应用进入用户省电白名单，后续短信成功写入 Room 并上传。

本案例还观察到另一类问题：手机开启“免费网络短信”和“5G 消息”时，部分消息由网络消息通道接管，SmsRelay 收不到标准广播；关闭这些功能后，消息回退为传统 SMS，接收恢复正常。可按以下信号区分故障：

| 现象 | 更可能的原因 | 诊断信号 |
| --- | --- | --- |
| Android 已允许接收短信，但应用接收器被跳过 | 小米权限策略拦截 | `Sms Filter` 和 `MIUI Permission Skip` |
| 系统记录到 SMS，但广播发给应用时被拒绝 | HyperOS 后台冻结 | 日志包含 `Greezer Denial` |
| 短信应用有消息，但系统没有标准 SMS 广播 | 网络短信、5G 消息或 RCS | 日志中没有 `SMS_RECEIVED` |
| Room 有记录但云端没有 | 网络、登录会话或表的创建权限 | 本机显示“待上传”或上传错误 |

## 11. 安全与隐私

- 只申请完成功能必需的权限。
- 本项目不申请 `READ_SMS`，因此不会扫描历史收件箱。
- 禁用短信数据的系统备份。
- 只允许 HTTPS，不允许明文 HTTP。
- 登录密码不持久化。
- 会话令牌使用 Keystore 加密。
- 云端表必须启用 行权限。
- 前端和 APK 都不能包含 `服务器 API Key` Key。
- 接收手机号同样属于个人信息，受短信表的 行权限 保护，不应写入公开日志、截图或源码。
- 课堂演示应使用测试号码和虚构短信。

## 12. 可安排的课程练习

1. 给 `MessageFingerprint` 增加更多边界测试。
2. 在界面中增加“仅显示上传失败”的筛选项。
3. 阅读已有的 Room v1 → v2 → v3 迁移测试，再尝试增加一个可空字段，升级到 v4 并编写 Migration。
4. 给上传 Worker 增加结构化日志和失败分类。
5. 使用假的 Appwrite 客户端编写 ViewModel 单元测试。
6. 比较“直接网络上传”和“离线优先队列”在断网时的差异。

## 13. 已知边界

- 只接收获得权限之后到达的新短信。
- 只监听传统 SMS；网络短信、5G 消息和 RCS 不保证产生 `SMS_RECEIVED`。
- OEM 后台策略可能影响广播及时性。
- 接收号码依赖用户正确配置与系统提供的卡槽信息，不保证自动识别本机手机号。
- 该 MVP 没有读取、删除或回复系统短信。
- 调试 APK 不应用于正式分发；正式版本需要独立包名、签名、隐私政策和完整安全审计。
