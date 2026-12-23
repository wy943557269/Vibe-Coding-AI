# 墨语 · AI 小说创作台

基于 **Vue 3 + Vite + TypeScript + Pinia + Vue Router** 的 AI 写小说项目，配套 **Express + SQLite（better-sqlite3）** 后端接口，作品、章节、角色与模型配置全部落库。

## 功能

- **书架**：新建 / 删除 / 重命名作品，管理作品多标签（类型 / 题材），展示章节数、总字数、最近更新时间
- **写作台**：章节目录、章节标题与正文编辑，修改后自动保存到服务端数据库；侧栏支持快速添加和修改标签
- **作品设定（故事圣经）**：作品简介、世界观设定、主要角色，统一作为 AI 生成上下文
- **章节规划**：每章可填写「本章目标 / 剧情提示」与「本章摘要」；摘要可由 AI 一键生成，写后续章节时自动作为前情提要带入
- **AI 写作助手**：续写 / 生成本章 / 润色 / 扩写 / 设定检查 / 自定义指令，结果流式输出，可插入正文末尾或替换选中内容
  - 面板会显示本次生成带入了哪些上下文（设定、角色、前情提要、本章目标、正文末尾、选中片段）
  - AI 应用后可一键「撤销 AI 应用」，回退到应用前的正文
- **导出**：将整部作品导出为 TXT 文件
- **模型配置**：点击 AI 面板右上角徽标可选择生成方式，配置保存在服务端数据库，未配置时直接提示并引导配置（已移除本地模拟死数据）
  - **Gemini 网页版**：自动同步本机 Chrome 登录状态，打开 Gemini 网页版并把作品的简介、世界观、总纲、分卷章纲、角色、前情提要、本章目标与正文作为提示词发送，生成结果流式返回到 AI 面板；浏览器窗口会自动关闭
  - **OpenAI 兼容接口**：配置地址 / Key / 模型，请求由后端 `/api/ai/stream` 代理转发，API Key 不会暴露给浏览器

## 技术栈

| 层 | 技术 |
|---|---|
| 前端 | Vue 3、Vite 8、TypeScript、Pinia、Vue Router |
| 后端 | Node.js、Express 5、TypeScript（tsx 运行） |
| 数据库 | SQLite（better-sqlite3），数据文件 `data/novel-ai.db` |

## 快速开始

```bash
npm install
npm run dev:all   # 同时启动前端 http://localhost:5173 和 API http://localhost:3001
```

也可以分别启动：

```bash
npm run dev:api   # 启动 API 服务（http://localhost:3001），首次启动自动建表并写入示例作品
npm run dev       # 启动前端，/api 请求通过 Vite 代理转发到 3001
```

> 需要 Node.js `^20.19.0 || >=22.12.0`（Vite 8 要求）。

### 构建与生产运行

```bash
npm run build     # vue-tsc 类型检查（含 server）+ vite build
npm start         # 由 Express 在 3001 端口托管 dist 与 /api
```

## 数据存储

- 数据库文件：`data/novel-ai.db`（已加入 `.gitignore`），首次启动自动建表并写入示例作品《雾港来信》
- 表结构：`novels`（作品）、`characters`（角色）、`chapters`（章节）、`app_settings`（AI 模型配置等键值设置）
- **旧数据迁移**：首次加载时若浏览器 `localStorage` 中还有旧版 `novel-ai:data:v1` 作品数据，会自动通过 `/api/novels/import` 导入数据库，成功后清除本地缓存

## 接口一览

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康检查 |
| GET | `/api/novels` | 作品列表（含角色、章节） |
| POST | `/api/novels` | 新建作品（自动创建第一章） |
| POST | `/api/novels/import` | 批量导入作品（用于旧数据迁移，按 id 覆盖） |
| GET | `/api/novels/:id` | 作品详情 |
| PATCH | `/api/novels/:id` | 更新作品设定（标题 / 类型 / 简介 / 世界观 / 角色列表） |
| DELETE | `/api/novels/:id` | 删除作品 |
| POST | `/api/novels/:id/chapters` | 新增章节 |
| PATCH | `/api/novels/:id/chapters/:chapterId` | 更新章节（标题 / 正文 / 目标 / 摘要） |
| DELETE | `/api/novels/:id/chapters/:chapterId` | 删除章节（至少保留一章） |
| GET / PUT / DELETE | `/api/settings/ai` | 读取脱敏状态 / 保存 / 清除 AI 模型配置 |
| POST | `/api/ai/stream` | 后端流式代理调用 OpenAI 兼容模型（未配置返回 503） |

## 接入真实模型

优先使用界面中保存到数据库的模型配置；未配置时读取服务端环境变量：

```bash
AI_PROVIDER=openai   # 或 gemini-web（自动打开本机已登录的 Gemini 网页版生成）
AI_BASE_URL=https://api.openai.com/v1
AI_API_KEY=your-api-key
AI_MODEL=gpt-4o-mini
# 可选：指定 Chrome / Chromium 可执行文件路径
# CHROME_PATH=/Applications/Google Chrome.app/Contents/MacOS/Google Chrome
```

- OpenAI 兼容接口：调用逻辑在 `server/ai.ts` 的 `proxyStreamAi()`
- Gemini 网页版：调用逻辑在 `server/gemini-web.ts` 的 `proxyGeminiWebStream()`，使用本机 Chrome（puppeteer-core）打开 Gemini，自动同步本机 Chrome 登录状态到独立运行目录 `data/gemini-web-profile/`（gitignore）；若系统权限不允许读取本机 Chrome 数据，则使用该独立目录，首次需在弹出的窗口中登录一次 Google 账号，之后自动复用。生成结束后浏览器窗口自动关闭（设置 `GEMINI_WEB_KEEP_OPEN=1` 可保留窗口调试）

前端统一通过 `POST /api/ai/stream`（`src/services/ai.ts`）接收 SSE 流式结果，后端根据当前生成方式自动分发。

## 目录结构

```text
server/                         # 后端 API 服务
├── index.ts                    # Express 路由、校验、错误处理、静态托管
├── ai.ts                       # AI 配置读写、提示词构建、OpenAI 兼容接口代理
├── gemini-web.ts               # Gemini 网页版：同步登录态、驱动 Chrome 生成并回传结果
└── db.ts                       # SQLite 连接、建表、CRUD、种子数据
data/                           # SQLite 数据库文件、Gemini 独立浏览器配置目录（gitignore）
src/
├── components/
│   ├── AiAssistantPanel.vue    # AI 写作助手面板（流式输出、上下文提示、应用结果）
│   ├── AiSettingsModal.vue     # AI 模型配置弹窗
│   ├── BaseModal.vue           # 基础弹窗
│   ├── NovelSettingsModal.vue  # 作品设定弹窗（简介 / 世界观 / 角色）
│   └── WriterWorkspace.vue     # 写作台三栏工作区（章节目录、编辑与章节规划、AI 面板）
├── router/index.ts             # 路由：书架 / 写作台
├── services/
│   ├── api.ts                  # 后端接口封装
│   └── ai.ts                   # AI 生成服务（OpenAI 兼容 + 本地模拟）
├── stores/
│   ├── aiConfig.ts             # 模型配置状态（读写 /api/settings/ai）
│   └── novels.ts               # 作品与章节状态（接口调用、延迟保存、撤销栈）
├── types/index.ts              # 领域类型定义（前后端共享）
├── utils/
│   ├── export.ts               # 导出 TXT
│   └── format.ts               # 字数统计、日期格式化
├── views/
│   ├── BookshelfView.vue       # 书架页
│   └── WriterView.vue          # 写作台入口
├── App.vue
├── main.ts
└── style.css                   # 全局主题变量与基础样式
```
