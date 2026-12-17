# 短信中继台 Web 教学案例

这是 SmsRelay Android 案例配套的远程查看网页。用户通过 Appwrite Auth 登录后，浏览器直接查询 `relay_sms` 和 `relay_devices`，并使用 Appwrite Realtime 订阅新短信。项目可部署到 Vercel、EdgeOne 或 Synology Web Station。

线上示例：[https://sms-relay-web-liard.vercel.app](https://sms-relay-web-liard.vercel.app)

> 短信属于敏感数据。教学演示请使用测试号码和虚构内容，并确保 Appwrite 行权限 已正确启用。

## 1. 学习目标

- 使用 Vite 创建 React 单页应用。
- 理解 React 状态、Effect、Memo 和组件拆分。
- 使用 Appwrite JavaScript SDK 完成邮箱密码登录。
- 理解 Project ID 与用户 Session 的不同职责。
- 用游标分页查询 TablesDB，并在服务器搜索、筛选和排序。
- 使用 Realtime 监听 TablesDB `创建` 事件。
- 实现加载、空数据、错误和实时连接状态。
- 将静态前端部署到 Vercel。

## 2. 功能

- 首次配置 Appwrite API Endpoint 和 Project ID。
- Appwrite Auth 邮箱密码登录与持久化会话。
- 每页查询 20 条短信，支持上一页、下一页和返回最新。
- 在全库按发送号码、接收号码、正文或设备名称搜索。
- 按号码、正文或设备名称搜索。
- 显示并搜索接收号码 `recipient`（由 Android 在收到短信时按 SIM 配置保存）。
- 按 Android 设备筛选。
- 按日本标准时间（JST）分组和显示。
- 实时刷新新增短信。
- 查看详情和复制正文。
- 响应式桌面与手机布局。
- 显示明确的加载、空状态和 行权限 错误提示。

## 3. 数据流

```mermaid
sequenceDiagram
    participant Phone as Android 手机
    participant DB as Appwrite Database
    participant RT as Appwrite Realtime
    participant Web as React 网页

    Phone->>DB: 创建 relay_sms
    DB-->>RT: TablesDB 变更事件
    RT-->>Web: 创建 通知
    Web->>DB: 重新查询最新消息
    DB-->>Web: 通过 行权限 过滤后的数据
```

收到 Realtime 通知后，网页没有直接把事件 payload 塞进列表，而是合并短时间内的一批事件，并只重新查询当前需要的 21 条（20 条内容加 1 条下一页探针）。首次订阅成功不会重复读取列表；真正收到新增事件或断线重连后，最新页才会静默刷新。历史页或搜索结果不会被强制跳回最新页，避免打断阅读。

Realtime 只负责让网页“自动更新”。即使没有开启 Realtime，手动刷新仍能查询到已经上传的短信。

## 4. 项目结构

```text
SmsRelayWeb/
├── index.html              # Vite HTML 入口
├── package.json            # 依赖与脚本
├── vercel.json             # SPA 路由和安全响应头
├── .env.example            # 构建时公开配置示例
└── src/
    ├── main.jsx            # 挂载 React 根组件
    ├── App.jsx             # 配置、登录和收件箱界面
    ├── useInbox.js         # 分页状态、统计、刷新和 Realtime
    ├── inboxData.js        # 服务端查询、游标和搜索条件
    ├── appwrite.js         # 配置存储、校验和客户端工厂
    └── styles.css          # 设计系统与响应式布局
```

## 5. 页面状态机

`App` 根据两个条件决定显示哪一个页面：

```text
没有 Appwrite 配置 → SetupScreen
已有配置、没有 Session → LoginScreen
已有配置和 Session → Dashboard
```

网页通过 account.get() 检查当前会话，退出时删除当前会话。

## 6. 环境要求

- Node.js 20 或更高版本
- npm
- 已完成 Android 案例所需的 Appwrite 项目
- `relay_devices`、`relay_sms` 表及正确的 行权限 策略

安装依赖：

```bash
npm install
```

启动开发服务器：

```bash
npm run dev
```

浏览器打开终端输出的本地地址。

## 7. Appwrite 配置方式

在 Appwrite 添加 Web 平台，登记实际访问的主机名。本地测试用 localhost；部署时分别登记 Vercel、EdgeOne、NAS 域名。请按 [Android 文档](../android/README.md) 准备相同的数据库和账号。

首次打开网页填写可信 API Endpoint 和 Project ID，或按 .env.example 在构建时设置 VITE_APPWRITE_URL 和 VITE_APPWRITE_PROJECT_ID。两者是公开配置，不能填写服务器 API Key。

## 8. Realtime

登录后订阅 relay_sms 行创建事件。首次连接不重复查询，重连后在可见、非搜索的首页补查。运行 npm run dev -- --host 127.0.0.1，访问 /tests/recipient-preview.html 可用虚构数据预览。

## 9. 权限与分页

权限由数据库行安全控制；owner_id 查询条件不能代替权限。用两个测试账号验证彼此无法读取对方的行。

列表按 `received_at DESC, $id DESC` 使用游标分页，而不是 `OFFSET`。每次请求上限为 21 条，第 21 条只用来判断是否还有下一页，所以页面始终最多显示 20 条正文。即使多条短信时间相同，`$id` 仍能提供稳定边界；新短信插入也不会让后续历史页发生重复或跳项。

每分钟查询总数和日本时间今日数量，仅请求一行 ID 和匹配总数。

## 10. 生产构建

```bash
npm run build
```

输出目录为 `dist/`。可以本地预览：

```bash
npm run preview
```

## 11. 部署到 Vercel

首次部署：

```bash
npx vercel
```

正式部署：

```bash
npx vercel --prod
```

`vercel.json` 将未知路径重写到 `index.html`，并添加以下安全响应头：

- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- 禁用摄像头、麦克风和定位权限

如果使用构建时环境变量，应在 Vercel Project Settings → Environment Variables 中配置同名变量，再重新部署。

### 11.1 部署到腾讯云 EdgeOne Makers

EdgeOne Pages 已升级为 EdgeOne Makers。这个项目也可以通过官方 CLI 直接部署，无需购买 Lighthouse 服务器：

```bash
npm install -g edgeone
edgeone login
npm ci
npm run build
edgeone makers deploy dist -n sms-relay -e production -a overseas
```

`overseas` 表示使用中国内地以外的边缘区域，适合主要从日本访问的场景。直接上传模式不会自动连接 GitHub；代码更新后需要重新构建并执行部署命令。如果希望每次推送后自动部署，可以在 Makers 控制台改用 Git 仓库项目。

当前示例部署地址：<https://sms-relay-lxncf4wd.edgeone.dev/>

### 11.2 通过 Synology Web Station 部署静态成品

本项目构建后只有 HTML、CSS 和 JavaScript，可以直接由 Web Station 托管。

1. 在开发电脑的 `web` 目录执行 `npm ci && npm run build`。
2. 在 NAS 的 `web` 共享文件夹中新建 `sms-relay`，把 `dist` 内部的 `index.html` 和 `assets` 上传到该目录。不要再多套一层 `dist` 目录。
3. 给 DSM 内部系统群组 `http` 授予该目录的只读权限。
4. 打开 **Web Station → 网页服务 → 新增 → 静态网站**，文档根目录选择 `web/sms-relay`，HTTP 后端选择 Nginx。
5. 打开 **Web Station → 网页门户 → 新增 → 网页服务门户**，选择刚创建的服务。
6. 局域网测试可选择“基于端口”，例如 HTTP `8081`，然后访问 `http://NAS局域网IP:8081/`。
7. 正式使用可选择“基于名称”，填写独立域名并启用 HTTPS；证书分配在 **控制面板 → 安全性 → 证书 → 设置** 中完成。

Vite 构建的资源地址从站点根路径 `/assets/` 开始，因此应使用独立域名或独立端口访问，不要把项目放到 `http://NAS地址/sms-relay/` 这样的子路径下。首次打开网页时仍需填写 Appwrite API Endpoint 和 Project ID。

## 12. 初学者代码导读

### `useState`

保存会变化并影响界面的数据，例如登录 Session、当前页短信、游标历史、搜索词和连接状态。

### `useEffect`

处理 React 渲染之外的副作用。本项目用它恢复 Auth 会话、加载当前页和计数，以及建立/清理 Realtime channel。每次翻页或搜索都会取消已过期的请求，避免较慢的旧响应覆盖新结果。

### `useMemo`

缓存由现有状态计算出的值，例如 Appwrite 客户端和当前页按日期分组的列表。搜索和设备筛选由服务器执行，不是在浏览器下载全库后筛选。

### `useCallback`

保持手动刷新等函数引用稳定，避免子组件和 Effect 因每次渲染得到新引用而重复工作。

## 13. 常见问题

### 页面空白

先打开浏览器开发者工具查看 Console，并确认 JavaScript 和 CSS 资源返回 200。React JSX 使用经典运行时时，包含 JSX 的模块需要导入 `React`；本项目已显式导入，避免生产构建出现 `React is not defined`。

### 登录成功但无法读取短信

检查当前账号是否有行读取权限，设备和网页是否使用同一账号。

### 新短信只能手动刷新后看到

检查实时连接状态和行读取权限。

### Android 已显示短信，网页没有

确认 Android 本地记录的上传状态。如果仍为待上传，先检查网络、登录会话和 Appwrite 创建 行权限；网页只能显示已经进入 Appwrite 的记录。

### Android 本地也没有这条短信

先确认收到的是传统运营商 SMS。手机的“免费网络短信”“5G 消息”或 RCS 可能通过网络通道送达厂商短信应用，而不产生 `SMS_RECEIVED` 广播；这种消息不会进入 Room，自然也不会上传到网页。教学测试时可关闭这些功能，再发送一条全新的普通 SMS。

### 时间为什么与手机不同

案例面向日本访问场景，代码明确使用 `Asia/Tokyo`，不会跟随浏览器所在地变化。

## 14. 安全与隐私检查表

- 只使用 HTTPS API Endpoint。
- 只使用 公开的 Project ID。
- 开启 `relay_devices` 和 `relay_sms` 的 行权限。
- 不在源码、环境变量或 Vercel 中保存用户密码。
- 不在日志或课堂截图中展示真实短信。
- 公共电脑使用后退出登录并清除浏览器站点数据。
- 正式产品应增加 CSP、审计日志、账号恢复和更严格的数据保留策略。

## 15. 课程练习

1. 比较游标分页与 `OFFSET` 分页在持续插入新短信时的差异。
2. 观察 Realtime 一次推送多条事件时，合并刷新如何减少数据库请求。
3. 增加按日期范围筛选和未读状态。
4. 扩展现有虚构数据测试，验证最后一页、请求失败和慢响应竞态。
5. 增加 Error Boundary，比较它与普通请求错误状态的区别。
6. 将 JST 改成用户可选时区并保存为浏览器偏好。

## 16. 与 Android 项目的边界

网页不接收移动通信网络短信，也不会让 Android 应用在后台运行。它只负责 Auth、查询和展示云端数据：

```text
Android：接收 → Room → 上传
Appwrite：鉴权 → 存储 → 行权限 → Realtime
Web：登录 → 查询 → 订阅 → 展示
```
